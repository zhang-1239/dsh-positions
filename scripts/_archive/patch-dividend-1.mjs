import { readFileSync, writeFileSync } from 'node:fs'

// ---------- 服务端 ----------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

// 方向别名
const oldSide = `  const side = raw.side === '卖出' ? '卖出' : raw.side === '买入' ? '买入' : raw.side === '分红' ? '分红' : null
  const price = num(raw.price)
  const qty = num(raw.qty)
  if (!side || price <= 0 || qty <= 0) return null`

if (!s.includes(oldSide)) throw new Error('side block not found')

const newSide = `  const sideRaw = str(raw.side).trim()
  const side = sideRaw === '卖出' || sideRaw === '卖'
    ? '卖出'
    : sideRaw === '买入' || sideRaw === '买'
      ? '买入'
      : ['分红', '红利', '股息', '派息'].includes(sideRaw)
        ? '分红'
        : ['红利税', '分红税', '扣税', '税'].includes(sideRaw)
          ? '红利税'
          : null
  if (!side) return null
  if (side === '分红' || side === '红利税') {
    const amount = Math.abs(num(raw.amount !== undefined ? raw.amount : (raw.fee !== undefined ? raw.fee : (raw.price !== undefined ? raw.price : raw.qty))))
    if (!(amount > 0)) return null
    return { date, side, amount }
  }
  const price = num(raw.price)
  const qty = num(raw.qty)
  if (price <= 0 || qty <= 0) return null`

s = s.replace(oldSide, newSide)

writeFileSync(sp, s, 'utf8')
console.log('server dividend amount patched')

// ---------- 客户端 ----------
const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')

// normSide 别名
const oldNorm = `    function normSide(value) {
      const v = String(value || '').trim().toLowerCase()
      if (v === '买入' || v === '买' || v === 'b' || v === 'buy') return '买入'
      if (v === '卖出' || v === '卖' || v === 's' || v === 'sell') return '卖出'
      if (v === '分红' || v === '红利' || v === 'dividend') return '分红'
      return ''
    }`

if (!c.includes(oldNorm)) throw new Error('normSide not found')

const newNorm = `    function normSide(value) {
      const v = String(value || '').trim().toLowerCase()
      if (v === '买入' || v === '买' || v === 'b' || v === 'buy') return '买入'
      if (v === '卖出' || v === '卖' || v === 's' || v === 'sell') return '卖出'
      if (v === '分红' || v === '红利' || v === '股息' || v === '派息' || v === 'dividend') return '分红'
      if (v === '红利税' || v === '分红税' || v === '扣税' || v === '税' || v === 'tax') return '红利税'
      return ''
    }`

c = c.replace(oldNorm, newNorm)

writeFileSync(cp, c, 'utf8')
console.log('client normSide patched')
