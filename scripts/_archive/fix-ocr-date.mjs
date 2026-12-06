import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')
const old = "'没有日期就用今天的日期；判断不了的行跳过；一条都没有就输出 []。',"
if (!s.includes(old)) {
  console.log('anchor missing')
  process.exit(1)
}
const neu = "'没有日期就用 ' + new Date().toISOString().slice(0, 10) + '；判断不了的行跳过；一条都没有就输出 []。',"
s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('date injected')
