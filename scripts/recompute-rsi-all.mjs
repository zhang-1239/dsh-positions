const base = 'http://127.0.0.1:49154'
const ids = ['ds-1796572551955-8460-t', 'ds-1797082382089-0d99']
for (const datasetId of ids) {
  const r = await fetch(base + '/theory/action', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'recomputeColumns', payload: { datasetId } })
  })
  const j = await r.json()
  console.log(datasetId, r.status, j.ok, j.error || '', j.ok ? JSON.stringify(j.theory.lastRule && j.theory.lastRule.errors) : '')
}
