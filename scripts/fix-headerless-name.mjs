import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const old = `      } else {
        mapping.date = 0
        mapping.side = 1
        mapping.price = 2
        mapping.qty = 3
      }
      return { header, rows, mapping }`

if (!s.includes(old)) throw new Error('headerless branch not found')

const neu = `      } else {
        mapping.date = 0
        mapping.side = 1
        mapping.price = 2
        mapping.qty = 3
        const widest = rows.reduce((max, r) => Math.max(max, r.length), 4)
        const used = new Set(Object.values(mapping))
        if (mapping.name === undefined && rows.length) {
          let best = -1
          let bestScore = 0
          for (let c = 0; c < widest; c++) {
            if (used.has(c)) continue
            const score = rows.filter((r) => looksLikeName(r[c])).length / rows.length
            if (score > bestScore) { bestScore = score; best = c }
          }
          if (best >= 0 && bestScore >= 0.6) mapping.name = best
        }
      }
      return { header, rows, mapping }`

s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('headerless name heuristic added')
