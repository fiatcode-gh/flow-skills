#Requires -Version 7.2
# Real OMP checks for the Windows CI job. Installs into the real home, so it only runs on GitHub Actions.
if ($env:GITHUB_ACTIONS -ne 'true') {
    [Console]::Error.WriteLine('error: this script installs into the real home; it runs only on GitHub Actions')
    exit 2
}
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$version = (Get-Content VERSION -First 1)

function Fail([string]$msg) { Write-Output "FAIL: $msg"; exit 1 }
function Ok([string]$msg) { Write-Output "ok: $msg" }
# Runs a launcher the way a user does: as its own pwsh process. The launchers print through
# [Console]::Out, which an in-process `&` call would not capture.
$PWSH = (Get-Process -Id $PID).Path
function Launch { & $PWSH -NoProfile -ExecutionPolicy Bypass -File @args }

# 1. OMP profile directory.
& omp --version
$dir = (& omp --profile anthropic config path | Out-String).Trim()
if (-not [IO.Path]::IsPathRooted($dir) -or $dir -notmatch '(?i)[\\/]\.omp[\\/]profiles[\\/]anthropic[\\/]agent$') {
    Fail "omp profile dir is not the expected form: $dir"
}
Ok "omp profile dir $dir"

# 2. OMP launcher.
Launch omp/bin/flow-omp.ps1 install
if ($LASTEXITCODE -ne 0) { Fail 'flow-omp.ps1 install' }
Launch omp/bin/flow-omp.ps1 verify
if ($LASTEXITCODE -ne 0) { Fail 'flow-omp.ps1 verify' }
$doctor = @(Launch omp/bin/flow-omp.ps1 doctor 2>&1 | ForEach-Object { "$_" })
if ($doctor.Count -eq 0 -or $doctor[0] -ne "flow-skills $version") { Fail "flow-omp.ps1 doctor first line: $($doctor[0])" }
Ok 'flow-omp.ps1 install, verify, doctor'

# 3. The profile config reaches OMP.
$default = $null
$inRoles = $false
foreach ($line in Get-Content omp/profiles/anthropic/config.yml) {
    if ($line -match '^modelRoles:') { $inRoles = $true; continue }
    if ($inRoles -and $line -match '^\s+default:\s+(\S+)') { $default = $Matches[1]; break }
}
if (-not $default) { Fail 'no modelRoles default in omp/profiles/anthropic/config.yml' }
$cfg = (& omp --profile anthropic config list --scope global | Out-String)
if ($cfg -notmatch 'modelRoles =') { Fail "omp config list lacks 'modelRoles ='" }
# OMP prints modelRoles as JSON: modelRoles = {"default":"<model>",...}
if ($cfg -notmatch ('"default"\s*:\s*"' + [regex]::Escape($default) + '"')) { Fail "omp config list lacks modelRoles default $default" }
Ok 'omp config list shows the profile model roles'

# 4. Every skill resolves through the profile.
foreach ($d in Get-ChildItem omp/skills -Directory) {
    $name = $d.Name
    $out = @(& omp --profile anthropic read "skill://$name/SKILL.md" 2>&1 | ForEach-Object { "$_" })
    if ($LASTEXITCODE -ne 0) { Fail "omp read skill://$name/SKILL.md exited $LASTEXITCODE" }
    if ($out[0] -notmatch "profiles[\\/]anthropic[\\/]agent[\\/]skills[\\/]$([regex]::Escape($name))[\\/]SKILL\.md") {
        Fail "omp read skill://$name first line: $($out[0])"
    }
}
Ok 'omp reads every skill through the profile'

Write-Output 'ok: Windows tool checks'
