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

const api = new Function(code + '\nreturn { parseTable, buildRecords, matchHeader, COLUMN_ALIASES };')()

const text = [
  '2026-11-27,卖出,16.24,200,,宝信软件',
  '2026-11-27,卖出,0.477,2000,,券商ETF华宝',
  '2026-11-27,卖出,34.3,200,,中航光电',
  '2026-11-27,卖出,32.53,200,,三花智控'
].join('\n')

const table = api.parseTable(text)
console.log('match 卖出/side:', api.matchHeader('卖出', 'side'));
console.log('aliases side:', JSON.stringify(api.COLUMN_ALIASES && api.COLUMN_ALIASES.side));
console.log('header:', JSON.stringify(table.header))
console.log('mapping:', JSON.stringify(table.mapping))
console.log('rows:', JSON.stringify(table.rows.slice(0, 2)))
console.log('records:', JSON.stringify(api.buildRecords(table, table.mapping)))
