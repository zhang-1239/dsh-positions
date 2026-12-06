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

const cases = {
  'Excel（标题+表头+负数卖出）': [
    '宝信软件',
    '方向,时间,数量,单价,费用',
    '买,2026/10/30,200,16.10,5.03',
    '卖,2026/11/2,-200,16.17,6.65',
    '卖,2026/11/23,-400,16.12,8.30'
  ].join('\n'),
  '无标题+负数': [
    '方向,时间,数量,单价,费用',
    '买,2026/10/30,200,16.10,5.03',
    '卖,2026/11/2,-200,16.17,6.65'
  ].join('\n'),
  'OCR 五行': [
    '2026-11-27,卖出,16.24,200,,宝信软件',
    '2026-11-27,卖出,0.477,2000,,券商ETF华宝'
  ].join('\n')
}

for (const [name, text] of Object.entries(cases)) {
  const table = api.parseTable(text)
  const rows = api.buildRecords(table, table.mapping, { side: '买入', date: '2026-11-27', defaultName: table.defaultName || '' })
  console.log('== ' + name)
  console.log('  header:', JSON.stringify(table.header), '| mapping:', JSON.stringify(table.mapping), '| defaultName:', table.defaultName)
  console.log('  rows:', JSON.stringify(rows))
}
