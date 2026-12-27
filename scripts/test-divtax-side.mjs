const base = 'http://127.0.0.1:57706'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return { status: r.status, body: await r.json() }
}

const name = '__红利税测试__'
const res = await act('addTrade', { name, date: '2025-07-20', side: '股息红利差异扣税', amount: 16.23 })
const stock = res.body.state.stocks.find((s) => s.name === name)
console.log('side 归一化:', res.status, res.body.ok, stock && stock.records[0])
await act('deleteStock', { name })
console.log('清理完成')
