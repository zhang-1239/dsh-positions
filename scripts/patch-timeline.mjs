import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) useRef 引入
s = s.replace(
  "const { useEffect, useMemo, useState } = React",
  "const { useEffect, useMemo, useRef, useState } = React"
)

// 2) 时间轴组件，插在 ChartModal 之前
const anchor = "    function ChartModal(props) {"
if (!s.includes(anchor)) throw new Error('ChartModal anchor missing')

const timeline = `    function TimelineRange(props) {
      const { points, primary, range, onChange } = props
      const n = points.length
      const trackRef = useRef(null)
      const [drag, setDrag] = useState(null)
      const pct = (i) => (n <= 1 ? 0 : (i / (n - 1)) * 100)
      const indexAt = (clientX) => {
        const rect = trackRef.current ? trackRef.current.getBoundingClientRect() : null
        if (!rect || rect.width === 0) return 0
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
        return Math.round(ratio * (n - 1))
      }

      useEffect(() => {
        if (!drag) return undefined
        const move = (e) => {
          const idx = indexAt(e.clientX)
          const start = range[0]
          const finish = range[1]
          if (drag.mode === 'start') onChange([Math.min(idx, finish - 1), finish])
          else if (drag.mode === 'end') onChange([start, Math.max(idx, start + 1)])
          else {
            const delta = idx - drag.startIndex
            let ns = drag.startRange[0] + delta
            let nf = drag.startRange[1] + delta
            if (ns < 0) { nf -= ns; ns = 0 }
            if (nf > n - 1) { ns -= nf - (n - 1); nf = n - 1 }
            onChange([Math.max(0, ns), Math.min(n - 1, nf)])
          }
        }
        const up = () => setDrag(null)
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
        return () => {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
        }
      }, [drag, range, n])

      if (n < 2) return null
      const left = pct(range[0])
      const right = pct(range[1])
      const vals = points.map((r) => Number(r[primary]))
      const minV = Math.min.apply(null, vals)
      const maxV = Math.max.apply(null, vals)
      const span = maxV - minV || 1
      const spark = vals.map((v, i) => (i === 0 ? 'M' : 'L') + (i / (n - 1) * 1000).toFixed(1) + ' ' + (60 - ((v - minV) / span) * 54).toFixed(1)).join(' ')

      return h('div', { className: 'pos-timeline' },
        h('div', { className: 'pos-timeline-track', ref: trackRef },
          h('svg', { viewBox: '0 0 1000 64', preserveAspectRatio: 'none', className: 'pos-timeline-spark' },
            h('path', { d: spark, fill: 'none', stroke: '#c7d2e5', strokeWidth: 1 })),
          h('div', {
            className: 'pos-timeline-window',
            style: { left: left + '%', width: Math.max(0.5, right - left) + '%' },
            onMouseDown: (e) => { e.preventDefault(); setDrag({ mode: 'move', startIndex: indexAt(e.clientX), startRange: [range[0], range[1]] }) }
          }),
          h('div', {
            className: 'pos-timeline-handle', style: { left: left + '%' },
            onMouseDown: (e) => { e.preventDefault(); setDrag({ mode: 'start' }) }
          }),
          h('div', {
            className: 'pos-timeline-handle', style: { left: right + '%' },
            onMouseDown: (e) => { e.preventDefault(); setDrag({ mode: 'end' }) }
          })
        ),
        h('div', { className: 'pos-timeline-labels' },
          h('span', null, points[range[0]] ? points[range[0]].date : ''),
          h('span', { className: 'pos-muted' }, (range[1] - range[0] + 1) + ' 条'),
          h('span', null, points[range[1]] ? points[range[1]].date : ''))
      )
    }

` + anchor

s = s.replace(anchor, timeline)

// 3) 移除旧的滑条区块，改为图表下方时间轴
const oldRange = `        h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', margin: '6px 0' } },
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '显示范围'),
          h('input', { type: 'range', min: 0, max: Math.max(0, points.length - 1), value: start, style: { flex: 1 },
            onChange: (e) => setRange([Number(e.target.value), finish]) }),
          h('input', { type: 'range', min: 0, max: Math.max(0, points.length - 1), value: finish, style: { flex: 1 },
            onChange: (e) => setRange([start, Number(e.target.value)]) }),
          h('span', { className: 'pos-muted', style: { fontSize: 12, whiteSpace: 'nowrap' } },
            (start + 1) + '–' + (finish + 1) + ' / ' + points.length)
        ),

        h(ChartSvg, { points, primary, primaryType, secondary, secondaryType, imported, range: [start, finish] }),`

if (!s.includes(oldRange)) throw new Error('old range block not found')

const newRange = `        h(ChartSvg, { points, primary, primaryType, secondary, secondaryType, imported, range: [start, finish] }),
        h(TimelineRange, { points, primary, range: [start, finish], onChange: setRange }),`

s = s.replace(oldRange, newRange)

// 4) CSS
s = s.replace(
  '.pos-toggle.on { background:#2457d6; color:#fff; border-color:#2457d6; }',
  '.pos-toggle.on { background:#2457d6; color:#fff; border-color:#2457d6; }\n.pos-timeline { margin: 6px 0 2px; }\n.pos-timeline-track { position:relative; height:46px; background:#f8fafc; border:1px solid #dde3ee; border-radius:8px; overflow:hidden; cursor:pointer; }\n.pos-timeline-spark { position:absolute; inset:0; width:100%; height:100%; }\n.pos-timeline-window { position:absolute; top:0; bottom:0; background:rgba(36,87,214,.12); border-left:2px solid #2457d6; border-right:2px solid #2457d6; cursor:grab; }\n.pos-timeline-handle { position:absolute; top:0; bottom:0; width:8px; margin-left:-4px; background:#2457d6; border-radius:3px; cursor:ew-resize; }\n.pos-timeline-labels { display:flex; justify-content:space-between; font-size:11px; color:#667085; margin-top:4px; }\n.pos-timeline-labels .pos-muted { color:#98a2b3; }'
)

writeFileSync(p, s, 'utf8')
console.log('timeline range patched')
