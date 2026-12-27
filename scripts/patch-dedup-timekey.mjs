import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 统一时间格式 HH:MM:SS
const helperAnchor = "      const applyTable = (table, useMapping) => {"
if (!s.includes(helperAnchor)) throw new Error('applyTable anchor missing')
s = s.replace(helperAnchor, `      const timeKeyOf = (value) => {
        const m = /^(\\d{1,2}):(\\d{2})(?::(\\d{2}))?/.exec(String(value || '').trim())
        return m ? m[1].padStart(2, '0') + ':' + m[2] + ':' + (m[3] || '00') : ''
      }
` + helperAnchor)

s = s.replace(
  "            set.add([String(r.date), String(r.time || '').slice(0, 8), String(r.side), Number(r.price) || 0, Number(r.qty) || 0, Number(r.amount) || 0].join('|'))",
  "            set.add([String(r.date), timeKeyOf(r.time), String(r.side), Number(r.price) || 0, Number(r.qty) || 0, Number(r.amount) || 0].join('|'))"
)
s = s.replace(
  `          const key = [
            String(base.date), String(base.time || '').slice(0, 8), String(base.side),
            Number(base.price) || 0, Number(base.qty) || 0, Number(base.amount) || 0
          ].join('|')`,
  `          const key = [
            String(base.date), timeKeyOf(base.time), String(base.side),
            Number(base.price) || 0, Number(base.qty) || 0, Number(base.amount) || 0
          ].join('|')`
)

writeFileSync(p, s, 'utf8')
console.log('time key normalized to HH:MM:SS')
