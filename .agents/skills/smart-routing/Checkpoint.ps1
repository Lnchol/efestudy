[CmdletBinding()]
param(
    [ValidateSet('Resume','Save','Finish')][string] $Action='Resume',
    [ValidatePattern('^[a-zA-Z0-9_-]{1,80}$')][string] $Task,
    [string] $Next,
    [string[]] $Files=@(),
    [string] $Path='.'
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $Path).ProviderPath
$branch='local'
$rev=''
if ((Test-Path -LiteralPath (Join-Path $root '.git')) -and (Get-Command git -CommandType Application -ErrorAction SilentlyContinue)) {
    $ErrorActionPreference='SilentlyContinue'
    $branch=[string](& git -C $root symbolic-ref -q HEAD 2>$null)
    $rev=[string](& git -C $root rev-parse --verify HEAD 2>$null)
    $ErrorActionPreference='Stop'
    $global:LASTEXITCODE=0
    if (-not $branch) { $branch="detached-$rev" }
}
$sha=[Security.Cryptography.SHA256]::Create()
try { $id=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes("$root|$branch"))).Replace('-','') }
finally { $sha.Dispose() }
$localData = [Environment]::GetFolderPath('LocalApplicationData')
# Windows app containers redirect LocalApplicationData to a session-specific directory.
if ($env:OS -eq 'Windows_NT' -and $localData -match '[\\/]Packages[\\/]sandbox\.\{[^}]+\}[\\/]AC$') {
    $localData = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'AppData/Local'
}
function Test-EfesWorkspaceDirSafe([string]$Base,[string[]]$Segments) {
    $cur=$Base
    foreach ($seg in $Segments) {
        $cur=Join-Path $cur $seg
        if ([IO.File]::Exists($cur)) { return $false }
        if ([IO.Directory]::Exists($cur) -and ([IO.File]::GetAttributes($cur) -band [IO.FileAttributes]::ReparsePoint)) { return $false }
    }
    $inGit=$false
    $node=[IO.DirectoryInfo]$Base
    while ($null -ne $node) {
        $marker=Join-Path $node.FullName '.git'
        if ([IO.File]::Exists($marker) -or [IO.Directory]::Exists($marker)) { $inGit=$true; break }
        $node=$node.Parent
    }
    if (-not $inGit) { return $true }
    $git=Get-Command git -CommandType Application -ErrorAction SilentlyContinue
    if (-not $git) { return $false }
    $prev=$ErrorActionPreference
    $ErrorActionPreference='SilentlyContinue'
    try {
        & $git.Source -C $Base check-ignore -q -- (($Segments -join '/') + '/probe') 2>$null
        return ($LASTEXITCODE -eq 0)
    } finally {
        $ErrorActionPreference=$prev
        $global:LASTEXITCODE=0
    }
}
$workspaceSafe=Test-EfesWorkspaceDirSafe $root @('docs','memory','checkpoints','.state',$id)
$localDir=Join-Path $root "docs/memory/checkpoints/.state/$id"
$externalDir=Join-Path $localData "EFES/checkpoints/$id"
$dir=if ($workspaceSafe) { $localDir } else { $externalDir }
function Get-EfesCheckpointFingerprint([string]$Relative) {
    if (-not $Relative -or $Relative -match '(^[\\/]|:|(^|[\\/])\.\.([\\/]|$))') { return '' }
    $full=$root
    foreach ($part in $Relative.Split([char[]]'\/')) {
        $full=Join-Path $full $part
        $node=Get-Item -LiteralPath $full -Force -ErrorAction SilentlyContinue
        if (-not $node -or ($node.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return '' }
    }
    if ($node.PSIsContainer) { return '' }
    if ($node.Length -gt 2097152) { return "$($node.Length)-$($node.LastWriteTimeUtc.Ticks)" }
    $stream=[IO.File]::OpenRead($full)
    $hasher=[Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-','') }
    finally { $stream.Dispose(); $hasher.Dispose() }
}
if ($Action -eq 'Resume') {
    $dirs=@()
    if ($workspaceSafe) { $dirs+=$localDir }
    $dirs+=$externalDir
    $seen=@{}
    $results=@()
    foreach ($candidate in $dirs) {
        try {
            if (-not [IO.Directory]::Exists($candidate)) { continue }
            $items=Get-ChildItem -LiteralPath $candidate -Filter '*.json' -File |
                Sort-Object LastWriteTimeUtc -Descending |
                Where-Object { -not $Task -or $_.BaseName -eq $Task } |
                Select-Object -First 4
            foreach ($fObj in $items) {
                $saved=[IO.File]::ReadAllText($fObj.FullName) | ConvertFrom-Json
                if ($saved.schema_version -eq 1 -and $saved.identity -eq $id -and -not $seen.ContainsKey($saved.task)) {
                    $drift=[string]$saved.revision -cne [string]$rev
                    foreach ($f in $saved.files) {
                        $actual=Get-EfesCheckpointFingerprint $f
                        if (-not $actual -or $actual -cne $saved.fingerprints.$f) { $drift=$true }
                    }
                    $seen[$saved.task]=$true
                    $results+=$saved | Add-Member NoteProperty stale $drift -PassThru
                    if ($results.Count -ge 4) { return $results }
                }
            }
        } catch [UnauthorizedAccessException], [IO.IOException] { continue }
    }
    if ($results.Count -gt 0) { $results }
    return
}
if (-not $Task) { throw 'Use a distinct task slug for each active session.' }
if ($Action -eq 'Finish') {
    if ($workspaceSafe) {
        $localTarget=Join-Path $localDir "$Task.json"
        if ([IO.File]::Exists($localTarget)) { [IO.File]::Delete($localTarget) }
    }
    try {
        $externalTarget=Join-Path $externalDir "$Task.json"
        if ([IO.File]::Exists($externalTarget)) { [IO.File]::Delete($externalTarget) }
    } catch [UnauthorizedAccessException], [IO.IOException] { }
    return
}
$target=Join-Path $dir "$Task.json"
if (-not $Next -or $Next.Length -gt 600 -or $Files.Count -gt 15 -or
    "$Task $Next $Files" -match '(?i)(\.env\b|bearer\s|password|token\s*[:=]|api[_-]?key|private key|://|sk-[a-z0-9]{12})') { throw 'Use a short non-sensitive next step.' }
$fingerprints=[ordered]@{}
foreach ($f in $Files) {
    $fingerprints[$f]=Get-EfesCheckpointFingerprint $f
    if (-not $fingerprints[$f]) { throw 'Use existing project-relative files.' }
}
$null=[IO.Directory]::CreateDirectory($dir)
$data=[ordered]@{schema_version=1;identity=$id;task=$Task;revision=$rev;files=$Files;fingerprints=$fingerprints;next=$Next}
$json=$data | ConvertTo-Json -Compress
if ([IO.File]::Exists($target) -and [IO.File]::ReadAllText($target) -ceq $json) { return }
$tmp=Join-Path $dir ([IO.Path]::GetRandomFileName())
try {
    [IO.File]::WriteAllText($tmp,$json)
    if ([IO.File]::Exists($target)) { [IO.File]::Replace($tmp,$target,"$tmp.bak"); [IO.File]::Delete("$tmp.bak") } else { [IO.File]::Move($tmp,$target) }
} finally { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } }
