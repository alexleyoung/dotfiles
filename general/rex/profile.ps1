# BEGIN Rex environment setup
$legacyProfile = Join-Path $HOME 'Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1'
if ((Test-Path -LiteralPath $legacyProfile) -and
    ([IO.Path]::GetFullPath($legacyProfile) -ne [IO.Path]::GetFullPath([string]$PROFILE))) {
    try { . $legacyProfile } catch { Write-Warning "Could not load previous profile: $_" }
}
# Refresh PATH for shells launched by a long-running Rex server.
$ompDirectory = Join-Path $env:LOCALAPPDATA 'omp'
$pathEntries = @($ompDirectory) + @($env:Path -split ';') +
    @([Environment]::GetEnvironmentVariable('Path', 'User') -split ';') +
    @([Environment]::GetEnvironmentVariable('Path', 'Machine') -split ';')
$env:Path = (($pathEntries | Where-Object { $_ } | Select-Object -Unique) -join ';')
if (Get-Command zoxide -ErrorAction SilentlyContinue) {
    zoxide init powershell | Out-String | Invoke-Expression
}
# END Rex environment setup
