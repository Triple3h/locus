<#
.SYNOPSIS
  Install WikiMem (wiki-mem) standalone binary on Windows and configure supported harnesses
  (Antigravity, Codex, CodeBuddy / WorkBuddy Code, Qoder).

.EXAMPLE
  # Public GitHub Release (one-liner)
  irm https://github.com/Triple3h/wiki-mem/releases/latest/download/install.ps1 | iex

.EXAMPLE
  # Private repo via gh CLI or GITHUB_TOKEN
  .\install.ps1 -Version latest -Target antigravity,codex,codebuddy

.EXAMPLE
  # Offline install from a pre-downloaded binary
  .\install.ps1 -LocalBinary .\wiki-mem-windows-x64.exe
#>
[CmdletBinding()]
param(
  [string]$Repo = "Triple3h/wiki-mem",
  [string]$Version = "latest",
  [string]$Target = "all",
  [string]$LocalBinary = "",
  [switch]$SkipPath
)

$ErrorActionPreference = "Stop"

$AssetName = "wiki-mem-windows-x64.exe"
$WikiDir = if ($env:WIKI_MEM_DIR) { $env:WIKI_MEM_DIR } else { Join-Path $env:USERPROFILE ".wiki-mem" }
$BinDir = Join-Path $WikiDir "bin"
$DestBin = Join-Path $BinDir "wiki-mem.exe"

New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

function Download-ReleaseAsset {
  param(
    [string]$OutFile
  )

  $Token = if ($env:GITHUB_TOKEN) { $env:GITHUB_TOKEN } elseif ($env:GH_TOKEN) { $env:GH_TOKEN } else { "" }

  # 1. Authenticated GitHub API download when token is provided (supports private repos)
  if ($Token) {
    $ApiUrl = if ($Version -eq "latest") {
      "https://api.github.com/repos/$Repo/releases/latest"
    } else {
      "https://api.github.com/repos/$Repo/releases/tags/$Version"
    }
    $Headers = @{
      Authorization = "Bearer $Token"
      Accept        = "application/vnd.github+json"
      "User-Agent"  = "wiki-mem-installer"
    }
    Write-Host "Fetching release metadata from $Repo ($Version)..." -ForegroundColor Cyan
    $Release = Invoke-RestMethod -Uri $ApiUrl -Headers $Headers
    $Asset = $Release.assets | Where-Object { $_.name -eq $AssetName } | Select-Object -First 1
    if (-not $Asset) {
      throw "Asset '$AssetName' not found in release '$($Release.tag_name)'."
    }
    Write-Host "Downloading $AssetName ($($Release.tag_name))..." -ForegroundColor Cyan
    $DlHeaders = @{
      Authorization = "Bearer $Token"
      Accept        = "application/octet-stream"
      "User-Agent"  = "wiki-mem-installer"
    }
    Invoke-WebRequest -Uri $Asset.url -Headers $DlHeaders -OutFile $OutFile
    return
  }

  # 2. Direct public GitHub Release download
  $DirectUrl = if ($Version -eq "latest") {
    "https://github.com/$Repo/releases/latest/download/$AssetName"
  } else {
    "https://github.com/$Repo/releases/download/$Version/$AssetName"
  }

  try {
    Write-Host "Downloading $DirectUrl ..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $DirectUrl -OutFile $OutFile
    return
  } catch {
    # 3. Fallback to GitHub CLI (`gh`) for private repos
    if (Get-Command gh -ErrorAction SilentlyContinue) {
      Write-Host "Direct download failed; retrying via 'gh release download'..." -ForegroundColor Yellow
      $GhArgs = @("release", "download")
      if ($Version -ne "latest") {
        $GhArgs += $Version
      }
      $GhArgs += @("--repo", $Repo, "--pattern", $AssetName, "--output", $OutFile, "--clobber")
      & gh @GhArgs
      if ($LASTEXITCODE -eq 0 -and (Test-Path $OutFile)) {
        return
      }
    }

    throw @"
Failed to download $AssetName from $Repo ($Version).
If this repository is private, either:
  1) Login with GitHub CLI ('gh auth login') and re-run this script,
  2) Set `$env:GITHUB_TOKEN = '<your_token>' and re-run, or
  3) Download $AssetName manually and run: .\install.ps1 -LocalBinary .\$AssetName
Original error: $($_.Exception.Message)
"@
  }
}

$TempBin = Join-Path ([System.IO.Path]::GetTempPath()) ("wiki-mem-download-" + [System.Guid]::NewGuid().ToString("N") + ".exe")

try {
  if ($LocalBinary) {
    $ResolvedLocal = (Resolve-Path $LocalBinary).Path
    Write-Host "Installing from local binary: $ResolvedLocal" -ForegroundColor Cyan
    Copy-Item -Path $ResolvedLocal -Destination $DestBin -Force
  } else {
    Download-ReleaseAsset -OutFile $TempBin
    Move-Item -Path $TempBin -Destination $DestBin -Force
  }
} finally {
  if (Test-Path $TempBin) {
    Remove-Item -Path $TempBin -Force -ErrorAction SilentlyContinue
  }
}

# Remove Windows Mark-of-the-Web zone identifier if present
try {
  Unblock-File -Path $DestBin -ErrorAction SilentlyContinue
} catch {
  # ignore
}

# Add ~/.wiki-mem/bin to User PATH idempotently
if (-not $SkipPath) {
  $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $Parts = if ($UserPath) { $UserPath -split ";" | Where-Object { $_ -ne "" } } else { @() }
  $AlreadyInPath = $Parts | Where-Object { $_.TrimEnd("\") -ieq $BinDir.TrimEnd("\") }
  if (-not $AlreadyInPath) {
    $NewUserPath = ($Parts + $BinDir) -join ";"
    [Environment]::SetEnvironmentVariable("Path", $NewUserPath, "User")
    Write-Host "Added $BinDir to User PATH (restart terminal to pick up globally)." -ForegroundColor Green
  }
  if (-not (($env:Path -split ";") | Where-Object { $_.TrimEnd("\") -ieq $BinDir.TrimEnd("\") })) {
    $env:Path = "$BinDir;$env:Path"
  }
}

Write-Host ""
Write-Host "Installed binary: $DestBin" -ForegroundColor Green
& $DestBin --version

$Targets = $Target -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" }
foreach ($t in $Targets) {
  Write-Host ""
  Write-Host "Configuring harness: $t ..." -ForegroundColor Cyan
  & $DestBin install $t --bin $DestBin
  if ($LASTEXITCODE -ne 0) {
    throw "wiki-mem install $t failed with exit code $LASTEXITCODE"
  }
}

Write-Host ""
& $DestBin doctor
Write-Host ""
Write-Host "WikiMem setup complete! Restart Antigravity / Codex / CodeBuddy to load the new MCP & hooks." -ForegroundColor Green
