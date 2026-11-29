import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 在无表头分支之后、name 启发式之后，补一个费用列兜底
const anchor = `          if (best >= 0 && bestScore >= 0.6) mapping.name = best
        }
      }`

if (!s.includes(anchor)) throw new Error('headerless name heuristic anchor not found')

const patch = `          if (best >= 0 && bestScore >= 0.6) mapping.name = best
        }
        if (mapping.fee === undefined && rows.length) {
          const unused = []
          for (let c = 0; c < widest; c++) {
            if (!used.has(c) && c !== mapping.name) unused.push(c)
          }
          let bestFee = -1
          let bestRatio = 0
          for (const c of unused) {
            const numeric = rows.filter((r) => Number.isFinite(Number(String(r[c] || '').trim())) && String(r[c] || '').trim() !== '').length
            const ratio = numeric / rows.length
            if (ratio > bestRatio) { bestRatio = ratio; bestFee = c }
          }
          if (bestFee >= 0 && bestRatio >= 0.5) mapping.fee = bestFee
        }
      }`

s = s.replace(anchor, patch)
writeFileSync(p, s, 'utf8')
console.log('fee column fallback added')
