const base = 'http://127.0.0.1:53978'
const html = await (await fetch(base + '/')).text()
console.log('page bytes:', html.length)
const hits = [...html.matchAll(/[^"'\s>]*positions[^"'\s<]*/g)].map((m) => m[0]).slice(0, 10)
console.log('含 positions 的片段:', hits.join('\n'))
const jsons = [...html.matchAll(/__DSH_BOOT__\s*=\s*({[\s\S]*?});/g)].map((m) => m[1])
console.log('boot 片段数:', jsons.length)
if (jsons[0]) {
  const boot = JSON.parse(jsons[0])
  const plugins = boot.plugins || boot.clientPlugins || []
  console.log('boot keys:', Object.keys(boot).join(','))
  console.log('plugins:', JSON.stringify(plugins).slice(0, 600))
}
