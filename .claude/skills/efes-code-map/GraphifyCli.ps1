function Get-EfesPackageManager {
    foreach ($name in 'uv', 'pipx') {
        $command = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($command) { return $command }
    }
}

function Get-EfesGraphify {
    $command = Get-Command graphify -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { return $command.Source }

    # A newly installed tool may still be off PATH in this shell.
    $ErrorActionPreference = 'SilentlyContinue'
    $PSNativeCommandUseErrorActionPreference = $false
    foreach ($name in 'uv', 'pipx') {
        $manager = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $manager) { continue }
        $arguments = if ($name -eq 'uv') { @('tool', 'dir', '--bin') } else { @('environment', '--value', 'PIPX_BIN_DIR') }
        try { $directories = @(& $manager.Source @arguments 2>$null) } catch { continue }
        if ($LASTEXITCODE -ne 0 -or $directories.Count -ne 1) { continue }
        $directory = $directories[0].Trim()
        if (-not [IO.Path]::IsPathRooted($directory)) { continue }
        foreach ($file in 'graphify.exe', 'graphify') {
            $candidate = Join-Path $directory $file
            if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
        }
    }
}

function Get-EfesMapFiles([string] $Path, [string] $ProjectRoot) {
    $folder = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if (-not $folder -or -not $folder.PSIsContainer -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
    $files = @{}
    foreach ($name in 'graph.json', 'manifest.json', '.graphify_root') {
        $item = Get-Item -LiteralPath (Join-Path $folder.FullName $name) -Force -ErrorAction SilentlyContinue
        if (-not $item -or $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
        $files[$name] = $item
    }
    $comparison = if ([IO.Path]::DirectorySeparatorChar -eq '\') { [StringComparison]::OrdinalIgnoreCase } else { [StringComparison]::Ordinal }
    $declared = [IO.File]::ReadAllText($files['.graphify_root'].FullName).Trim()
    if ($declared -ne '.' -and -not $declared.Equals($ProjectRoot, $comparison)) { return }
    $manifest = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($files['manifest.json'].FullName))
    if ($manifest -isnot [pscustomobject]) { return }
    # Markdown in the manifest can change independently of the code graph.
    $entries = @($manifest.PSObject.Properties | Where-Object { [IO.Path]::GetExtension($_.Name) -ne '.md' })
    if ($entries.Count) { [pscustomobject]@{ Graph = $files['graph.json']; Entries = $entries } }
}

function Invoke-EfesGraphify([string] $Executable, [string[]] $Arguments, [hashtable] $Environment = $null) {
    $saved = @{}
    $overrides = @{
        GRAPHIFY_NO_AUTO_REFRESH = '1'
        GRAPHIFY_QUERY_LOG_DISABLE = '1'
    }
    if ($Environment) {
        foreach ($key in $Environment.Keys) { $overrides[$key] = $Environment[$key] }
    }
    foreach ($key in $overrides.Keys) {
        $saved[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        [Environment]::SetEnvironmentVariable($key, $overrides[$key], 'Process')
    }
    $ErrorActionPreference = 'SilentlyContinue'
    $PSNativeCommandUseErrorActionPreference = $false
    try {
        $output = & $Executable @Arguments 2>$null
        [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = ($output -join [Environment]::NewLine) }
    } catch {
        [pscustomobject]@{ ExitCode = 1; Output = '' }
    } finally {
        foreach ($key in $saved.Keys) {
            [Environment]::SetEnvironmentVariable($key, $saved[$key], 'Process')
        }
    }
}

function Get-EfesDefaultIgnoreLines {
    @(
        '.agents/'
        '.claude/'
        'graphify-out/'
        '.efes-map-*/'
        '.efes-update-*/'
        'docs/efes/'
        'docs/memory/project.json'
        'docs/memory/checkpoints/'
        '.env'
        '.env.*'
        '*.pem'
        '*.key'
        '*.p12'
        '*.pfx'
        '**/*.local.json'
        'node_modules/'
        'vendor/'
        '.venv/'
        'venv/'
        '__pycache__/'
        'dist/'
        'build/'
        'out/'
        'target/'
        'coverage/'
        '.cache/'
        '.tmp/'
    )
}

function Get-EfesGraphifyVersion([string] $Executable) {
    if (-not $Executable) { return $null }
    $result = Invoke-EfesGraphify $Executable @('--version')
    if ($result.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($result.Output)) {
        return $result.Output.Trim()
    }
    return $null
}

function Get-EfesTextSha256([string] $Text) {
    $utf8 = [Text.UTF8Encoding]::new($false)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = $utf8.GetBytes(($Text -replace '\r\n', "`n"))
        [BitConverter]::ToString($algorithm.ComputeHash($bytes)).Replace('-', '')
    } finally { $algorithm.Dispose() }
}

function Get-EfesFileSha256([string] $FullPath) {
    $algorithm = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($FullPath)
    try {
        [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '')
    } finally {
        $stream.Dispose()
        $algorithm.Dispose()
    }
}

function Get-EfesLocalFile([string] $ProjectRoot, [string] $Relative) {
    if ([string]::IsNullOrWhiteSpace($Relative) -or [IO.Path]::IsPathRooted($Relative)) { return $null }
    $pathComparison = if ([IO.Path]::DirectorySeparatorChar -eq '\') { [StringComparison]::OrdinalIgnoreCase } else { [StringComparison]::Ordinal }
    $rootPrefix = $ProjectRoot.TrimEnd([char[]] @('\', '/')) + [IO.Path]::DirectorySeparatorChar
    try {
        $fullPath = [IO.Path]::GetFullPath((Join-Path $ProjectRoot $Relative))
        if (-not $fullPath.StartsWith($rootPrefix, $pathComparison) -or -not [IO.File]::Exists($fullPath)) { return $null }
        for ($item = $fullPath; -not $item.Equals($ProjectRoot, $pathComparison); $item = [IO.Path]::GetDirectoryName($item)) {
            if ([IO.File]::GetAttributes($item) -band [IO.FileAttributes]::ReparsePoint) { return $null }
        }
        return $fullPath
    } catch { return $null }
}

function Get-EfesIgnorePatterns([string] $ProjectRoot) {
    $path = Get-EfesLocalFile $ProjectRoot '.graphifyignore'
    if (-not $path) { return @() }
    $lines = [IO.File]::ReadAllText($path) -split '\r?\n'
    $patterns = [System.Collections.Generic.List[string]]::new()
    foreach ($line in $lines) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith('#') -or $trimmed.StartsWith('!')) { continue }
        $patterns.Add($trimmed)
    }
    return $patterns.ToArray()
}

function Test-EfesExcludedPath([string] $Relative, [string[]] $IgnorePatterns = @()) {
    if ([string]::IsNullOrWhiteSpace($Relative)) { return $true }
    $norm = $Relative.Replace('\', '/') -replace '^(?:\./)+', ''
    $parts = $norm -split '/'
    $leaf = $parts[-1]

    # Mandatory secret and generated-file exclusions (always enforced).
    $blockedDirs = @(
        '.git', '.agents', '.claude', 'graphify-out', 'node_modules', 'vendor',
        '.venv', 'venv', '__pycache__', 'dist', 'build', 'out', 'target',
        'coverage', '.cache', '.tmp'
    )
    for ($i = 0; $i -lt ($parts.Length - 1); $i++) {
        $seg = $parts[$i]
        if ($blockedDirs -contains $seg -or $seg -like '.efes-map-*' -or $seg -like '.efes-update-*') { return $true }
    }
    if ($norm -like 'docs/memory/checkpoints/*' -or $norm -eq 'docs/memory/checkpoints' -or
        $norm -like 'docs/efes/*' -or $norm -eq 'docs/efes' -or $norm -ieq 'docs/memory/project.json') { return $true }
    if ($leaf -ieq '.gitignore' -or $leaf -ieq '.graphifyignore') { return $true }
    if (($leaf -ieq '.env' -or ($leaf -ilike '.env.*' -and $leaf -ine '.env.example')) -or
        $leaf -ilike '*.pem' -or $leaf -ilike '*.key' -or $leaf -ilike '*.p12' -or $leaf -ilike '*.pfx' -or
        $leaf -ilike '*.local.json') {
        return $true
    }

    foreach ($pattern in $IgnorePatterns) {
        $p = $pattern.Replace('\', '/').TrimStart('/')
        if (-not $p) { continue }
        if ($p.EndsWith('/')) {
            $dir = $p.TrimEnd('/')
            if ($dir.Contains('*')) {
                foreach ($seg in $parts[0..([Math]::Max(0, $parts.Length - 2))]) {
                    if ($seg -ilike $dir) { return $true }
                }
            } elseif ($norm -ilike "$dir/*" -or $norm -ieq $dir -or $norm -ilike "*/$dir/*") {
                return $true
            }
        } elseif ($p.StartsWith('**/')) {
            $sub = $p.Substring(3)
            if ($norm -ilike $sub -or $norm -ilike "*/$sub" -or $leaf -ilike $sub) { return $true }
        } elseif ($p.Contains('/')) {
            if ($norm -ilike $p) { return $true }
        } else {
            if ($leaf -ilike $p -or $norm -ilike $p) { return $true }
        }
    }
    return $false
}

function Get-EfesIndexConfigHash([string] $ProjectRoot) {
    $parts = [System.Collections.Generic.List[string]]::new()
    $parts.Add('wrapperVersion=1')
    $parts.Add('defaults=' + ((Get-EfesDefaultIgnoreLines) -join '|'))
    foreach ($name in '.graphifyignore', '.gitignore') {
        $file = Get-EfesLocalFile $ProjectRoot $name
        if ($file) {
            $parts.Add("$name=" + ([IO.File]::ReadAllText($file) -replace '\r\n', "`n"))
        } else {
            $parts.Add("$name=<absent>")
        }
    }
    Get-EfesTextSha256 ($parts -join "`n---`n")
}

function Get-EfesIndexSnapshot([string] $ProjectRoot, $PreviousFiles = $null) {
    $ignorePatterns = Get-EfesIgnorePatterns $ProjectRoot
    $prevMap = @{}
    if ($PreviousFiles -is [pscustomobject]) {
        foreach ($prop in $PreviousFiles.PSObject.Properties) { $prevMap[$prop.Name] = $prop.Value }
    } elseif ($PreviousFiles -is [hashtable] -or $PreviousFiles -is [Collections.Specialized.OrderedDictionary]) {
        foreach ($key in $PreviousFiles.Keys) { $prevMap[$key] = $PreviousFiles[$key] }
    }

    $candidates = [System.Collections.Generic.List[string]]::new()
    $git = Get-Command git -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $usedGit = $false
    if ($git) {
        $ErrorActionPreference = 'SilentlyContinue'
        $PSNativeCommandUseErrorActionPreference = $false
        $inWorktree = (& $git.Source -C $ProjectRoot rev-parse --is-inside-work-tree 2>$null) -eq 'true'
        if ($inWorktree) {
            $listed = @(& $git.Source -C $ProjectRoot -c core.quotepath=false ls-files --cached --others --exclude-standard -- . 2>$null)
            if ($LASTEXITCODE -eq 0) {
                $usedGit = $true
                foreach ($rel in $listed) {
                    if ([string]::IsNullOrWhiteSpace($rel)) { continue }
                    $candidates.Add($rel.Replace('\', '/'))
                }
            }
        }
    }
    if (-not $usedGit) {
        $stack = [System.Collections.Generic.Stack[string]]::new()
        $stack.Push($ProjectRoot)
        $rootPrefixLen = $ProjectRoot.TrimEnd([char[]] @('\', '/')).Length + 1
        while ($stack.Count -gt 0) {
            $dir = $stack.Pop()
            foreach ($child in Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue) {
                if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
                $rel = $child.FullName.Substring($rootPrefixLen).Replace('\', '/')
                if ($child.PSIsContainer) {
                    if (-not (Test-EfesExcludedPath "$rel/placeholder" $ignorePatterns)) {
                        $stack.Push($child.FullName)
                    }
                } else {
                    $candidates.Add($rel)
                }
            }
        }
    }

    $snapshot = [ordered]@{}
    foreach ($rel in ($candidates | Sort-Object -Unique)) {
        if ([IO.Path]::GetExtension($rel) -ieq '.md') { continue }
        if (Test-EfesExcludedPath $rel $ignorePatterns) { continue }
        $fullPath = Get-EfesLocalFile $ProjectRoot $rel
        if (-not $fullPath) { continue }
        $info = [IO.FileInfo]::new($fullPath)
        $len = [long] $info.Length
        $ticks = [long] $info.LastWriteTimeUtc.Ticks
        $prev = $prevMap[$rel]
        if ($prev -and [long]$prev.length -eq $len -and [long]$prev.mtimeUtcTicks -eq $ticks -and -not [string]::IsNullOrWhiteSpace([string]$prev.sha256)) {
            $hash = [string] $prev.sha256
        } else {
            $hash = Get-EfesFileSha256 $fullPath
        }
        $snapshot[$rel] = [pscustomobject]@{ sha256 = $hash; length = $len; mtimeUtcTicks = $ticks }
    }
    return $snapshot
}

function Compare-EfesIndexSnapshots($PreviousFiles, $CurrentFiles) {
    $prevMap = @{}
    if ($PreviousFiles -is [pscustomobject]) {
        foreach ($prop in $PreviousFiles.PSObject.Properties) { $prevMap[$prop.Name] = $prop.Value }
    } elseif ($PreviousFiles -is [hashtable] -or $PreviousFiles -is [Collections.Specialized.OrderedDictionary]) {
        foreach ($key in $PreviousFiles.Keys) { $prevMap[$key] = $PreviousFiles[$key] }
    }
    $currMap = @{}
    if ($CurrentFiles -is [pscustomobject]) {
        foreach ($prop in $CurrentFiles.PSObject.Properties) { $currMap[$prop.Name] = $prop.Value }
    } elseif ($CurrentFiles -is [hashtable] -or $CurrentFiles -is [Collections.Specialized.OrderedDictionary]) {
        foreach ($key in $CurrentFiles.Keys) { $currMap[$key] = $CurrentFiles[$key] }
    }

    $rawAdded = [System.Collections.Generic.List[string]]::new()
    $modified = [System.Collections.Generic.List[string]]::new()
    $unchanged = [System.Collections.Generic.List[string]]::new()
    $rawDeleted = [System.Collections.Generic.List[string]]::new()

    foreach ($path in ($currMap.Keys | Sort-Object)) {
        if (-not $prevMap.ContainsKey($path)) {
            $rawAdded.Add($path)
        } elseif ($prevMap[$path].sha256 -ceq $currMap[$path].sha256) {
            $unchanged.Add($path)
        } else {
            $modified.Add($path)
        }
    }
    foreach ($path in ($prevMap.Keys | Sort-Object)) {
        if (-not $currMap.ContainsKey($path)) { $rawDeleted.Add($path) }
    }

    # Pair deleted + added paths with identical content hashes as renames.
    $addedByHash = @{}
    foreach ($path in $rawAdded) {
        $h = $currMap[$path].sha256
        if (-not $addedByHash.ContainsKey($h)) { $addedByHash[$h] = [System.Collections.Generic.Queue[string]]::new() }
        $addedByHash[$h].Enqueue($path)
    }
    $renamed = [System.Collections.Generic.List[object]]::new()
    $deleted = [System.Collections.Generic.List[string]]::new()
    $matchedAdded = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($oldPath in $rawDeleted) {
        $h = $prevMap[$oldPath].sha256
        if ($addedByHash.ContainsKey($h) -and $addedByHash[$h].Count -gt 0) {
            $newPath = $addedByHash[$h].Dequeue()
            $null = $matchedAdded.Add($newPath)
            $renamed.Add([pscustomobject]@{ from = $oldPath; to = $newPath; sha256 = $h })
        } else {
            $deleted.Add($oldPath)
        }
    }
    $added = @($rawAdded | Where-Object { -not $matchedAdded.Contains($_) })

    [pscustomobject]@{
        Added = $added
        Modified = $modified.ToArray()
        Deleted = $deleted.ToArray()
        Renamed = $renamed.ToArray()
        Unchanged = $unchanged.ToArray()
    }
}

function Read-EfesIndexState([string] $MapDir) {
    $statePath = Join-Path $MapDir 'efes-index-state.json'
    $item = Get-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
    if (-not $item -or $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return $null }
    try {
        $parsed = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($item.FullName))
        if ($parsed -is [pscustomobject] -and $parsed.schemaVersion -eq 1) { return $parsed }
    } catch { return $null }
    return $null
}

function Write-EfesIndexState([string] $MapDir, [string] $IndexerVersion, [string] $ConfigHash, $Files) {
    $state = [ordered]@{
        schemaVersion = 1
        wrapperVersion = 1
        indexer = 'graphify'
        indexerVersion = $IndexerVersion
        configHash = $ConfigHash
        updatedUtc = [DateTime]::UtcNow.ToString('o')
        files = $Files
    }
    $utf8 = [Text.UTF8Encoding]::new($false)
    $statePath = Join-Path $MapDir 'efes-index-state.json'
    [IO.File]::WriteAllText($statePath, ($state | ConvertTo-Json -Depth 6) + "`n", $utf8)
}

function Remove-EfesRegularDir([string] $DirPath) {
    $item = Get-Item -LiteralPath $DirPath -Force -ErrorAction SilentlyContinue
    if (-not $item -or -not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
    Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction SilentlyContinue
}

function Repair-EfesInterruptedMapSwap([string] $ProjectRoot) {
    $recovered = $false
    foreach ($stage in Get-ChildItem -LiteralPath $ProjectRoot -Directory -Filter '.efes-map-stage-*' -Force -ErrorAction SilentlyContinue) {
        Remove-EfesRegularDir $stage.FullName
    }
    $liveDir = Join-Path $ProjectRoot 'graphify-out'
    $liveValid = $null -ne (Get-EfesMapFiles $liveDir $ProjectRoot)
    $backups = @(Get-ChildItem -LiteralPath $ProjectRoot -Directory -Filter '.efes-map-backup-*' -Force -ErrorAction SilentlyContinue |
        Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } |
        Sort-Object LastWriteTimeUtc -Descending)
    foreach ($backup in $backups) {
        if (-not $liveValid -and $null -ne (Get-EfesMapFiles $backup.FullName $ProjectRoot)) {
            if (Test-Path -LiteralPath $liveDir) { Remove-EfesRegularDir $liveDir }
            if (-not (Test-Path -LiteralPath $liveDir)) {
                [IO.Directory]::Move($backup.FullName, $liveDir)
                $liveValid = $true
                $recovered = $true
                continue
            }
        }
        Remove-EfesRegularDir $backup.FullName
    }
    [pscustomobject]@{ Recovered = $recovered }
}
