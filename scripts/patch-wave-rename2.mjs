import { readFileSync, writeFileSync } from 'node:fs'

const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')
c = c.split("(hasOpen ? '当前波' : '新一轮')").join("(hasOpen ? '本轮' : '新一轮')")
c = c.split("openWave ? '归入当前波' : '新建一轮并归入'").join("openWave ? '归入本轮' : '新建一轮并归入'")
c = c.split("openWave ? '把所选归入当前波' : '把所选建成一轮'").join("openWave ? '把所选归入本轮' : '把所选建成一轮'")
writeFileSync(cp, c, 'utf8')

const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')
const pairs = [
  ["('第' + (waves.length + 1) + '波')", "('第' + (waves.length + 1) + '轮')"],
  ["('第' + (dividend.waves.length + 1) + '波')", "('第' + (dividend.waves.length + 1) + '轮')"],
  ["'两只股票都有进行中的波次，先在分红账本结束其中一波再合并'", "'两只股票都有进行中的轮次，先在分红账本结束其中一轮再合并'"],
  ["'波次名称不能为空'", "'轮次名称不能为空'"],
  ["'没有未分波的买入/卖出记录'", "'没有未分轮次的买入/卖出记录'"],
  ["'先勾选要归波的成交记录'", "'先勾选要归入轮次的成交记录'"],
  ["'选中的成交里已经有归波的，请只选未分波的记录'", "'选中的成交里已经归入轮次的，请只选未分轮次的记录'"],
  ["'这只股票已有一轮在进行中，先结束它或把记录归入当前波'", "'这只股票已有一轮在进行中，先结束它或把记录归入本轮'"]
]
for (const [from, to] of pairs) s = s.split(from).join(to)
writeFileSync(sp, s, 'utf8')
console.log('remaining UI messages renamed')
