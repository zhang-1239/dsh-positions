import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 已有记录的去重键：加上时间和金额
s = s.replace(
  "            set.add([String(r.date), String(r.side), Number(r.price), Number(r.qty)].join('|'))",
  "            set.add([String(r.date), String(r.time || '').slice(0, 8), String(r.side), Number(r.price) || 0, Number(r.qty) || 0, Number(r.amount) || 0].join('|'))"
)

// 2) 解析后的去重：同样带时间/金额，并增加「同批次内」去重
const oldParsed = `        const parsed = filled.map((r) => {
          const base = r.name
            ? Object.assign({}, r, { auto: false, isNew: !known.has(r.name) && !r.inherited })
            : Object.assign({}, r, { auto: !!matchByPrice(stocks, r.price), isNew: false })
          const key = [String(base.date), String(base.side), Number(base.price), Number(base.qty)].join('|')
          const duplicate = !!(base.name && existingKeys.get(base.name) && existingKeys.get(base.name).has(key))
          return Object.assign({}, base, { duplicate })
        })`
if (!s.includes(oldParsed)) throw new Error('parsed block not found')

const newParsed = `        const seenBatch = new Map()
        const parsed = filled.map((r) => {
          const base = r.name
            ? Object.assign({}, r, { auto: false, isNew: !known.has(r.name) && !r.inherited })
            : Object.assign({}, r, { auto: !!matchByPrice(stocks, r.price), isNew: false })
          const key = [
            String(base.date), String(base.time || '').slice(0, 8), String(base.side),
            Number(base.price) || 0, Number(base.qty) || 0, Number(base.amount) || 0
          ].join('|')
          let duplicate = false
          if (base.name) {
            const exist = existingKeys.get(base.name)
            let batchSet = seenBatch.get(base.name)
            if (!batchSet) { batchSet = new Set(); seenBatch.set(base.name, batchSet) }
            duplicate = !!(exist && exist.has(key)) || batchSet.has(key)
            if (!duplicate) batchSet.add(key)
          }
          return Object.assign({}, base, { duplicate })
        })`
s = s.replace(oldParsed, newParsed)

// 3) 提示文案
s = s.replace(
  "' 条与已有记录重复（日期+方向+价格+数量一致），导入时会跳过'",
  "' 条重复（日期+时间+方向+价格/金额+数量完全一致，含同批次内重复），导入时会跳过'"
)

writeFileSync(p, s, 'utf8')
console.log('dedup logic now includes time, amount, and within-batch')
