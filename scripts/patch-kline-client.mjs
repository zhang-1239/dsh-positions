import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) hooks 放到组件顶部
const oldTop = `    function TradeChart(props) {
      const win = props && props.win
      if (!win || !Array.isArray(win.bars) || !win.bars.length) return null`
if (!s.includes(oldTop)) throw new Error('TradeChart top not found')

s = s.replace(oldTop, `    function TradeChart(props) {
      const [pickIdx, setPickIdx] = useState(-1)
      const [hoverIdx, setHoverIdx] = useState(-1)
      const win = props && props.win
      if (!win || !Array.isArray(win.bars) || !win.bars.length) return null`)

// 2) 在 return 前插入：选中信息、十字线、副图
const returnAnchor = `      return h('div', { style: { marginTop: 10, border: '1px solid #eef1f6', borderRadius: 10, padding: 8 } },`
if (!s.includes(returnAnchor)) throw new Error('TradeChart return not found')

const pre = `      const idxAt = (e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        const ratio = rect.width ? (e.clientX - rect.left) / rect.width : 0
        const raw = (ratio * W - padL - step / 2) / step
        return Math.max(0, Math.min(bars.length - 1, Math.round(raw)))
      }
      const showIdx = pickIdx >= 0 && pickIdx < bars.length ? pickIdx : (hoverIdx >= 0 && hoverIdx < bars.length ? hoverIdx : -1)
      const showBar = showIdx >= 0 ? bars[showIdx] : null
      if (showIdx >= 0) {
        nodes.push(h('line', { key: 'cross', x1: xOf(showIdx), x2: xOf(showIdx), y1: padT, y2: H - padB, stroke: '#94a3b8', strokeWidth: 1, strokeDasharray: '4 3' }))
        nodes.push(h('circle', { key: 'crossc', cx: xOf(showIdx), cy: yOf(Number(showBar.c)), r: 3, fill: '#2457d6' }))
      }
      const infoText = showBar
        ? String(showBar.t || '').slice(0, 16) +
          '  开 ' + Number(showBar.o).toFixed(2) + ' 高 ' + Number(showBar.h).toFixed(2) + ' 低 ' + Number(showBar.l).toFixed(2) + ' 收 ' + Number(showBar.c).toFixed(2) +
          (showBar.v != null ? '  量 ' + Number(showBar.v).toFixed(0) : '') +
          (showBar.rsi6 != null ? '  RSI6 ' + Number(showBar.rsi6).toFixed(2) : '') +
          (showBar.rsi12 != null ? ' / ' + Number(showBar.rsi12).toFixed(2) : '')
        : '点击 K 线查看该根的时间 / 价格'

      // 成交量副图
      const vMax = Math.max.apply(null, bars.map((b) => Number(b.v) || 0).concat([0])) || 1
      const volH = 72
      const volNodes = [h('text', { key: 'vl', x: padL, y: 11, fontSize: 10, fill: '#667085' }, '成交量')]
      bars.forEach((b, i) => {
        const v = Number(b.v)
        if (!Number.isFinite(v)) return
        const hh = Math.max(1, (v / vMax) * (volH - 22))
        const up = Number(b.c) >= Number(b.o)
        volNodes.push(h('rect', { key: 'v' + i, x: xOf(i) - 4, y: volH - 4 - hh, width: 8, height: hh, fill: up ? '#b42318' : '#047857', opacity: 0.72 }))
      })

      // RSI 副图
      const rsiH = 92
      const rsiTop = 16
      const rsiBot = rsiH - 8
      const ry = (v) => rsiBot - (Number(v) / 100) * (rsiBot - rsiTop)
      const rsiNodes = [
        h('text', { key: 'rl', x: padL, y: 12, fontSize: 10, fill: '#667085' }, 'RSI6 / RSI12'),
        h('line', { key: 'r30', x1: padL, x2: W - padR, y1: ry(30), y2: ry(30), stroke: '#e5e7eb', strokeDasharray: '3 3' }),
        h('line', { key: 'r70', x1: padL, x2: W - padR, y1: ry(70), y2: ry(70), stroke: '#e5e7eb', strokeDasharray: '3 3' })
      ]
      const rsiLine = (key, color) => {
        const pts = bars.map((b, i) => (Number.isFinite(Number(b[key])) ? [xOf(i), ry(Number(b[key]))] : null)).filter(Boolean)
        if (pts.length < 2) return null
        return h('polyline', { key: key + 'line', points: pts.map((pt) => pt[0] + ',' + pt[1]).join(' '), fill: 'none', stroke: color, strokeWidth: 1.4 })
      }
      rsiNodes.push(rsiLine('rsi6', '#2457d6'))
      rsiNodes.push(rsiLine('rsi12', '#b45309'))

      // MACD 副图
      const macdH = 96
      const macdTop = 16
      const macdBot = macdH - 10
      const mvals = bars.map((b) => [b.dif, b.dea, b.hist]).flat().map(Number).filter(Number.isFinite)
      const mMax = Math.max.apply(null, mvals.concat([0])) || 1
      const mMin = Math.min.apply(null, mvals.concat([0])) || -1
      const my = (v) => macdBot - ((Number(v) - mMin) / (mMax - mMin)) * (macdBot - macdTop)
      const macdNodes = [
        h('text', { key: 'ml', x: padL, y: 12, fontSize: 10, fill: '#667085' }, 'MACD(12,26,9)'),
        h('line', { key: 'm0', x1: padL, x2: W - padR, y1: my(0), y2: my(0), stroke: '#e5e7eb' })
      ]
      bars.forEach((b, i) => {
        const hv = Number(b.hist)
        if (!Number.isFinite(hv)) return
        const y0 = my(0)
        const y1 = my(hv)
        macdNodes.push(h('rect', { key: 'mh' + i, x: xOf(i) - 3, y: Math.min(y0, y1), width: 6, height: Math.max(1, Math.abs(y1 - y0)), fill: hv >= 0 ? '#b42318' : '#047857', opacity: 0.6 }))
      })
      const macdLine = (key, color) => {
        const pts = bars.map((b, i) => (Number.isFinite(Number(b[key])) ? [xOf(i), my(Number(b[key]))] : null)).filter(Boolean)
        if (pts.length < 2) return null
        return h('polyline', { key: key + 'line', points: pts.map((pt) => pt[0] + ',' + pt[1]).join(' '), fill: 'none', stroke: color, strokeWidth: 1.3 })
      }
      macdNodes.push(macdLine('dif', '#2457d6'))
      macdNodes.push(macdLine('dea', '#b45309'))

` + returnAnchor

