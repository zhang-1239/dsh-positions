import { readFileSync, writeFileSync } from 'node:fs'

// 服务端：兼容旧的「每股股息 × 股数」记录
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

const old = `  if (side === '分红' || side === '红利税') {
    const amount = Math.abs(num(raw.amount !== undefined ? raw.amount : (raw.fee !== undefined ? raw.fee : (raw.price !== undefined ? raw.price : raw.qty))))
    if (!(amount > 0)) return null
    return { date, side, amount }
  }`

if (!s.includes(old)) throw new Error('server dividend branch not found')

const neu = `  if (side === '分红' || side === '红利税') {
    let amount
    if (raw.amount !== undefined) amount = Math.abs(num(raw.amount))
    else if (num(raw.price) > 0 && num(raw.qty) > 0) amount = Math.abs(num(raw.price) * num(raw.qty))
    else amount = Math.abs(num(raw.fee !== undefined ? raw.fee : (raw.price !== undefined ? raw.price : raw.qty)))
    if (!(amount > 0)) return null
    return { date, side, amount }
  }`

s = s.replace(old, neu)
writeFileSync(sp, s, 'utf8')
console.log('server legacy dividend compat')

// 客户端：导入时同样兼容
const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')

const oldClient = `          amount = Math.abs(Number(fee) || Number(price) || Number(get('qty')) || 0)`

if (!c.includes(oldClient)) throw new Error('client dividend amount not found')

const newClient = `          const priceNum = Number(price)
          const qtyNum = Number(get('qty'))
          amount = priceNum > 0 && qtyNum > 0
            ? Math.abs(priceNum * qtyNum)
            : Math.abs(Number(fee) || priceNum || qtyNum || 0)`

c = c.replace(oldClient, newClient)
writeFileSync(cp, c, 'utf8')
console.log('client legacy dividend compat')
