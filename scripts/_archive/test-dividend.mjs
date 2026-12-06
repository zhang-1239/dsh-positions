const base = 'http://127.0.0.1:53749'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}

const name = '__测试分红__'
const a = await act('addTrade', { name, date: '2026-01-09', side: '分红', amount: 609 })
console.log('add 分红:', a.ok, JSON.stringify(a.state.stocks.find((s) => s.name === name)?.records?.slice(-1)))

const b = await act('addTrade', { name, date: '2026-01-13', side: '红利税', amount: 42 })
console.log('add 红利税:', b.ok, JSON.stringify(b.state.stocks.find((s) => s.name === name)?.records?.slice(-1)))

const c = await act('addTrade', { name, date: '2026-01-14', side: '红利', amount: 100 })
console.log('add 红利别名:', c.ok, JSON.stringify(c.state.stocks.find((s) => s.name === name)?.records?.slice(-1)))

const d = await act('deleteStock', { name })
console.log('清理:', d.ok, !d.state.stocks.some((s) => s.name === name))
