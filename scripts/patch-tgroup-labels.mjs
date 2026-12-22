import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 分组统计加买卖数量
s = s.replace(
  "          g = { label: r.groupLabel, buy: 0, sell: 0, buyCount: 0, sellCount: 0, endDate: '', endTime: '', records: [] }",
  "          g = { label: r.groupLabel, buy: 0, sell: 0, buyQty: 0, sellQty: 0, buyCount: 0, sellCount: 0, endDate: '', endTime: '', records: [] }"
)
s = s.replace(
  "        if (r.side === '买入') { g.buy += r.net; g.buyCount += 1 }",
  "        if (r.side === '买入') { g.buy += r.net; g.buyQty += Number(r.qty || 0); g.buyCount += 1 }"
)
s = s.replace(
  "          g.sell += r.net\n          g.sellCount += 1",
  "          g.sell += r.net\n          g.sellQty += Number(r.qty || 0)\n          g.sellCount += 1"
)

// 2) 按日聚合加数量
s = s.replace(
  "        if (!d) { d = { date: g.endDate, profit: 0, count: 0, groups: [] }; byDate.set(g.endDate, d) }\n        d.profit += g.profit\n        d.count += 1",
  "        if (!d) { d = { date: g.endDate, profit: 0, count: 0, buyQty: 0, sellQty: 0, groups: [] }; byDate.set(g.endDate, d) }\n        d.profit += g.profit\n        d.buyQty += g.buyQty\n        d.sellQty += g.sellQty\n        d.count += 1"
)

// 3) 柱顶标签：收益 + 数量
const oldLabel = `                h('title', null, d + '：' + day.count + ' 笔，合计 ' + day.profit.toFixed(2)),`
if (!s.includes(oldLabel)) throw new Error('title line not found')

const newLabel = `                h('title', null, d + '：' + day.count + ' 笔，合计 ' + day.profit.toFixed(2) + '，买入 ' + day.buyQty + ' 股，卖出 ' + day.sellQty + ' 股'),`

s = s.replace(oldLabel, newLabel)

const oldDot = `                day.count > 1
                  ? h('circle', { cx: x + barW / 2, cy: (up ? yTop - 8 : yTop + hgt + 8), r: 3.4, fill: '#1d4ed8' })
                  : null,`

if (!s.includes(oldDot)) throw new Error('dot line not found')

const newDot = `                day.count > 1
                  ? h('circle', { cx: x + barW / 2, cy: (up ? yTop - 8 : yTop + hgt + 8), r: 3.4, fill: '#1d4ed8' })
                  : null,
                h('text', {
                  x: x + barW / 2, y: up ? yTop - (day.count > 1 ? 16 : 6) : yTop + hgt + (day.count > 1 ? 16 : 8),
                  textAnchor: 'middle', fontSize: 9, fill: up ? '#b42318' : '#047857'
                }, (day.profit >= 0 ? '+' : '') + (dates.length > 12 ? day.profit.toFixed(0) : day.profit.toFixed(2))),
                h('text', {
                  x: x + barW / 2, y: up ? yTop - (day.count > 1 ? 26 : 16) : yTop + hgt + (day.count > 1 ? 26 : 18),
                  textAnchor: 'middle', fontSize: 8, fill: '#667085'
                }, day.buyQty === day.sellQty ? String(day.sellQty) : day.buyQty + '/' + day.sellQty),`

s = s.replace(oldDot, newDot)

// 4) 表格加买卖数量列
s = s.replace(
  "['结束日期', 'T组', '买入净额', '卖出净额', '收益', '状态', '明细']",
  "['结束日期', 'T组', '买入数量', '卖出数量', '买入净额', '卖出净额', '收益', '状态', '明细']"
)
s = s.replace(
  `                  h('td', null, g.label),
                  h('td', null, g.buyCount ? g.buy.toFixed(2) : '—'),`,
  `                  h('td', null, g.label),
                  h('td', null, g.buyQty || '—'),
                  h('td', null, g.sellQty || '—'),
                  h('td', null, g.buyCount ? g.buy.toFixed(2) : '—'),`
)
s = s.replace(
  "                      h('td', { colSpan: 7, style: { background: '#f8fafc' } },",
  "                      h('td', { colSpan: 9, style: { background: '#f8fafc' } },"
)

// 5) 图表说明补一句
s = s.replace(
  "'红=盈利、绿=亏损；蓝点是当天有多笔 T 合并；点柱子看当天明细。T 结束时间取组内卖出日。'",
  "'红=盈利、绿=亏损；柱顶为当日收益和数量（买入/卖出不一致时显示 买/卖）；蓝点是当天有多笔 T 合并；点柱子看当天明细。T 结束时间取组内卖出日。'"
)

writeFileSync(p, s, 'utf8')
console.log('T group chart labels + qty columns patched')
