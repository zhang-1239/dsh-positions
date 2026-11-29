const base = 'http://127.0.0.1:49898'
const r = await fetch(base + '/positions/state')
const j = await r.json()
const stocks = j.state.stocks || []
const dividend = []
for (const s of stocks) {
  for (const rec of s.records || []) {
    if (rec.side === '分红' || rec.side === '红利税' || rec.amount !== undefined) {
      dividend.push({ stock: s.name, ...rec })
    }
  }
}
console.log('带分红/红利税的记录数:', dividend.length)
console.log(JSON.stringify(dividend.slice(0, 8), null, 1))
const sides = {}
for (const s of stocks) for (const rec of s.records || []) sides[rec.side] = (sides[rec.side] || 0) + 1
console.log('方向统计:', JSON.stringify(sides))
