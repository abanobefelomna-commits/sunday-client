$ErrorActionPreference = "Stop"

$ProjectId = "9170653740945233615"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$ReferenceRoot = Join-Path $RepoRoot ".stitch\references\winter-church-auth"

$ProjectFiles = @(
  "tailwind.config.js",
  "images/holy_family_only_manger.jpg",
  "images/holy_family_sheep_manger.jpg",
  "images/snowy_coptic_church_night.jpg",
  "images/nativity_snowy_church.jpg",
  "uploads/snowy-christmas-church-dashboard-e76d39.png",
  "screens/sign-up/SignUp.html",
  "screens/mobile-dashboard/MobileDashboard.html",
  "screens/mobile-login-holy-family/MobileLoginHolyFamily.html",
  "screens/login-holy-family/LoginHolyFamily.html"
)

foreach ($ProjectFile in $ProjectFiles) {
  $OutputFile = Join-Path $ReferenceRoot ($ProjectFile -replace "/", "\")
  $OutputDirectory = Split-Path -Parent $OutputFile
  New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null

  Write-Host "Fetching $ProjectFile"
  npx.cmd --yes @google/stitch get file $ProjectFile --out $OutputFile --project $ProjectId *> $null
  if ($LASTEXITCODE -ne 0) {
    throw "Stitch failed to fetch '$ProjectFile' (exit code $LASTEXITCODE)."
  }
}

Write-Host "Saved Stitch references to $ReferenceRoot"
