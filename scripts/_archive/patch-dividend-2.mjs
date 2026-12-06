import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) buildRecords：分红/红利税按金额
const oldBuild = `        let qty = Number(get('qty'))
        let side = normSide(get('side')) || (mapping.side === undefined ? (options.side || '') : '')
        if (Number.isFinite(qty) && qty < 0) { qty = Math.abs(qty); side = '卖出' }
        const price = get('price')
        let invalid = ''
        if (!side) invalid = '缺少方向'
        else if (!(Number(price) > 0)) invalid = '价格无效'
        else if (!(Number.isFinite(qty) && qty > 0)) invalid = '数量无效'
        return {
          date: normalizeDate(get('date') || options.date || today()),
          side,
          price,
          qty: Number.isFinite(qty) ? String(qty) : get('qty'),
          fee: get('fee'),
          name: get('name') || (options.defaultName || ''),
          invalid
        }`

if (!s.includes(oldBuild)) throw new Error('buildRecords body not found')

const newBuild = `        let qty = Number(get('qty'))
        let side = normSide(get('side')) || (mapping.side === undefined ? (options.side || '') : '')
        if (Number.isFinite(qty) && qty < 0) { qty = Math.abs(qty); side = '卖出' }
        const price = get('price')
        const fee = get('fee')
        const dividend = side === '分红' || side === '红利税'
        let invalid = ''
        let amount = 0
        if (!side) invalid = '缺少方向'
        else if (dividend) {
          amount = Math.abs(Number(fee) || Number(price) || Number(get('qty')) || 0)
          if (!(amount > 0)) invalid = '金额无效'
        }
        else if (!(Number(price) > 0)) invalid = '价格无效'
        else if (!(Number.isFinite(qty) && qty > 0)) invalid = '数量无效'
        return {
          date: normalizeDate(get('date') || options.date || today()),
          side,
          price: dividend ? 0 : price,
          qty: dividend ? 0 : (Number.isFinite(qty) ? String(qty) : get('qty')),
          fee: dividend ? '' : fee,
          amount: dividend ? amount : undefined,
          name: get('name') || (options.defaultName || ''),
          invalid
        }`

s = s.replace(oldBuild, newBuild)

// 2) calcRecords：分红/红利税按金额
const oldCalc = `          if (r.side === '分红') {
            const taxRate = r.taxRate != null ? Number(r.taxRate) : dividendTaxRate(source, r.date)
            const tax = turnover * taxRate
            const net = turnover - tax
            cumInvest -= net
            return {
              date: r.date, side: '分红', price: Number(r.price), qty: Number(r.qty),
              fee: tax, net, cumQty, cumInvest,
              cost: cumQty > 0 ? cumInvest / cumQty : null, taxRate, feeFromImport: false
            }
          }`

if (!s.includes(oldCalc)) throw new Error('calc dividend block not found')

const newCalc = `          if (r.side === '分红' || r.side === '红利税') {
            const amount = Number(r.amount != null ? r.amount : turnover) || 0
            if (r.side === '分红') cumInvest -= amount
            else cumInvest += amount
            return {
              date: r.date, side: r.side, price: 0, qty: 0,
              fee: amount, net: r.side === '分红' ? -amount : amount,
              cumQty, cumInvest,
              cost: cumQty > 0 ? cumInvest / cumQty : null,
              amount, feeFromImport: true
            }
          }`

s = s.replace(oldCalc, newCalc)

// 3) Ledger 显示：分红/红利税行价格为 —
const oldRow = `              h('td', null, r.price.toFixed(2)),
              h('td', null, r.qty),
              h('td', null, r.feeFromImport ? r.fee.toFixed(2) + '*' : r.fee.toFixed(2)),`

if (!s.includes(oldRow)) throw new Error('ledger row not found')

const newRow = `              h('td', null, r.side === '分红' || r.side === '红利税' ? '—' : r.price.toFixed(2)),
              h('td', null, r.side === '分红' || r.side === '红利税' ? '—' : r.qty),
              h('td', null, r.fee.toFixed(2)),`

s = s.replace(oldRow, newRow)

// 4) 分红行 chip 文案
s = s.replace(
  "r.side === '分红' ? '分红 ' + Math.round((r.taxRate || 0) * 100) + '% 税' : '实际成交'",
  "r.side === '分红' ? '分红' : (r.side === '红利税' ? '红利税' : '实际成交')"
)

writeFileSync(p, s, 'utf8')
console.log('dividend calc + display patched')
