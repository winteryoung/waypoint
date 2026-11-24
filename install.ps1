# 安装 / 卸载全局 workflow：三个目录联接 + instructions 一行
#
# 用法：
#   pwsh -File install.ps1                 # 安装（幂等）
#   pwsh -File install.ps1 -Uninstall      # 只删联接与 instructions 行
#   pwsh -File install.ps1 -Force          # 目标非空时备份后接管
#
# 安全：删联接只用 Directory.Delete($p,$false)，绝不递归删除目标内容。

[CmdletBinding()]
param(
  [string]$Repo = "D:\code\agent-workflow",
  [string]$Target = (Join-Path $env:USERPROFILE ".config\opencode"),
  [switch]$Uninstall,
  [switch]$Force
)

$ErrorActionPreference = "Stop"

$links = @(
  @{ Name = "workflow"; Source = (Join-Path $Repo "workflow") },
  @{ Name = "agents"; Source = (Join-Path $Repo "global\agents") },
  @{ Name = "commands"; Source = (Join-Path $Repo "global\commands") }
)
$instructionsEntry = "~/.config/opencode/workflow/core.md"
$configPath = Join-Path $Target "opencode.json"

function Get-JunctionTarget([string]$Path) {
  $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
  if (-not $item) { return $null }
  if ($item.LinkType -ne "Junction") { return $null }
  $t = @($item.Target)[0]
  if (-not $t) { return $null }
  return [System.IO.Path]::GetFullPath($t)
}

function Backup-Path([string]$Path) {
  $stamp = Get-Date -Format "yyyyMMddHHmmss"
  $backup = "$Path.bak-$stamp"
  Move-Item -LiteralPath $Path -Destination $backup
  Write-Host "backup $Path -> $backup"
}

function Read-Config {
  if (-not (Test-Path -LiteralPath $configPath)) { return [pscustomobject]@{} }
  $text = Get-Content -LiteralPath $configPath -Raw
  if ([string]::IsNullOrWhiteSpace($text)) { return [pscustomobject]@{} }
  return $text | ConvertFrom-Json
}

function Write-Config($Config) {
  $dir = Split-Path -Parent $configPath
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  if (Test-Path -LiteralPath $configPath) {
    $stamp = Get-Date -Format "yyyyMMddHHmmss"
    Copy-Item -LiteralPath $configPath -Destination "$configPath.bak-$stamp"
  }
  $Config | ConvertTo-Json -Depth 32 | Set-Content -LiteralPath $configPath -Encoding utf8
}

if ($Uninstall) {
  foreach ($link in $links) {
    $dest = Join-Path $Target $link.Name
    if (-not (Test-Path -LiteralPath $dest)) { continue }
    $to = Get-JunctionTarget $dest
    if (-not $to) {
      throw "$dest 已存在且不是目录联接；拒绝删除，请人工处理"
    }
    Write-Host "remove $dest -> $to"
    [System.IO.Directory]::Delete($dest, $false)
  }

  $config = Read-Config
  if ($config.PSObject.Properties.Name -contains "instructions") {
    $kept = @($config.instructions | Where-Object { $_ -ne $instructionsEntry })
    if ($kept.Count -eq 0) {
      $config.PSObject.Properties.Remove("instructions")
    } else {
      $config.instructions = $kept
    }
    Write-Config $config
    Write-Host "removed instructions entry"
  }
  Write-Host "uninstalled"
  exit 0
}

if (-not (Test-Path -LiteralPath $Repo)) {
  throw "仓库不存在：$Repo"
}
foreach ($link in $links) {
  if (-not (Test-Path -LiteralPath $link.Source)) {
    throw "缺少 core 目录：$($link.Source)"
  }
}

if (-not (Test-Path -LiteralPath $Target)) {
  New-Item -ItemType Directory -Path $Target | Out-Null
}

# 先整体预检，避免"前面已建联接、后面才发现非空"的半装状态。
foreach ($link in $links) {
  $dest = Join-Path $Target $link.Name
  if (Get-JunctionTarget $dest) { continue }
  if (Test-Path -LiteralPath $dest) {
    if (-not $Force) {
      $count = @(Get-ChildItem -LiteralPath $dest -Force).Count
      throw "$dest 已存在且不是目录联接（$count 项）；确认后可加 -Force 备份后接管"
    }
  }
}

foreach ($link in $links) {
  $dest = Join-Path $Target $link.Name
  $desired = [System.IO.Path]::GetFullPath($link.Source)
  $current = Get-JunctionTarget $dest

  if ($current) {
    if ($current -eq $desired) {
      Write-Host "ok $dest -> $current"
      continue
    }
    Write-Host "relink $dest (was $current)"
    [System.IO.Directory]::Delete($dest, $false)
    New-Item -ItemType Junction -Path $dest -Target $desired | Out-Null
    continue
  }

  if (Test-Path -LiteralPath $dest) {
    if (-not $Force) {
      $count = @(Get-ChildItem -LiteralPath $dest -Force).Count
      throw "$dest 已存在且不是目录联接（$count 项）；确认后可加 -Force 备份后接管"
    }
    Backup-Path $dest
  }

  New-Item -ItemType Junction -Path $dest -Target $desired | Out-Null
  Write-Host "link $dest -> $desired"
}

$config = Read-Config
$existing = @()
if ($config.PSObject.Properties.Name -contains "instructions") {
  $existing = @($config.instructions)
}
if ($existing -notcontains $instructionsEntry) {
  $config | Add-Member -NotePropertyName instructions -NotePropertyValue (@($existing) + $instructionsEntry) -Force
  Write-Config $config
  Write-Host "instructions += $instructionsEntry"
} else {
  Write-Host "instructions ok"
}

Write-Host "installed"
