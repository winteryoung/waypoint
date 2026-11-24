# 安装 / 卸载全局 workflow：复制 5 个文件 + instructions 一行
#
# 用法：
#   pwsh -File install.ps1                 # 安装（幂等）
#   pwsh -File install.ps1 -Uninstall      # 只删与 core 一致的副本与 instructions 行
#   pwsh -File install.ps1 -Force          # 同名文件内容不同时，备份后覆盖
#
# 设计：不建目录联接，不接管 ~/.config/opencode/commands|agents；个人文件可共存。

[CmdletBinding()]
param(
  [string]$Repo = "D:\code\agent-workflow",
  [string]$Target = (Join-Path $env:USERPROFILE ".config\opencode"),
  [switch]$Uninstall,
  [switch]$Force
)

$ErrorActionPreference = "Stop"

$core = [System.IO.Path]::GetFullPath($Repo)
$corePosix = $core.Replace("\", "/")
$configPath = Join-Path $Target "opencode.json"
$instructionsEntry = "$corePosix/workflow/core.md"
$legacyEntry = "~/.config/opencode/workflow/core.md"

# 源文件 -> 目标文件；命令里的 {{CORE}} 在复制时替换成实际路径。
$files = @(
  @{ Source = Join-Path $core "global\commands\plan-review.md"; Dest = Join-Path $Target "commands\plan-review.md" },
  @{ Source = Join-Path $core "global\commands\review.md"; Dest = Join-Path $Target "commands\review.md" },
  @{ Source = Join-Path $core "global\commands\close-task.md"; Dest = Join-Path $Target "commands\close-task.md" },
  @{ Source = Join-Path $core "global\agents\plan-reviewer.md"; Dest = Join-Path $Target "agents\plan-reviewer.md" },
  @{ Source = Join-Path $core "global\agents\code-reviewer.md"; Dest = Join-Path $Target "agents\code-reviewer.md" }
)

function Read-Text([string]$Path) {
  return [System.IO.File]::ReadAllText($Path)
}

function Normalize-Text([string]$Text) {
  return $Text.Replace("`r`n", "`n").TrimStart([char]0xFEFF)
}

function Render([string]$Text) {
  return $Text.Replace("{{CORE}}", $corePosix)
}

function Normalize-Path([string]$Path) {
  try {
    $p = $Path
    if ($p.StartsWith("~/")) { $p = Join-Path $env:USERPROFILE $p.Substring(2) }
    return [System.IO.Path]::GetFullPath($p.Replace("/", "\"))
  } catch {
    return $Path
  }
}

function Read-Config {
  if (-not (Test-Path -LiteralPath $configPath)) { return [pscustomobject]@{} }
  $text = Read-Text $configPath
  if ([string]::IsNullOrWhiteSpace($text)) { return [pscustomobject]@{} }
  return ($text.TrimStart([char]0xFEFF) | ConvertFrom-Json)
}

function Write-Config($Config) {
  $dir = Split-Path -Parent $configPath
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  if (Test-Path -LiteralPath $configPath) {
    $stamp = Get-Date -Format "yyyyMMddHHmmss"
    Copy-Item -LiteralPath $configPath -Destination "$configPath.bak-$stamp"
  }
  $json = $Config | ConvertTo-Json -Depth 32
  # Reason: Windows PowerShell 5.1 的 Set-Content -Encoding utf8 会带 BOM。
  [System.IO.File]::WriteAllText($configPath, $json, (New-Object System.Text.UTF8Encoding($false)))
}

if ($Uninstall) {
  foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath $file.Dest)) { continue }
    if (-not (Test-Path -LiteralPath $file.Source)) {
      Write-Warning "缺少源文件，保留未验证的副本：$($file.Dest)"
      continue
    }
    $expected = Normalize-Text (Render (Read-Text $file.Source))
    $actual = Normalize-Text (Read-Text $file.Dest)
    if ($expected -eq $actual) {
      Remove-Item -LiteralPath $file.Dest -Force
      Write-Host "remove $($file.Dest)"
    } else {
      Write-Warning "内容与本仓不同，保留：$($file.Dest)"
    }
  }

  $config = Read-Config
  if ($config.PSObject.Properties.Name -contains "instructions") {
    $wanted = Normalize-Path $instructionsEntry
    $legacy = Normalize-Path $legacyEntry
    $kept = @($config.instructions | Where-Object {
      $p = Normalize-Path $_
      $p -ne $wanted -and $p -ne $legacy
    })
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

if (-not (Test-Path -LiteralPath $core)) {
  throw "仓库不存在：$core"
}
foreach ($file in $files) {
  if (-not (Test-Path -LiteralPath $file.Source)) {
    throw "缺少源文件：$($file.Source)"
  }
}

# 预检：同名且内容不同则先停下来，避免装一半。
$collisions = @()
foreach ($file in $files) {
  if (-not (Test-Path -LiteralPath $file.Dest)) { continue }
  $expected = Normalize-Text (Render (Read-Text $file.Source))
  $actual = Normalize-Text (Read-Text $file.Dest)
  if ($expected -ne $actual) { $collisions += $file.Dest }
}
if ($collisions.Count -gt 0 -and -not $Force) {
  throw "以下文件已存在且内容与本仓不同；加 -Force 备份后覆盖：`n$($collisions -join "`n")"
}

New-Item -ItemType Directory -Force -Path (Join-Path $Target "commands"), (Join-Path $Target "agents") | Out-Null

foreach ($file in $files) {
  $text = Render (Read-Text $file.Source)
  if (Test-Path -LiteralPath $file.Dest) {
    $expected = Normalize-Text $text
    $actual = Normalize-Text (Read-Text $file.Dest)
    if ($expected -eq $actual) {
      Write-Host "ok $($file.Dest)"
      continue
    }
    $stamp = Get-Date -Format "yyyyMMddHHmmss"
    Copy-Item -LiteralPath $file.Dest -Destination "$($file.Dest).bak-$stamp"
    Write-Host "backup $($file.Dest) -> $($file.Dest).bak-$stamp"
  }
  [System.IO.File]::WriteAllText($file.Dest, $text, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "copy $($file.Source) -> $($file.Dest)"
}

$config = Read-Config
$existing = @()
if ($config.PSObject.Properties.Name -contains "instructions") {
  $existing = @($config.instructions)
}
$wanted = Normalize-Path $instructionsEntry
$already = @($existing | Where-Object { (Normalize-Path $_) -eq $wanted }).Count -gt 0
if (-not $already) {
  # 清掉旧的联接时代条目，避免同时加载不存在的 core.md。
  $legacy = Normalize-Path $legacyEntry
  $kept = @($existing | Where-Object { (Normalize-Path $_) -ne $legacy })
  $config | Add-Member -NotePropertyName instructions -NotePropertyValue (@($kept) + $instructionsEntry) -Force
  Write-Config $config
  Write-Host "instructions += $instructionsEntry"
} else {
  Write-Host "instructions ok"
}

Write-Host "installed"
