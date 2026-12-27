import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

s = s.replace(
  "hint: '按收盘价算 Wilder RSI（周期 6）'",
  "hint: '按收盘价算 RSI（周期 6；分时口径：每日重置、09:32 起出值）'"
)
s = s.replace(
  "RSI6: { desc: '按分钟收盘价算的 Wilder RSI，周期 6（东财 / 通达信口径）', formula: 'RSI6 = 100 − 100 / (1 + 平均涨幅 / 平均跌幅)，周期 6' }",
  "RSI6: { desc: '分时：每日重置、初始为 0，09:32 起出值；日线：连续计算（东财 / 通达信口径）', formula: 'RSI6 = SMA(MAX(收盘−前收,0),6,1) / SMA(ABS(收盘−前收),6,1) × 100' }"
)

writeFileSync(p, s, 'utf8')
console.log('RSI hint text updated')
