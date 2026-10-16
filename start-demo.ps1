param([switch]$InstallDependencies)
$ErrorActionPreference = 'Stop'
$projectPath = $PSScriptRoot
$runtimeRoot = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies'
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$nodePath = if ($nodeCommand) { $nodeCommand.Source } else { Join-Path $runtimeRoot 'node\bin\node.exe' }
if (-not (Test-Path -LiteralPath $nodePath)) { throw '需要 Node.js 20 或更新版本，请安装后重试。' }
$env:PATH = (Split-Path -Parent $nodePath) + [IO.Path]::PathSeparator + $env:PATH
$serverPath = Join-Path $projectPath 'server'
Push-Location -LiteralPath $serverPath
try {
  if ($InstallDependencies -or -not (Test-Path -LiteralPath 'node_modules\express')) {
    $pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
    $pnpmPath = if ($pnpmCommand) { $pnpmCommand.Source } else { Join-Path $runtimeRoot 'bin\fallback\pnpm.cmd' }
    if (-not (Test-Path -LiteralPath $pnpmPath)) { throw '需要 pnpm。请安装后在 server 目录执行 pnpm install --frozen-lockfile。' }
    & $pnpmPath install --frozen-lockfile --ignore-scripts --config.confirmModulesPurge=false
    if ($LASTEXITCODE -ne 0) { throw '依赖安装未成功，请检查网络和 pnpm 输出。' }
  }
  & $nodePath index.js
} finally { Pop-Location }
