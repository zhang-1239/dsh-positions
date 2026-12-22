import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 逐行滚动计算
const oldBase = "      const base = { cumQty: stock.cumQty, cumInvest: stock.cumInvest }"
if (!s.includes(oldBase)) throw new Error('base line not found')

const newBase = `      const base = { cumQty: stock.cumQty, cumInvest: stock.cumInvest }
      const calcPreviews = (() => {
        let run = base
        return rows.map((row) => {
          const p = previewCalc(run, row, category)
          if (!p.error && typeof p.cumQty === 'number') run = { cumQty: p.cumQty, cumInvest: Number(p.cumInvest) }
          return p
        })
      })()`

s = s.replace(oldBase, newBase)

// 2) 渲染时用预计算结果
const oldCall = "              const p = previewCalc(base, row, category)"
if (!s.includes(oldCall)) throw new Error('preview call not found')
s = s.replace(oldCall, "              const p = calcPreviews[i]")

writeFileSync(p, s, 'utf8')
console.log('calc rows now chained')
