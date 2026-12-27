const base = 'http://127.0.0.1:57706'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return { status: r.status, body: await r.json() }
}

const name = '__抵扣测试__'
await act('addTrade', { name, date: '2025-01-02', side: '买入', price: 10, qty: 100 })
const w = await act('addWave', { name, date: '2025-01-02' })
const id = w.body.state.stocks.find((s) => s.name === name).dividend.waves[0].id
const off = await act('setWaveOffset', { name, id, on: false })
const wave = off.body.state.stocks.find((s) => s.name === name).dividend.waves[0]
console.log('关抵扣:', off.status, off.body.ok, 'offsetOpening =', wave.offsetOpening)
const on = await act('setWaveOffset', { name, id, on: true })
console.log('开抵扣:', on.status, on.body.ok, 'offsetOpening =', on.body.state.stocks.find((s) => s.name === name).dividend.waves[0].offsetOpening)
await act('deleteStock', { name })
console.log('清理完成')
