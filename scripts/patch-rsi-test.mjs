import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\test\\server.test.mjs'
let s = readFileSync(p, 'utf8')

s = s.replace(
  `          { values: { f_time: '2025-01-03 09:32', f_close: 4, f_low: 4, f_vol: 10, f_amt: 4000 } }`,
  `          { values: { f_time: '2025-01-03 09:32', f_close: 4, f_low: 4, f_vol: 10, f_amt: 4000 } },
          { values: { f_time: '2025-01-03 09:33', f_close: 5, f_low: 5, f_vol: 10, f_amt: 5000 } }`
)

s = s.replace(
  `  assert.strictEqual(calcDs.rows[2].values[byLabel('RSI2')], 100, '连续上涨 RSI 应为 100')`,
  `  assert.strictEqual(calcDs.rows[0].values[byLabel('RSI2')], undefined, '分时第一根不出 RSI')
  assert.strictEqual(calcDs.rows[1].values[byLabel('RSI2')], undefined, '分时第二根不出 RSI')
  assert.strictEqual(calcDs.rows[4].values[byLabel('RSI2')], 100, '当天第三根起连续上涨 RSI 应为 100')`
)

writeFileSync(p, s, 'utf8')
console.log('test updated for per-day RSI rule')
