import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 导出：分红/红利税 → 收益（金额），红利税用负数
const oldExport = `    const records = (s.records || []).map((r) => {
      const out = { date: r.date, side: SIDE_TO_MINI[r.side] || r.side, price: Number(r.price), qty: Number(r.qty) }
      if (r.feeOverride !== undefined && r.feeOverride !== null) out.fee = Number(r.feeOverride)
      return out
    })`

if (!s.includes(oldExport)) throw new Error('export records not found')

const newExport = `    const records = (s.records || []).map((r) => {
      if (r.side === '分红' || r.side === '红利税') {
        const amount = Number(r.amount || 0) * (r.side === '红利税' ? -1 : 1)
        return { date: r.date, side: '收益', price: amount, qty: 1 }
      }
      const out = { date: r.date, side: SIDE_TO_MINI[r.side] || r.side, price: Number(r.price), qty: Number(r.qty) }
      if (r.feeOverride !== undefined && r.feeOverride !== null) out.fee = Number(r.feeOverride)
      return out
    })`

s = s.replace(oldExport, newExport)

// 导入：收益 → 分红/红利税
const oldImport = `    const records = (s.records || []).map((r) => {
      const out = {
        date: r.date,
        side: SIDE_FROM_MINI[r.side] || r.side,
        price: Number(r.price),
        qty: Number(r.qty)
      }
      if (r.fee !== undefined) out.feeOverride = Number(r.fee)
      return out
    })`

if (!s.includes(oldImport)) throw new Error('import records not found')

const newImport = `    const records = (s.records || []).map((r) => {
      if (r.side === '收益') {
        const amount = Number(r.price) * (Number(r.qty) || 1)
        return amount < 0
          ? { date: r.date, side: '红利税', amount: Math.abs(amount) }
          : { date: r.date, side: '分红', amount: Math.abs(amount) }
      }
      const out = {
        date: r.date,
        side: SIDE_FROM_MINI[r.side] || r.side,
        price: Number(r.price),
        qty: Number(r.qty)
      }
      if (r.fee !== undefined) out.feeOverride = Number(r.fee)
      return out
    })`

s = s.replace(oldImport, newImport)

writeFileSync(p, s, 'utf8')
console.log('mini export/import dividend mapping patched')
