import { readFileSync, writeFileSync } from 'node:fs'

// ---------------- 服务端 ----------------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

const oldServer = `  deleteRecord(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票')

    let index = num(payload?.index, -1)
    const match = payload?.match
    if (isObject(match)) {
      index = stock.records.findIndex(
        (r) =>
          r.date === match.date &&
          r.side === match.side &&
          Number(r.price) === Number(match.price) &&
          Number(r.qty) === Number(match.qty)
      )
    }
    if (index < 0 || index >= stock.records.length) throw bad('找不到这条成交')
    stock.records.splice(index, 1)
    return state
  },`

if (!s.includes(oldServer)) throw new Error('server deleteRecord not found')

const newServer = `  deleteRecord(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票')

    const hhmmss = (value) => {
      const m = /^(\\d{1,2}):(\\d{2})(?::(\\d{2}))?/.exec(String(value || '').trim())
      return m ? m[1].padStart(2, '0') + ':' + m[2] + ':' + (m[3] || '00') : ''
    }
    const match = isObject(payload?.match) ? payload.match : null
    const sameAsMatch = (r) => {
      if (!r || !match) return false
      if (r.date !== match.date || r.side !== match.side) return false
      if (hhmmss(match.time) && hhmmss(r.time) !== hhmmss(match.time)) return false
      if (r.side === '分红' || r.side === '红利税') {
        return Math.abs(Number(r.amount) || 0) === Math.abs(Number(match.amount) || 0)
      }
      return Number(r.price) === Number(match.price) && Number(r.qty) === Number(match.qty)
    }
    let index = num(payload?.index, -1)
    const indexOk = index >= 0 && index < stock.records.length && (!match || sameAsMatch(stock.records[index]))
    if (!indexOk) {
      index = match ? stock.records.findIndex(sameAsMatch) : -1
    }
    if (index < 0 || index >= stock.records.length) throw bad('找不到这条成交')
    stock.records.splice(index, 1)
    return state
  },`

s = s.replace(oldServer, newServer)
writeFileSync(sp, s, 'utf8')
console.log('server deleteRecord match fixed')

// ---------------- 客户端 ----------------
const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')

// 1) 行内删除按钮带上原始索引
c = c.replace(
  "h('button', { key: 'x', className: 'pos-link danger', onClick: () => onDeleteRecord(stock.name, r) }, '删除'),",
  "h('button', { key: 'x', className: 'pos-link danger', onClick: () => onDeleteRecord(stock.name, r, i) }, '删除'),"
)
// 2) 右键菜单删除也带上索引
c = c.replace(
  "                  onDeleteRecord(stock.name, stock.records[menu.index])\n                  setMenu(null)",
  "                  onDeleteRecord(stock.name, stock.records[menu.index], menu.index)\n                  setMenu(null)"
)
// 3) Page 的 onDeleteRecord：带上时间/金额，并优先用索引
const oldClient = "        onDeleteRecord: (name, row) => act('deleteRecord', { name, index: rawIndexOf(state, name, row), match: { date: row.date, side: row.side, price: row.price, qty: row.qty } })"
if (!c.includes(oldClient)) throw new Error('client onDeleteRecord not found')
const newClient = "        onDeleteRecord: (name, row, index) => act('deleteRecord', { name, index: typeof index === 'number' ? index : rawIndexOf(state, name, row), match: { date: row.date, time: row.time || '', side: row.side, price: row.price, qty: row.qty, amount: row.amount } })"
c = c.replace(oldClient, newClient)

writeFileSync(cp, c, 'utf8')
console.log('client delete passes index + time/amount')
