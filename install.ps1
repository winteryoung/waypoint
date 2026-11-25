# 安装 / 卸载全局 workflow：复制 6 个文件 + instructions 一行
#
# 用法：
#   pwsh -File install.ps1                 # 安装 / 升级（幂等）
#   pwsh -File install.ps1 -Uninstall      # 只删与 core 一致（或上次安装）的副本与 instructions 行
#   pwsh -File install.ps1 -Force          # 同名文件被本地改过时，备份后覆盖
#
# 设计：不建目录联接，不接管 ~/.config/opencode/commands|agents；个人文件可共存。
# 安装清单 .workflow-installed.json 记录上次装过的哈希，用来区分"core 升级"与"本地改过"。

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
$targetFull = [System.IO.Path]::GetFullPath($Target)
$configPath = Join-Path $targetFull "opencode.json"
$manifestPath = Join-Path $targetFull ".workflow-installed.json"
$instructionsEntry = "$corePosix/workflow/core.md"
$legacyEntry = "~/.config/opencode/workflow/core.md"

# 源文件 -> 目标文件；命令里的 {{CORE}} 在复制时替换成实际路径。
$files = @(
  @{ Source = Join-Path $core "global\commands\plan-review.md"; Dest = Join-Path $targetFull "commands\plan-review.md" },
  @{ Source = Join-Path $core "global\commands\review.md"; Dest = Join-Path $targetFull "commands\review.md" },
  @{ Source = Join-Path $core "global\commands\close-task.md"; Dest = Join-Path $targetFull "commands\close-task.md" },
  @{ Source = Join-Path $core "global\agents\plan-reviewer.md"; Dest = Join-Path $targetFull "agents\plan-reviewer.md" },
  @{ Source = Join-Path $core "global\agents\code-reviewer.md"; Dest = Join-Path $targetFull "agents\code-reviewer.md" },
  @{ Source = Join-Path $core "global\agents\implementer.md"; Dest = Join-Path $targetFull "agents\implementer.md" }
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

function Get-Sha([string]$Text) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes((Normalize-Text $Text))
    return ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace("-", "").ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

function Get-Rel([string]$Path) {
  return $Path.Substring($targetFull.Length).TrimStart("\", "/")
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

function Read-Manifest {
  $map = @{}
  if (-not (Test-Path -LiteralPath $manifestPath)) { return $map }
  try {
    $j = (Read-Text $manifestPath) | ConvertFrom-Json
    if ($j -and $j.files) {
      $j.files.PSObject.Properties | ForEach-Object { $map[$_.Name] = [string]$_.Value }
    }
  } catch {
    # Reason: 清单坏了不阻断安装；当作没有清单，按"本地改过"处理。
  }
  return $map
}

function Write-Manifest($Hashes) {
  $filesObj = [pscustomobject]@{}
  foreach ($key in $Hashes.Keys) {
    $filesObj | Add-Member -NotePropertyName $key -NotePropertyValue $Hashes[$key]
  }
  $rootObj = [pscustomobject]@{ files = $filesObj }
  [System.IO.File]::WriteAllText($manifestPath, ($rootObj | ConvertTo-Json -Depth 5), (New-Object System.Text.UTF8Encoding($false)))
}

if ($Uninstall) {
  $manifest = Read-Manifest
  foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath $file.Dest)) { continue }
    $rel = Get-Rel $file.Dest
    $currentSha = Get-Sha (Read-Text $file.Dest)
    $ours = $false
    if (Test-Path -LiteralPath $file.Source) {
      $ours = (Get-Sha (Render (Read-Text $file.Source))) -eq $currentSha
    }
    if (-not $ours -and $manifest[$rel] -and $manifest[$rel] -eq $currentSha) { $ours = $true }
    if ($ours) {
      Remove-Item -LiteralPath $file.Dest -Force
      Write-Host "remove $($file.Dest)"
    } else {
      Write-Warning "内容不是 core 装的那份，保留：$($file.Dest)"
    }
  }
  if (Test-Path -LiteralPath $manifestPath) { Remove-Item -LiteralPath $manifestPath -Force }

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

$manifest = Read-Manifest

# 预检：同名且既不是当前 core 版、也不是上次安装版，才需要 -Force。
$collisions = @()
foreach ($file in $files) {
  if (-not (Test-Path -LiteralPath $file.Dest)) { continue }
  $rel = Get-Rel $file.Dest
  $text = Render (Read-Text $file.Source)
  if ((Get-Sha $text) -eq (Get-Sha (Read-Text $file.Dest))) { continue }
  $currentSha = Get-Sha (Read-Text $file.Dest)
  if ($manifest[$rel] -and $manifest[$rel] -eq $currentSha) { continue }
  $collisions += $file.Dest
}
if ($collisions.Count -gt 0 -and -not $Force) {
  throw "以下文件被本地改过（既不是当前 core 版，也不是上次安装版）；加 -Force 备份后覆盖：`n$($collisions -join "`n")"
}

New-Item -ItemType Directory -Force -Path (Join-Path $targetFull "commands"), (Join-Path $targetFull "agents") | Out-Null

$hashes = @{}
foreach ($file in $files) {
  $rel = Get-Rel $file.Dest
  $text = Render (Read-Text $file.Source)
  $newSha = Get-Sha $text
  if (Test-Path -LiteralPath $file.Dest) {
    $currentSha = Get-Sha (Read-Text $file.Dest)
    if ($currentSha -eq $newSha) {
      $hashes[$rel] = $newSha
      Write-Host "ok $($file.Dest)"
      continue
    }
    if (-not ($manifest[$rel] -and $manifest[$rel] -eq $currentSha)) {
      $stamp = Get-Date -Format "yyyyMMddHHmmss"
      Copy-Item -LiteralPath $file.Dest -Destination "$($file.Dest).bak-$stamp"
      Write-Host "backup $($file.Dest) -> $($file.Dest).bak-$stamp"
    }
  }
  [System.IO.File]::WriteAllText($file.Dest, $text, (New-Object System.Text.UTF8Encoding($false)))
  $hashes[$rel] = $newSha
  Write-Host "copy $($file.Source) -> $($file.Dest)"
}
Write-Manifest $hashes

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
