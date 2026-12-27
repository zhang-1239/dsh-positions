import { readFileSync, writeFileSync } from 'node:fs'

const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')

const pairs = [
  ['未分波', '未分轮次'],
  ['波次', '轮次'],
  ['开一波', '开一轮'],
  ['开波日期', '开始日期'],
  ['新的一波', '新一轮'],
  ['上一波', '上一轮'],
  ['这一波', '这一轮'],
  ['下一波', '下一轮'],
  ['本波', '本轮'],
  ['一波', '一轮'],
  ['归波', '归入轮次'],
  ['分多波', '分多轮'],
  ['整波清仓', '整轮清仓'],
  ['多波', '多轮']
]
for (const [from, to] of pairs) c = c.split(from).join(to)

writeFileSync(cp, c, 'utf8')
const left = c.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => l.includes('波'))
console.log('client remaining 波 lines:', left.length)
for (const [n, l] of left.slice(0, 20)) console.log(n, l.trim().slice(0, 100))

const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')
const spairs = [
  ['已有一波在进行中，先结束它', '已有一轮在进行中，先结束它'],
  ['已有一波在进行中，先结束它或把记录归入当前波', '已有一轮在进行中，先结束它或把记录归入本轮'],
  ['开波日期', '开始日期'],
  ['上一波', '上一轮'],
  ['这一波', '这一轮'],
  ['新开一波', '新开一轮'],
  ['历史波', '历史轮次']
]
for (const [from, to] of spairs) s = s.split(from).join(to)
s = s.replace("label: '第' + (dividend.waves.length + 1) + '波'", "label: '第' + (dividend.waves.length + 1) + '轮'")
s = s.replace(
  "label: str(item.label).trim().slice(0, 20) || ('第' + (index + 1) + '波')",
  "label: str(item.label).trim().slice(0, 20) || ('第' + (index + 1) + '轮')"
)
writeFileSync(sp, s, 'utf8')
const sleft = s.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => l.includes('波'))
console.log('server remaining 波 lines:', sleft.length)
for (const [n, l] of sleft.slice(0, 20)) console.log(n, l.trim().slice(0, 100))
