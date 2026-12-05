<#
    tools/pack-release.ps1 —— 生成可对外发布的游戏包（zip）

    X2#15：报告指出工程根目录混入了开发资产（tools/ 校验脚本、__verify_*.html 自检页、
    _archive/ 归档目录、README.md 等），直接“整目录右键压缩”会把这些调试资产一起发出去。
    本脚本逐文件遍历并按排除表过滤，只把游戏运行所需文件放进包内，最后打印打包结果与
    “确认没有混入开发资产”的自检结论。

    用法：
        powershell -ExecutionPolicy Bypass -File tools\pack-release.ps1
        powershell -ExecutionPolicy Bypass -File tools\pack-release.ps1 -OutFile D:\x\ws.zip
#>
param(
    [string]$Root,
    [string]$OutFile
)

$ErrorActionPreference = 'Stop'

if (-not $Root) { $Root = Split-Path -Parent $PSScriptRoot }
if (-not (Test-Path $Root)) { throw "项目根目录不存在：$Root" }
$Root = (Resolve-Path $Root).Path
if (-not $OutFile) { $OutFile = Join-Path $Root 'output\ws_0.0.05-A0.5_release.zip' }

# 不进发布包：开发/校验/归档目录
$excludeDirs = @('tools', '_archive', 'temp', 'output', '.git', '.vscode', '.idea', 'node_modules')
# 不进发布包：开发说明与系统垃圾文件
$excludeNames = @('README.md', '.gitignore', '.DS_Store', 'Thumbs.db', 'Desktop.ini', 'pack-release.ps1')
# 不进发布包：自检页、备份、日志、历史包
$excludePatterns = @('__verify_*.html', '*_backup*', '*_bak*', '*_old*', '*.log', '*.zip')

function Test-ExcludedName([string]$name) {
    foreach ($p in $excludePatterns) {
        if ($name -like $p) { return $true }
    }
    return $false
}

$stage = Join-Path $env:TEMP ('ws_release_' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $stage | Out-Null

$copied = 0
$skippedDirs = @()
$skippedFiles = 0

Get-ChildItem $Root -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($Root.Length).TrimStart('\')
    $parts = $rel.Split('\')

    # 任一上级目录命中排除表，整个文件不进包
    if ($parts.Count -gt 1) {
        $dirs = $parts[0..($parts.Count - 2)]
        foreach ($seg in $dirs) {
            if ($excludeDirs -contains $seg) {
                if ($skippedDirs -notcontains $seg) { $skippedDirs += $seg }
                return
            }
        }
    }

    if ($excludeNames -contains $_.Name) { $script:skippedFiles++; return }
    if (Test-ExcludedName $_.Name) { $script:skippedFiles++; return }

    $dest = Join-Path $stage $rel
    $destDir = Split-Path -Parent $dest
    if (-not (Test-Path $destDir)) { New-Item -ItemType Directory -Force -Path $destDir | Out-Null }
    Copy-Item $_.FullName $dest -Force
    $copied++
}

if ($copied -eq 0) { throw "没有可打包的文件，请检查 Root 是否正确：$Root" }

$outDir = Split-Path -Parent $OutFile
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Force -Path $outDir | Out-Null }
if (Test-Path $OutFile) { Remove-Item $OutFile -Force }

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    $stage,
    $OutFile,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $false
)

# 打包后自检：确认开发资产没有混进包里
$zip = [System.IO.Compression.ZipFile]::OpenRead($OutFile)
$bad = @($zip.Entries | Where-Object {
        $_.FullName -match '(^|/)(tools|_archive|__verify|temp|output)/' -or
        $_.FullName -match '__verify_.*\.html$' -or
        $_.FullName -match '(^|/)README\.md$'
    })
$entryCount = $zip.Entries.Count
$zip.Dispose()

Remove-Item $stage -Recurse -Force

$sizeMb = [math]::Round((Get-Item $OutFile).Length / 1MB, 2)
Write-Output "打包完成：$OutFile"
Write-Output "包内文件数：$entryCount（打包 $copied 个）"
Write-Output "包体积：$sizeMb MB"
if ($skippedDirs.Count -gt 0) { Write-Output ("已跳过目录：" + ($skippedDirs -join '、')) }
Write-Output "已跳过开发文件：$skippedFiles 个"
if ($bad.Count -eq 0) {
    Write-Output "自检结果：通过 —— 包内无 tools / _archive / __verify / README 等开发资产"
} else {
    Write-Output "自检结果：失败 —— 以下开发资产混入包内，请补进排除表："
    $bad | ForEach-Object { Write-Output ("  " + $_.FullName) }
    exit 1
}
