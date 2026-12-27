const base = 'http://127.0.0.1:57706'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return { status: r.status, body: await r.json() }
}

const name = '__轮次测试__'
await act('addTrade', { name, date: '2025-01-02', side: '买入', price: 10, qty: 100 })
await act('addTrade', { name, date: '2025-01-03', side: '卖出', price: 11, qty: 100 })
await act('addTrade', { name, date: '2025-02-01', side: '买入', price: 9, qty: 100 })
await act('addTrade', { name, date: '2025-02-02', side: '卖出', price: 10, qty: 100 })

const w1 = await act('addWave', { name, date: '2025-01-02' })
console.log('开第1轮:', w1.status, w1.body.ok, w1.body.error || '')
const st = w1.body.state.stocks.find((s) => s.name === name)
const recs = st.records
console.log('records:', recs.map((r, i) => i + ':' + r.date + ':' + (r.waveId || '-')).join(' | '))

const newWave = await act('assignRecordsToWave', { name, indexes: [0, 1] })
console.log('有进行中轮时新建一轮:', newWave.status, newWave.body.ok, newWave.body.error || '')
const st2 = newWave.body.state.stocks.find((s) => s.name === name)
console.log('waves:', st2.dividend.waves.map((w) => w.label + ':' + w.status + ':' + w.startDate).join(' | '))
console.log('records:', st2.records.map((r, i) => i + ':' + (r.waveId || '-')).join(' | '))

const un = await act('unassignRecords', { name, indexes: [0] })
const st3 = un.body.state.stocks.find((s) => s.name === name)
console.log('移出第1笔:', un.status, un.body.ok, '| records:', st3.records.map((r) => r.waveId || '-').join(' | '))

await act('deleteStock', { name })
console.log('清理完成')
