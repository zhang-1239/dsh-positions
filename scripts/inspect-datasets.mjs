import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const datasets = db.prepare('SELECT id, kind, name, fields FROM datasets').all()
for (const d of datasets) {
  const n = db.prepare('SELECT COUNT(*) AS c FROM dataset_rows WHERE dataset_id = ?').get(d.id)
  console.log(d.id, '|', d.kind, '|', d.name, '| rows:', n.c)
  try {
    const fields = JSON.parse(d.fields || '[]')
    console.log('  fields:', fields.map((f) => f.label + '(' + f.key + ')').slice(0, 20).join(', '))
  } catch { console.log('  fields parse fail') }
}
const rows = db.prepare(
  "SELECT r.date, r.values_json FROM dataset_rows r JOIN datasets d ON d.id = r.dataset_id WHERE d.name LIKE '%三花%' ORDER BY r.rowid"
).all()
console.log('三花 rows:', rows.length)
if (rows.length) {
  console.log('first date:', rows[0].date, '| last date:', rows[rows.length - 1].date)
  const idx = rows.findIndex((r) => String(r.date || '').includes('2026-11-20 09:35'))
  console.log('09:35 index:', idx, '| date:', rows[idx] && rows[idx].date)
  if (idx >= 0) {
    for (let k = Math.max(0, idx - 8); k <= idx; k++) {
      let v = {}
      try { v = JSON.parse(rows[k].values_json) } catch {}
      const keys = Object.keys(v).slice(0, 8)
      console.log(k, rows[k].date, keys.map((key) => key + '=' + v[key]).join(' '))
    }
  }
}
db.close()
