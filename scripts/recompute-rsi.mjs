const base = 'http://127.0.0.1:49154'
const act = async (type, payload) => {
  const r = await fetch(base + '/theory/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return { status: r.status, body: await r.json() }
}

const dsId = 'ds-1796572551955-8460-t'
const res = await act('recomputeColumns', { datasetId: dsId })
console.log('重算:', res.status, res.body.ok, res.body.error || '')
if (res.body.ok) {
  console.log('lastRule:', JSON.stringify(res.body.theory.lastRule || {}).slice(0, 300))
}
