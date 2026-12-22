import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 给柱顶标签留空间（上下余量）+ 底部留白
s = s.replace(
  "      const W = 860, H = 250, padL = 56, padR = 12, padT = 22, padB = 34",
  "      const W = 860, H = 290, padL = 56, padR = 12, padT = 30, padB = 52"
)

s = s.replace(
  `      let lo = 0, hi = 0
      dates.forEach((d) => { const v = byDate.get(d).profit; lo = Math.min(lo, v); hi = Math.max(hi, v) })
      const span = (hi - lo) || 1`,
  `      let lo = 0, hi = 0
      dates.forEach((d) => { const v = byDate.get(d).profit; lo = Math.min(lo, v); hi = Math.max(hi, v) })
      const headroom = (hi - lo) * 0.2 || 1
      hi += headroom
      lo -= headroom
      const span = (hi - lo) || 1`
)

writeFileSync(p, s, 'utf8')
console.log('chart headroom patched')
