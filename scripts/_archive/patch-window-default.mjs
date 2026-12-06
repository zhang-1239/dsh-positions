import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 默认只显示一段（约 40%，最多 60 条），让框可见可拖
const oldInit = `      const [range, setRange] = useState([0, Math.max(0, points.length - 1)])`

if (!s.includes(oldInit)) throw new Error('range init not found')

const newInit = `      const [range, setRange] = useState(() => {
        const n = points.length
        if (n <= 12) return [0, Math.max(0, n - 1)]
        const size = Math.max(10, Math.min(60, Math.round(n * 0.4)))
        return [n - size, n - 1]
      })`

s = s.replace(oldInit, newInit)

// 时间轴下方加提示
const oldLabels = `        h('div', { className: 'pos-timeline-labels' },
          h('span', null, points[range[0]] ? points[range[0]].date : ''),
          h('span', { className: 'pos-muted' }, (range[1] - range[0] + 1) + ' 条'),
          h('span', null, points[range[1]] ? points[range[1]].date : ''))
      )`

if (!s.includes(oldLabels)) throw new Error('timeline labels not found')

const newLabels = `        h('div', { className: 'pos-timeline-labels' },
          h('span', null, points[range[0]] ? points[range[0]].date : ''),
          h('span', { className: 'pos-muted' }, '拖动框左右移动 · 拖两侧改宽度 · 共 ' + (range[1] - range[0] + 1) + ' 条'),
          h('span', null, points[range[1]] ? points[range[1]].date : ''))
      )`

s = s.replace(oldLabels, newLabels)

// 可见抓取条
s = s.replace(
  ".pos-window-edge.left { left:-2px; }\n.pos-window-edge.right { right:-2px; }",
  ".pos-window-edge.left { left:-2px; }\n.pos-window-edge.right { right:-2px; }\n.pos-window-edge::after { content:''; position:absolute; top:8px; bottom:8px; left:4px; width:2px; background:#2457d6; border-radius:1px; }"
)

writeFileSync(p, s, 'utf8')
console.log('timeline default window patched')
