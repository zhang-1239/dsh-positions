#!/usr/bin/env node
/**
 * 把 dsh-gs 的 quotes_YYYYMMDD.json + holdings.csv 转成「数据库 → 粘贴导入」用的 TSV。
 *
 * 用法：
 *   node scripts/quotes_to_tsv.mjs --quotes D:\dsh-gs\pingjiayemian\data\quotes_20261106.json \
 *        --holdings D:\dsh-gs\pingjiayemian\holdings.csv --out %TEMP%\eval-20261106.tsv
 *
 * 输出列：日期	股票	行业	量比	换手率	振幅
 * 只读本地文件，不联网；holdings.csv 里的持仓只用于「代码→行业」映射，不写进输出。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

function splitCsvLine(line, delim) {
  const out = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === delim) { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

function readHoldingsIndustry(path) {
  const map = new Map()
  if (!path) return map
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return map
  const header = splitCsvLine(lines[0], ',').map((h) => h.trim())
  const codeAt = header.findIndex((h) => /代码|code/i.test(h))
  const nameAt = header.findIndex((h) => /名称|name/i.test(h))
  const indAt = header.findIndex((h) => /行业|industry/i.test(h))
  if (indAt < 0) return map
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line, ',')
    const code = codeAt >= 0 ? String(cells[codeAt] || '').trim() : ''
    const name = nameAt >= 0 ? String(cells[nameAt] || '').trim() : ''
    const industry = String(cells[indAt] || '').trim()
    if (code) map.set(code, industry)
    if (name && !map.has(name)) map.set(name, industry)
  }
  return map
}

const quotesPath = arg('quotes')
if (!quotesPath) {
  console.error('缺少 --quotes <quotes_YYYYMMDD.json>')
  process.exit(1)
}
const holdingsPath = arg('holdings', '')
const outPath = arg('out', '')

const raw = JSON.parse(readFileSync(quotesPath, 'utf8'))
const quotes = raw.quotes || {}
const date = (String(raw.snapshotAt || '').match(/\d{4}-\d{2}-\d{2}/) || [])[0] ||
  (basename(quotesPath).match(/\d{8}/) || [])[0]?.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3') || ''
const industryMap = readHoldingsIndustry(holdingsPath)

const rows = []
for (const code of Object.keys(quotes)) {
  const q = quotes[code] || {}
  const name = String(q.name || code).trim()
  const industry = industryMap.get(code) || industryMap.get(name) || '默认'
  const vol = q.volumeRatio
  const turn = q.turnoverRate
  const amp = q.amplitude
  if (vol === undefined || turn === undefined || amp === undefined) continue
  rows.push([date, name, industry, vol, turn, amp].join('\t'))
}

if (!rows.length) {
  console.error('没有可转换的行情数据')
  process.exit(1)
}
const output = ['日期\t股票\t行业\t量比\t换手率\t振幅'].concat(rows).join('\n')
if (outPath) {
  writeFileSync(outPath, output + '\n', 'utf8')
  console.log('已写出 ' + rows.length + ' 行 → ' + outPath)
} else {
  console.log(output)
}
