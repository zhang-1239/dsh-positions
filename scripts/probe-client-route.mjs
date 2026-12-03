const base = 'http://127.0.0.1:53978'
const paths = [
  '/dsh/client-plugins/@zhangxij/dsh-positions/client.js',
  '/plugins/@zhangxij/dsh-positions/client.js',
  '/dsh/plugins/@zhangxij/dsh-positions/client.js',
  '/client-plugins/@zhangxij/dsh-positions/client.js',
  '/dsh/client/@zhangxij/dsh-positions/client.js'
]
for (const p of paths) {
  try {
    const r = await fetch(base + p)
    const text = r.ok ? await r.text() : ''
    console.log(p, '->', r.status, r.ok ? text.length + ' bytes | 含理论库: ' + text.includes('理论库') : '')
  } catch (e) {
    console.log(p, 'ERR', e.message)
  }
}
