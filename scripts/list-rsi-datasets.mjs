import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const list = db.prepare('SELECT id, name, applied_columns, fields FROM datasets').all()
const out = []
for (const d of list) {
  let applied = []
  try { applied = JSON.parse(d.applied_columns || '[]') } catch {}
  const hasRsi = applied.some((st) => st && st.op === 'rsi')
  console.log(d.id, '|', d.name, '| rsi步骤:', hasRsi)
  if (hasRsi) out.push(d.id)
}
console.log('IDS=' + out.join(','))
db.close()
