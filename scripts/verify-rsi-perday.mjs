import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const rsiKey = keyOf('RSI6')
const timeKey = keyOf('时间')
for (const r of rows) {
  const v = JSON.parse(r.values_json)
  const t = String(v[timeKey] || '')
  if (t.startsWith('2026-11-20 09:3')) {
    console.log(t, '收盘', v[keyOf('收盘')], 'RSI6', v[rsiKey])
  }
  if (t === '2026-11-20 09:37') break
}
db.close()
