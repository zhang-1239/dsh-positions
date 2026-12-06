const reg = await (await fetch('https://registry.npmjs.org/@zhangxij/dsh-positions/0.3.4')).json()
const buf = Buffer.from(await (await fetch(reg.dist.tarball)).arrayBuffer())
const tar = await import('node:zlib')
// 用 tar 解包需要外部命令；这里改为直接找 tgz 里的文本片段（gzip 压缩，先解压）
const zlib = await import('node:zlib')
const raw = zlib.gunzipSync(buf)
const text = raw.toString('latin1')

const hasAutoTax = text.includes('dividendTaxRate') || text.includes('taxRate')
const hasAmount = text.includes('amount')
console.log('0.3.4 包内含 dividendTaxRate/taxRate:', hasAutoTax)
console.log('0.3.4 包内含 amount 字段:', hasAmount)
const m = text.match(/hold\s*days|30\s*\?\s*0\.2|0\.2\s*:/)
console.log('旧税率片段:', m ? m[0] : '未直接匹配')
