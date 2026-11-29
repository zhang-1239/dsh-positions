import { readFileSync } from 'node:fs'

const base = 'http://127.0.0.1:65364'
const img = 'C:\\Users\\lenovo\\.dsh\\attachments\\v1\\objects\\e4\\e49d413c5ccde590726fbff24f2d314fb4c18e35c2617b4ba34e5c980d10a6aa'
const b64 = readFileSync(img).toString('base64')

await fetch(base + '/positions/action', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ type: 'setVision', payload: { enabled: true } })
})

const res = await fetch(base + '/positions/recognize', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ image: 'data:image/jpeg;base64,' + b64 })
})
const json = await res.json()
console.log('status:', res.status, '| ok:', json.ok, '| source:', json.source || '-')
if (json.rows) {
  console.log('rows:', json.rows.length)
  console.log(JSON.stringify(json.rows.slice(0, 6), null, 1))
} else {
  console.log('error:', json.error)
  console.log('raw:', (json.raw || '').slice(0, 300))
  console.log('debug:', JSON.stringify(json.debug))
}

await fetch(base + '/positions/action', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ type: 'setVision', payload: { enabled: false } })
})
