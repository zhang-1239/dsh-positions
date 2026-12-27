const base = 'http://127.0.0.1:49154'
const st = await (await fetch(base + '/theory/state')).json()
const runs = (st.theory && st.theory.backtests) || []
console.log('backtests:', runs.length)
const run = runs[runs.length - 1]
if (run) {
  console.log('run:', run.id, run.datasetId, (run.trades || []).length, (run.sample || []).length)
  const r = await fetch(base + '/theory/action', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'getTradeWindow', payload: { runId: run.id, index: 0 } })
  })
  const j = await r.json()
  const w = j.theory && j.theory.lastWindow
  console.log('window:', r.status, j.ok, w ? w.bars.length : j.error)
  if (w) {
    const b = w.bars[Math.min(5, w.bars.length - 1)]
    console.log('sample bar:', JSON.stringify(b))
    console.log('has v/rsi/macd:', w.bars.some((x) => x.v != null), w.bars.some((x) => x.rsi6 != null), w.bars.some((x) => x.hist != null))
  }
} else {
  console.log('no backtest runs; keys:', Object.keys(st.theory || {}))
}
