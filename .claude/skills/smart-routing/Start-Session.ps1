[CmdletBinding()]
param([string] $Path = '.')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $Path).ProviderPath
$map = Join-Path (Split-Path $PSScriptRoot) 'efes-code-map/Update-CodeMap.ps1'
$manifest = Join-Path $root 'docs/efes/manifest.json'
try {
    $excluded = @()
    if ([IO.File]::Exists($manifest)) {
        $profile = ([IO.File]::ReadAllText($manifest) | ConvertFrom-Json).profile
        $excluded = @($profile.excludedComponents) + @($profile.policyExcludedComponents)
    }
    if ($excluded -notcontains 'skill:efes-code-map' -and [IO.File]::Exists($map)) {
        & $map -Path $root -Daily
    }
} catch { Write-Warning 'Daily index unavailable. Search source directly.' }
$cp = & (Join-Path $PSScriptRoot 'Checkpoint.ps1') -Path $root
if ($null -ne $cp) { $cp | ConvertTo-Json -Depth 4 -Compress }
$budgetScript = Join-Path $PSScriptRoot 'Check-SkillBudget.ps1'
if ([IO.File]::Exists($budgetScript)) {
    try {
        $budget = & $budgetScript -Path $root
        if ($budget) { $budget }
    } catch { }
}
