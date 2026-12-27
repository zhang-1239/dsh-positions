import { readFileSync, writeFileSync } from 'node:fs'

// ---------------- 服务端：识别提示词带上 amount ----------------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

s = s.replace(
  "'每项字段：date（YYYY-MM-DD）、time（HH:MM:SS，成交时间，没有就空字符串）、side（买入/卖出/分红）、price（数字）、qty（数字）、name（股票名称，没有就空字符串）。'",
  "'每项字段：date（YYYY-MM-DD）、time（HH:MM:SS，成交时间，没有就空字符串）、side（买入/卖出/分红/红利税）、price（数字）、qty（数字）、amount（数字：分红/红利税时取图片里的「金额」列，买入卖出可省略）、name（股票名称，没有就空字符串）。'"
)
s = s.replace(
  "'每项格式：{\"date\":\"YYYY-MM-DD\",\"time\":\"HH:MM:SS\",\"side\":\"买入/卖出/分红\",\"price\":数字,\"qty\":数字,\"name\":\"股票名\"}'",
  "'每项格式：{\"date\":\"YYYY-MM-DD\",\"time\":\"HH:MM:SS\",\"side\":\"买入/卖出/分红/红利税\",\"price\":数字,\"qty\":数字,\"amount\":数字,\"name\":\"股票名\"}'"
)
s = s.replace(
  "'time 是成交时间，图片里有就填（如 09:35:12），没有就给空字符串；没有日期就用 ' + new Date().toISOString().slice(0, 10) + '；判断不了的行跳过；一条都没有就输出 []。'",
  "'time 是成交时间，图片里有就填（如 09:35:12），没有就给空字符串；分红/红利税行的 amount 取图片里的「金额」列（如果没有金额列，才用 价格×数量）；没有日期就用 ' + new Date().toISOString().slice(0, 10) + '；判断不了的行跳过；一条都没有就输出 []。'"
)

writeFileSync(sp, s, 'utf8')
console.log('server recognize prompt patched')

// ---------------- 客户端 ----------------
const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')

// 1) 别名与标签
c = c.replace(
  "      name: ['股票', '名称', 'name', 'stock', '股票名称', '证券名称', '证券代码', '代码', '股东代码', '证券']",
  "      name: ['股票', '名称', 'name', 'stock', '股票名称', '证券名称', '证券代码', '代码', '股东代码', '证券'],\n      amount: ['金额', 'amount', '红利金额', '分红金额', '到账金额', '入账金额', '发生金额', '清算金额']"
)
c = c.replace(
  "const COLUMN_LABELS = { date: '日期', time: '时间', side: '方向', price: '价格', qty: '数量', fee: '费用', name: '股票' }",
  "const COLUMN_LABELS = { date: '日期', time: '时间', side: '方向', price: '价格', qty: '数量', fee: '费用', name: '股票', amount: '金额' }"
)

// 2) 无表头 7 列约定：日期,方向,价格,数量,费用,股票,金额
const oldHeadless = `        const widest = rows.reduce((max, r) => Math.max(max, r.length), 4)
        const used = new Set(Object.values(mapping))`
if (!c.includes(oldHeadless)) throw new Error('headerless widest not found')
c = c.replace(oldHeadless, `        const widest = rows.reduce((max, r) => Math.max(max, r.length), 4)
        if (widest === 7) { mapping.fee = 4; mapping.name = 5; mapping.amount = 6 }
        const used = new Set(Object.values(mapping))`)

// 3) buildRecords：分红优先取「金额」列
const oldDiv = `          const priceNum = Number(price)
          const qtyNum = Number(get('qty'))
          amount = priceNum > 0 && qtyNum > 0
            ? Math.abs(priceNum * qtyNum)
            : Math.abs(Number(fee) || priceNum || qtyNum || 0)`
if (!c.includes(oldDiv)) throw new Error('dividend amount block not found')
c = c.replace(oldDiv, `          const priceNum = Number(price)
          const qtyNum = Number(get('qty'))
          const listedAmount = Number(get('amount'))
          amount = listedAmount > 0
            ? Math.abs(listedAmount)
            : (priceNum > 0 && qtyNum > 0
              ? Math.abs(priceNum * qtyNum)
              : Math.abs(Number(fee) || priceNum || qtyNum || 0))`)

// 4) 识别结果拼行时带上 amount（第 7 列）
const oldRaw = `      const rowsToRaw = (list) => list.map((r) => {
        const when = r.time ? ((r.date || today()) + ' ' + r.time) : (r.date || '')
        return [when, r.side || '', r.price || '', r.qty || '', '', r.name || ''].join(',')
      }).join('\\n')`
if (!c.includes(oldRaw)) throw new Error('rowsToRaw not found')
c = c.replace(oldRaw, `      const rowsToRaw = (list) => list.map((r) => {
        const when = r.time ? ((r.date || today()) + ' ' + r.time) : (r.date || '')
        return [when, r.side || '', r.price || '', r.qty || '', '', r.name || '', r.amount || ''].join(',')
      }).join('\\n')`)

// 5) 列映射界面也列出「金额」
c = c.replace(
  "['date', 'time', 'side', 'price', 'qty', 'fee', 'name'].map((key) => h('div', { key, className: 'pos-fee-field' },",
  "['date', 'time', 'side', 'price', 'qty', 'fee', 'amount', 'name'].map((key) => h('div', { key, className: 'pos-fee-field' },"
)

writeFileSync(cp, c, 'utf8')
console.log('client amount column + dividend priority patched')
