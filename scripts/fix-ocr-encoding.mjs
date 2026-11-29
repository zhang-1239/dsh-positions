import { readFileSync, writeFileSync } from 'node:fs'

// 1) ocr.ps1 写入 UTF-8 文件
const psPath = 'D:\\PositionsWorkbench\\plugin\\scripts\\ocr.ps1'
let ps = readFileSync(psPath, 'utf8')
ps = ps.replace('param([string]$Path)', 'param([string]$Path, [string]$Out)')
ps = ps.replace(
  'foreach ($line in $result.Lines) { Write-Output $line.Text }',
  [
    '$lines = @()',
    'foreach ($line in $result.Lines) { $lines += $line.Text }',
    'if ($Out) { [System.IO.File]::WriteAllLines($Out, $lines, (New-Object System.Text.UTF8Encoding($false))) }',
    'else { foreach ($line in $lines) { Write-Output $line } }'
  ].join('\n')
)
writeFileSync(psPath, ps, 'utf8')

// 2) index.js 用 -Out 并读取 UTF-8
const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

const spawnRe = /const result = spawnSync\(psExe, \[[^\]]*\], \{[\s\S]*?\}\)/
if (!spawnRe.test(s)) throw new Error('spawn block not found')

const newSpawn = `const outPath = join(tmpdir(), 'positions-ocr-' + stamp + '.txt')
    const result = spawnSync(psExe, ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-File', psPath, '-Path', imgPath, '-Out', outPath], {
      encoding: 'utf8',
      timeout: 60000,
      windowsHide: false
    })
    let raw = ''
    try {
      raw = readFileSync(outPath, 'utf8')
    } catch {
      raw = ''
    }
    try { unlinkSync(outPath) } catch { /* ignore */ }
    if (!raw.trim()) {
      throw new Error('OCR 没有输出：status=' + result.status + ' ' + String(result.stderr || '').slice(0, 160).replace(/\\s+/g, ' '))
    }`
s = s.replace(spawnRe, newSpawn)

// 删除旧的 raw 读取块（如果还残留）
s = s.replace(`    const raw = String(result.stdout || '')\n`, '')

writeFileSync(p, s, 'utf8')
console.log('utf8 ocr output wired')
