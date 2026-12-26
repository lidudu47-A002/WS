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
if (-not $OutFile) {
    # 包名跟随 version.js 的唯一版本源，避免脚本里再硬编码一份版本号（旧写法会把包名永远钉死在 0.0.05-A0.5）
    $ver = 'unknown'
    $verFile = Join-Path $Root '公用文件\js\version.js'
    if (Test-Path $verFile) {
        $m = [regex]::Match((Get-Content -LiteralPath $verFile -Raw -Encoding UTF8), "VERSION\s*=\s*'([^']+)'")
        if ($m.Success) { $ver = $m.Groups[1].Value }
    }
    $OutFile = Join-Path $Root ('output\ws_' + $ver + '_release.zip')
}

# 不进发布包：开发/校验/归档目录、开发说明文件、自检页、备份、日志、历史包
# 规则清单已外置到 tools\pack-excludes.txt，此处不再硬编码
# ---------- 排除表：外置到 tools\pack-excludes.txt，新增开发资产只需改该文件 ----------
$excludeListFile = Join-Path $PSScriptRoot 'pack-excludes.txt'
if (-not (Test-Path -LiteralPath $excludeListFile)) {
    throw "排除表不存在：$excludeListFile"
}
$excludeDirs = @()
$excludeNames = @()
$excludePatterns = @()
$section = 'dirs'
foreach ($exLine in (Get-Content -LiteralPath $excludeListFile -Encoding UTF8)) {
    $t = $exLine.Trim()
    if ($t -eq '' -or $t.StartsWith('#')) { continue }
    if ($t -match '^\[(.+)\]$') { $section = $Matches[1].Trim().ToLower(); continue }
    switch ($section) {
        'dirs' { $excludeDirs += $t }
        'names' { $excludeNames += $t }
        'patterns' { $excludePatterns += $t }
        default { throw "排除表分节未知：[$section]（规则：$t）" }
    }
}
if ($excludeDirs.Count -eq 0 -and $excludeNames.Count -eq 0 -and $excludePatterns.Count -eq 0) {
    throw "排除表为空，拒绝打包：$excludeListFile"
}
Write-Output ("排除表：{0} 条（目录 {1} / 名称 {2} / 模式 {3}）" -f ($excludeDirs.Count + $excludeNames.Count + $excludePatterns.Count), $excludeDirs.Count, $excludeNames.Count, $excludePatterns.Count)

function Test-ExcludedEntry {
    param([string]$EntryPath)
    $segs = $EntryPath -split '/'
    if ($segs.Count -eq 0) { return $false }
    $leaf = $segs[$segs.Count - 1]
    for ($si = 0; $si -lt $segs.Count - 1; $si++) {
        if ($excludeDirs -contains $segs[$si]) { return $true }
    }
    if ($excludeNames -contains $leaf) { return $true }
    foreach ($pat in $excludePatterns) {
        if ($leaf -like $pat) { return $true }
    }
    return $false
}
# 不进发布包：开发说明与系统垃圾文件
# 不进发布包：自检页、备份、日志、历史包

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
$bad = @($zip.Entries | Where-Object { Test-ExcludedEntry $_.FullName })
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
