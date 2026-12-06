import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const old = `      return { header, rows, mapping, defaultName }`

if (!s.includes(old)) throw new Error('parseTable return not found')

const neu = `      if (mapping.fee === undefined && rows.length) {
        const usedCols = new Set(Object.values(mapping))
        const widestCols = rows.reduce((max, r) => Math.max(max, r.length), 0)
        let bestFee = -1
        let bestRatio = 0
        for (let c = 0; c < widestCols; c++) {
          if (usedCols.has(c)) continue
          if (String(header[c] || '').includes('股票') || String(header[c] || '').includes('名称')) continue
          const numeric = rows.filter((r) => String(r[c] || '').trim() !== '' && Number.isFinite(Number(String(r[c] || '').trim()))).length
          const ratio = numeric / rows.length
          if (ratio > bestRatio) { bestRatio = ratio; bestFee = c }
        }
        if (bestFee >= 0 && bestRatio >= 0.5) mapping.fee = bestFee
      }
      return { header, rows, mapping, defaultName }`

s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('fee fallback for both branches')
