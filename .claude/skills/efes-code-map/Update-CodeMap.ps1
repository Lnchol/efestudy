[CmdletBinding()]
param(
    [string] $Path = '.',
    [switch] $Rebuild,
    [switch] $Json
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
. (Join-Path $PSScriptRoot 'GraphifyCli.ps1')

$timer = [Diagnostics.Stopwatch]::StartNew()

function Write-UpdateResult($Result, [int] $ExitCode) {
    $Result | Add-Member -Force NoteProperty ElapsedSeconds ([math]::Round($timer.Elapsed.TotalSeconds, 3))
    if ($Json) {
        Write-Output ($Result | ConvertTo-Json -Depth 6 -Compress)
    } else {
        Write-Output $Result
    }
    exit $ExitCode
}

$project = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
if (-not $project -or -not $project.PSIsContainer -or ($project.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    Write-UpdateResult ([pscustomobject]@{ Status = 'pending'; Mode = 'invalid-path'; Reason = 'Choose a real project folder.'; FallbackReason = $null; ReparsedCount = 0 }) 1
}
$root = $project.FullName

$graphify = Get-EfesGraphify
$indexerVersion = Get-EfesGraphifyVersion $graphify
if (-not $graphify -or -not $indexerVersion) {
    Write-UpdateResult ([pscustomobject]@{ Status = 'pending'; Mode = 'unavailable'; Reason = 'Graphify CLI is unavailable.'; FallbackReason = $null; ReparsedCount = 0 }) 1
}

# Verify Git output safety before touching graphify-out/.
$git = Get-Command git -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($git) {
    $inWorktree = & {
        $ErrorActionPreference = 'SilentlyContinue'
        (& $git.Source -C $root rev-parse --is-inside-work-tree 2>$null) -eq 'true'
    }
    if ($inWorktree) {
        $tracked = & {
            $ErrorActionPreference = 'SilentlyContinue'
            $t1 = @(& $git.Source -C $root ls-files -- graphify-out/ 2>$null)
            $t2 = @(& $git.Source -C $root ls-files --deleted -- graphify-out/ 2>$null)
            $t1 + $t2
        }
        if ($tracked.Count -gt 0) {
            Write-UpdateResult ([pscustomobject]@{ Status = 'pending'; Mode = 'blocked'; Reason = 'graphify-out contains tracked Git paths.'; FallbackReason = $null; ReparsedCount = 0 }) 1
        }
        $ignored = & {
            $ErrorActionPreference = 'SilentlyContinue'
            & $git.Source -C $root check-ignore --quiet --no-index -- graphify-out/ 2>$null
            $LASTEXITCODE -eq 0
        }
        if (-not $ignored) {
            Write-UpdateResult ([pscustomobject]@{ Status = 'pending'; Mode = 'blocked'; Reason = 'graphify-out is not excluded by Git ignore rules.'; FallbackReason = $null; ReparsedCount = 0 }) 1
        }
    }
}

$repair = Repair-EfesInterruptedMapSwap $root
$liveDir = Join-Path $root 'graphify-out'
$existingMap = Get-EfesMapFiles $liveDir $root
$prevState = if ($existingMap) { Read-EfesIndexState $liveDir } else { $null }
$configHash = Get-EfesIndexConfigHash $root
$ignorePatterns = Get-EfesIgnorePatterns $root
$currentFiles = Get-EfesIndexSnapshot $root $(if ($prevState) { $prevState.files } else { $null })
$diff = Compare-EfesIndexSnapshots $(if ($prevState) { $prevState.files } else { $null }) $currentFiles

$stateValid = $null -ne $existingMap -and $null -ne $prevState -and
    $prevState.schemaVersion -eq 1 -and $prevState.wrapperVersion -eq 1 -and
    $prevState.indexerVersion -ceq $indexerVersion -and $prevState.configHash -ceq $configHash

$changedCount = $diff.Added.Count + $diff.Modified.Count + $diff.Deleted.Count + $diff.Renamed.Count
if (-not $Rebuild -and $stateValid -and $changedCount -eq 0) {
    Write-UpdateResult ([pscustomobject]@{
        Status = 'ready'
        Mode = 'noop'
        Recovered = $repair.Recovered
        IndexerVersion = $indexerVersion
        ConfigHash = $configHash
        Added = @()
        Modified = @()
        Deleted = @()
        Renamed = @()
        UnchangedCount = $diff.Unchanged.Count
        ReparsedCount = 0
        FallbackReason = $null
    }) 0
}

function Test-StagedGraph([string] $StagedOut, [string[]] $RemovedPaths) {
    $map = Get-EfesMapFiles $StagedOut $root
    if (-not $map) { return [pscustomobject]@{ Valid = $false; Reason = 'Staged map files are incomplete.' } }
    try {
        $graph = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($map.Graph.FullName))
    } catch {
        return [pscustomobject]@{ Valid = $false; Reason = 'Staged graph.json could not be parsed.' }
    }
    if (-not ($graph.nodes -is [array]) -or $graph.nodes.Length -eq 0 -or [string]::IsNullOrWhiteSpace([string] $graph.nodes[0].id)) {
        return [pscustomobject]@{ Valid = $false; Reason = 'Staged graph has no usable nodes.' }
    }
    $removedSet = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($p in $RemovedPaths) { if ($p) { $null = $removedSet.Add($p.Replace('\', '/')) } }

    foreach ($node in $graph.nodes) {
        $sf = [string] $node.source_file
        if (-not $sf) { continue }
        $norm = $sf.Replace('\', '/')
        if ($removedSet.Contains($norm)) { return [pscustomobject]@{ Valid = $false; Reason = "Stale deleted/renamed node remained for $norm." } }
        if (Test-EfesExcludedPath $norm $ignorePatterns) { return [pscustomobject]@{ Valid = $false; Reason = "Excluded or secret path indexed in nodes: $norm." } }
    }
    if ($graph.links -is [array]) {
        foreach ($link in $graph.links) {
            $sf = [string] $link.source_file
            if (-not $sf) { continue }
            $norm = $sf.Replace('\', '/')
            if ($removedSet.Contains($norm)) { return [pscustomobject]@{ Valid = $false; Reason = "Stale deleted/renamed link remained for $norm." } }
            if (Test-EfesExcludedPath $norm $ignorePatterns) { return [pscustomobject]@{ Valid = $false; Reason = "Excluded or secret path indexed in links: $norm." } }
        }
    }
    foreach ($entry in $map.Entries) {
        $norm = $entry.Name.Replace('\', '/')
        if ($removedSet.Contains($norm)) { return [pscustomobject]@{ Valid = $false; Reason = "Stale manifest entry remained for $norm." } }
        if (Test-EfesExcludedPath $norm $ignorePatterns) { return [pscustomobject]@{ Valid = $false; Reason = "Excluded or secret path in manifest: $norm." } }
    }
    return [pscustomobject]@{ Valid = $true; Reason = $null }
}

$removedPaths = @($diff.Deleted) + @($diff.Renamed | ForEach-Object { $_.from })
$mode = 'incremental'
$fallbackReason = $null
if ($Rebuild) {
    $mode = 'rebuild'
    $fallbackReason = 'explicit-rebuild'
} elseif (-not $existingMap) {
    $mode = 'rebuild'
    $fallbackReason = 'missing-map'
} elseif (-not $prevState) {
    $mode = 'rebuild'
    $fallbackReason = 'missing-state'
} elseif ($prevState.indexerVersion -cne $indexerVersion) {
    $mode = 'rebuild'
    $fallbackReason = 'indexer-version-changed'
} elseif ($prevState.configHash -cne $configHash) {
    $mode = 'rebuild'
    $fallbackReason = 'config-hash-changed'
}

$stageName = '.efes-map-stage-' + [Guid]::NewGuid().ToString('N')
$stageRoot = Join-Path $root $stageName
$stagedOut = Join-Path $stageRoot 'graphify-out'
$stagedRelOut = "$stageName/graphify-out"
$null = [IO.Directory]::CreateDirectory($stageRoot)

try {
    if ($mode -eq 'incremental') {
        Copy-Item -LiteralPath $liveDir -Destination $stagedOut -Recurse -Force
        Push-Location -LiteralPath $root
        try {
            $incEnv = @{ GRAPHIFY_OUT = $stagedRelOut; GRAPHIFY_FORCE = '1' }
            $run = Invoke-EfesGraphify $graphify @('update', '.', '--force') $incEnv
        } finally { Pop-Location }
        $check = if ($run.ExitCode -eq 0) { Test-StagedGraph $stagedOut $removedPaths } else { [pscustomobject]@{ Valid = $false; Reason = "graphify update exited $($run.ExitCode)." } }
        if (-not $check.Valid) {
            $mode = 'rebuild'
            $fallbackReason = "incremental-fallback: $($check.Reason)"
            Remove-EfesRegularDir $stagedOut
        }
    }

    if ($mode -eq 'rebuild') {
        Push-Location -LiteralPath $root
        try {
            $rebEnv = @{ GRAPHIFY_OUT = 'graphify-out' }
            $run = Invoke-EfesGraphify $graphify @('extract', '.', '--code-only', '--out', $stageRoot) $rebEnv
        } finally { Pop-Location }
        $check = if ($run.ExitCode -eq 0) { Test-StagedGraph $stagedOut $removedPaths } else { [pscustomobject]@{ Valid = $false; Reason = "graphify extract exited $($run.ExitCode)." } }
        if (-not $check.Valid) {
            Write-UpdateResult ([pscustomobject]@{
                Status = 'pending'
                Mode = 'failed'
                Recovered = $repair.Recovered
                IndexerVersion = $indexerVersion
                ConfigHash = $configHash
                Reason = $check.Reason
                FallbackReason = $fallbackReason
                ReparsedCount = 0
            }) 1
        }
    }

    Write-EfesIndexState $stagedOut $indexerVersion $configHash $currentFiles

    # Atomic directory swap with backup rollback.
    $backupDir = Join-Path $root ('.efes-map-backup-' + [Guid]::NewGuid().ToString('N'))
    $movedLive = $false
    try {
        if (Test-Path -LiteralPath $liveDir) {
            [IO.Directory]::Move($liveDir, $backupDir)
            $movedLive = $true
        }
        [IO.Directory]::Move($stagedOut, $liveDir)
    } catch {
        if ($movedLive -and -not (Test-Path -LiteralPath $liveDir) -and (Test-Path -LiteralPath $backupDir)) {
            [IO.Directory]::Move($backupDir, $liveDir)
        }
        throw
    } finally {
        if (Test-Path -LiteralPath $backupDir) { Remove-EfesRegularDir $backupDir }
    }
} finally {
    Remove-EfesRegularDir $stageRoot
}

$reparsedCount = if ($mode -eq 'rebuild') { $currentFiles.Count } else { $diff.Added.Count + $diff.Modified.Count + $diff.Renamed.Count }
Write-UpdateResult ([pscustomobject]@{
    Status = 'ready'
    Mode = $mode
    Recovered = $repair.Recovered
    IndexerVersion = $indexerVersion
    ConfigHash = $configHash
    Added = $diff.Added
    Modified = $diff.Modified
    Deleted = $diff.Deleted
    Renamed = $diff.Renamed
    UnchangedCount = $diff.Unchanged.Count
    ReparsedCount = $reparsedCount
    FallbackReason = $fallbackReason
}) 0
