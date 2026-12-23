[CmdletBinding()]
param([string] $Path = '.', [switch] $Daily, [switch] $Rebuild)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $Path).ProviderPath
$localData = [Environment]::GetFolderPath('LocalApplicationData')
# Windows app containers redirect LocalApplicationData to a session-specific directory.
if ($env:OS -eq 'Windows_NT' -and $localData -match '[\\/]Packages[\\/]sandbox\.\{[^}]+\}[\\/]AC$') {
    $localData = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'AppData/Local'
}
function Get-EfesMapHome([string]$Root,[string]$FallbackBase) {
    if ($env:EFESMAP_HOME) { return $env:EFESMAP_HOME }
    $localCache = Join-Path $Root '.efesmap'
    if ([IO.File]::Exists($localCache)) { return Join-Path $FallbackBase '.efesmap' }
    if ([IO.Directory]::Exists($localCache) -and ([IO.File]::GetAttributes($localCache) -band [IO.FileAttributes]::ReparsePoint)) {
        return Join-Path $FallbackBase '.efesmap'
    }
    $inGit = $false
    $node = [IO.DirectoryInfo]$Root
    while ($null -ne $node) {
        $marker = Join-Path $node.FullName '.git'
        if ([IO.File]::Exists($marker) -or [IO.Directory]::Exists($marker)) { $inGit = $true; break }
        $node = $node.Parent
    }
    if (-not $inGit) { return $localCache }
    $git = Get-Command git -CommandType Application -ErrorAction SilentlyContinue
    if (-not $git) { return Join-Path $FallbackBase '.efesmap' }
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'SilentlyContinue'
    try {
        & $git.Source -C $Root check-ignore -q -- '.efesmap/probe' 2>$null
        if ($LASTEXITCODE -eq 0) { return $localCache }
    } finally {
        $ErrorActionPreference = $prev
        $global:LASTEXITCODE = 0
    }
    Join-Path $FallbackBase '.efesmap'
}
$exe = Join-Path $localData 'EFES/bin/efesmap'
if ($env:OS -eq 'Windows_NT') { $exe += '.exe' }
if (-not [IO.File]::Exists($exe)) { return 'efesmap unavailable. Use source search.' }
$info = New-Object Diagnostics.ProcessStartInfo
$info.FileName = $exe
$info.WorkingDirectory = $root
$info.Arguments = if ($Daily -and -not $Rebuild) { 'daily' } elseif ($Rebuild) { 'rebuild' } else { 'index' }
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$info.EnvironmentVariables['EFESMAP_HOME'] = Get-EfesMapHome $root $localData
try {
    $p = [Diagnostics.Process]::Start($info)
} catch {
    return 'efesmap unavailable. Use source search.'
}
try {
    if ($Daily -and -not $p.WaitForExit(1000)) { return 'efesmap refresh pending. Use source search.' }
    $p.WaitForExit()
    if ($p.ExitCode) { return 'efesmap busy or failed. Use source search.' }
} finally { $p.Dispose() }
