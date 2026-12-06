const base = 'http://127.0.0.1:53978'
for (const p of ['/', '/index.html', '/app', '/dsh', '/dsh/', '/v1/client', '/client']) {
  try {
    const r = await fetch(base + p)
    const t = await r.text()
    console.log(p, r.status, t.length, JSON.stringify(t.slice(0, 120)))
  } catch (e) {
    console.log(p, 'ERR', e.message)
  }
}