s = s.replace(returnAnchor, pre)

// 3) 信息行 + 主 svg 事件 + 副图渲染
const oldSvg = `        h('div', { style: { overflowX: 'auto' } },
          h('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H }, nodes)),`
if (!s.includes(oldSvg)) throw new Error('main svg line not found')

const newSvg = `        h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 4, minHeight: 16 } }, infoText),
        h('div', { style: { overflowX: 'auto' } },
          h('svg', {
            width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, style: { display: 'block', cursor: 'crosshair' },
            onClick: (e) => setPickIdx(idxAt(e)),
            onMouseMove: (e) => setHoverIdx(idxAt(e)),
            onMouseLeave: () => setHoverIdx(-1)
          }, nodes),
          h('svg', { width: W, height: volH, viewBox: '0 0 ' + W + ' ' + volH, style: { display: 'block', marginTop: 2 } }, volNodes),
          h('svg', { width: W, height: rsiH, viewBox: '0 0 ' + W + ' ' + rsiH, style: { display: 'block', marginTop: 2 } }, rsiNodes),
          h('svg', { width: W, height: macdH, viewBox: '0 0 ' + W + ' ' + macdH, style: { display: 'block', marginTop: 2 } }, macdNodes)),`

s = s.replace(oldSvg, newSvg);

// 4) 提示文案补一句
s = s.replace(
  "'▲ 买  ▼ 卖  ·  浅蓝底 = 入场条件命中  ·  ' + (hasVwap ? '黄线 = 均价线  ·  ' : '') + first + ' → ' + last +",
  "'▲ 买  ▼ 卖  ·  浅蓝底 = 入场条件命中  ·  ' + (hasVwap ? '黄线 = 均价线  ·  ' : '') + first + ' → ' + last +"
)

writeFileSync(p, s, 'utf8')
console.log('TradeChart click + indicators patched')
