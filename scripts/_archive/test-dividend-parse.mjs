import { readFileSync } from 'node:fs'

const src = readFileSync('D:/PositionsWorkbench/plugin/client.js', 'utf8')
const slice = (a, b) => {
  const i = src.indexOf(a)
  const j = src.indexOf(b, i)
  if (i < 0 || j < 0) throw new Error('slice failed ' + a)
  return src.slice(i, j)
}

const code = [
  slice('function normSide', 'const COLUMN_ALIASES'),
  slice('const COLUMN_ALIASES', 'function parseImport'),
  'function today() { return "2026-11-27" }'
].join('\n')

const api = new Function(code + '\nreturn { parseTable, buildRecords };')()

const text = [
  '三七互娱',
  '方向,时间,数量,单价,费用',
  '分红,2025/9/3,0,0.00,-609.00',
  '分红税,2026/1/9,,,42.00',
  '卖,2026/1/8,-1000,26.79,19.71',
  '买,2026/1/12,500,30.02,5.00'
].join('\n')

const table = api.parseTable(text)
console.log('header:', JSON.stringify(table.header))
console.log('mapping:', JSON.stringify(table.mapping), '| defaultName:', table.defaultName)
const rows = api.buildRecords(table, table.mapping, { side: '买入', date: '2026-11-27', defaultName: table.defaultName || '' })
console.log(JSON.stringify(rows, null, 1))
