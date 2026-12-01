import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const old = `      const [range, setRange] = useState(() => {
        const n = points.length
        if (n <= 12) return [0, Math.max(0, n - 1)]
        const size = Math.max(10, Math.min(60, Math.round(n * 0.4)))
        return [n - size, n - 1]
      })`

if (!s.includes(old)) throw new Error('range init not found')

const neu = `      const [range, setRange] = useState(() => {
        const n = points.length
        const size = Math.min(n, 30)
        return [Math.max(0, n - size), Math.max(0, n - 1)]
      })`

s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('default window = last 30 points')
