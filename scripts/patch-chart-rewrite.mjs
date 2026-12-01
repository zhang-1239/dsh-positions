import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const start = s.indexOf('    const METRICS = [')
const end = s.indexOf('    /* -------------------------------------------------------- 统一录入 */')
if (start < 0 || end < 0) throw new Error('chart block not found')

const block = `    const METRICS = [
      { key: 'cost', label: '累计成本', color: '#2457d6' },
      { key: 'cumInvest', label: '累计投入', color: '#047857' },
      { key: 'cumQty', label: '累计数量', color: '#b45309' },
      { key: 'net', label: '当次投入', color: '#6d28d9' }
    ]
    const METRIC_LABEL = (key) => {
      const found = METRICS.find((m) => m.key === key)
      return found ? found.label : (key === 'imported' ? '导入数据' : key)
    }
    const METRIC_COLOR = (key) => {
      const found = METRICS.find((m) => m.key === key)
      return found ? found.color : '#b45309'
    }
    const CHART_TYPES = [
      { key: 'line', label: '折线图' },
      { key: 'bar', label: '柱状图' },
      { key: 'area', label: '面积图' }
    ]

    function ChartSvg(props) {
      const { points, primary, primaryType, secondary, secondaryType, imported, range } = props
      const [hover, setHover] = useState(-1)
      const W = 880
      const H = 340
      const P = { l: 64, r: 64, t: 18, b: 46 }
      const slice = points.slice(range[0], range[1] + 1)
      const importedMap = new Map((imported || []).map((p) => [String(p.date), Number(p.value)]))

      if (slice.length < 2) {
        return h('div', { className: 'pos-empty', style: { padding: 32 } }, '数据不足以画图（至少需要 2 个数据点）')
      }

      const plotW = W - P.l - P.r
      const plotH = H - P.t - P.b
      const primaryVals = slice.map((r) => Number(r[primary]))
      const minP = Math.min.apply(null, primaryVals)
      const maxP = Math.max.apply(null, primaryVals)
      const spanP = maxP - minP || 1

      const hasSecondary = secondary && secondary !== 'none'
      const secVals = hasSecondary
        ? slice.map((r) => (secondary === 'imported' ? importedMap.get(String(r.date)) : Number(r[secondary])))
        : []
      const secNums = secVals.filter((v) => Number.isFinite(v))
      const minS = secNums.length ? Math.min.apply(null, secNums) : 0
      const maxS = secNums.length ? Math.max.apply(null, secNums) : 1
      const spanS = maxS - minS || 1

      const x = (i) => P.l + (plotW * i) / (slice.length - 1)
      const yP = (v) => H - P.b - (plotH * (Number(v) - minP)) / spanP
      const yS = (v) => H - P.b - (plotH * (Number(v) - minS)) / spanS

      const grid = [0, 0.25, 0.5, 0.75, 1].map((ratio) => h('line', {
        key: 'g' + ratio, x1: P.l, y1: P.t + plotH * ratio, x2: W - P.r, y2: P.t + plotH * ratio, stroke: '#eef1f6'
      }))

      const labelIdx = [0, Math.floor((slice.length - 1) / 2), slice.length - 1]
      const xLabels = labelIdx.map((i) => h('text', {
        key: 'x' + i, x: x(i), y: H - P.b + 18, textAnchor: 'middle', fontSize: 11, fill: '#667085'
      }, slice[i].date))

      const draw = (vals, type, color, yFn, key) => {
        const pts = vals.map((v, i) => (Number.isFinite(v) ? [x(i), yFn(v)] : null)).filter(Boolean)
        if (!pts.length) return null
        if (type === 'bar') {
          const barW = Math.max(2, (plotW / slice.length) * 0.5)
          return h('g', { key }, vals.map((v, i) => (Number.isFinite(v) ? h('rect', {
            key: i, x: x(i) - barW / 2, y: yFn(v), width: barW, height: Math.max(1, H - P.b - yFn(v)), fill: color, opacity: 0.8
          }) : null)))
        }
        const line = pts.map((pt, i) => (i === 0 ? 'M' : 'L') + pt[0].toFixed(1) + ' ' + pt[1].toFixed(1)).join(' ')
        const area = type === 'area'
          ? h('path', { key: key + 'a', d: line + ' L ' + pts[pts.length - 1][0].toFixed(1) + ' ' + (H - P.b) + ' L ' + pts[0][0].toFixed(1) + ' ' + (H - P.b) + ' Z', fill: color, opacity: 0.12 })
          : null
        return h('g', { key }, area, h('path', { d: line, fill: 'none', stroke: color, strokeWidth: 2 }))
      }

      const onMove = (e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        const px = ((e.clientX - rect.left) / rect.width) * W
        const raw = ((px - P.l) / plotW) * (slice.length - 1)
        const idx = Math.max(0, Math.min(slice.length - 1, Math.round(raw)))
        setHover(idx)
      }

      const hoverRow = hover >= 0 ? slice[hover] : null
      const tipW = 200
      const tipX = hoverRow ? Math.max(P.l, Math.min(W - P.r - tipW, x(hover) - tipW / 2)) : 0
      const tipLines = hoverRow
        ? [
            hoverRow.date,
            METRIC_LABEL(primary) + '：' + Number(hoverRow[primary]).toFixed(2),
            hasSecondary && Number.isFinite(secVals[hover])
              ? (secondary === 'imported' ? '对比数据' : METRIC_LABEL(secondary)) + '：' + Number(secVals[hover]).toFixed(2)
              : ''
          ].filter(Boolean)
        : []

      return h('svg', {
        viewBox: '0 0 ' + W + ' ' + H, width: '100%', style: { maxWidth: W, display: 'block' },
        onMouseMove: onMove, onMouseLeave: () => setHover(-1)
      },
        grid,
        h('line', { x1: P.l, y1: P.t, x2: P.l, y2: H - P.b, stroke: '#dde3ee' }),
        h('line', { x1: W - P.r, y1: P.t, x2: W - P.r, y2: H - P.b, stroke: '#dde3ee' }),
        h('line', { x1: P.l, y1: H - P.b, x2: W - P.r, y2: H - P.b, stroke: '#dde3ee' }),
        h('text', { x: 6, y: P.t + 10, fontSize: 11, fill: METRIC_COLOR(primary) }, METRIC_LABEL(primary)),
        hasSecondary ? h('text', { x: W - 6, y: P.t + 10, textAnchor: 'end', fontSize: 11, fill: METRIC_COLOR(secondary) }, METRIC_LABEL(secondary)) : null,
        h('text', { x: P.l - 8, y: P.t + 10, textAnchor: 'end', fontSize: 10, fill: '#98a2b3' }, maxP.toFixed(2)),
        h('text', { x: P.l - 8, y: H - P.b, textAnchor: 'end', fontSize: 10, fill: '#98a2b3' }, minP.toFixed(2)),
        hasSecondary ? h('text', { x: W - P.r + 8, y: P.t + 10, fontSize: 10, fill: '#98a2b3' }, maxS.toFixed(2)) : null,
        hasSecondary ? h('text', { x: W - P.r + 8, y: H - P.b, fontSize: 10, fill: '#98a2b3' }, minS.toFixed(2)) : null,
        xLabels,
        draw(primaryVals, primaryType, METRIC_COLOR(primary), yP, 'primary'),
        hasSecondary ? draw(secVals, secondaryType, METRIC_COLOR(secondary), yS, 'secondary') : null,
        hoverRow ? h('line', { x1: x(hover), y1: P.t, x2: x(hover), y2: H - P.b, stroke: '#c7d2e5', strokeDasharray: '4 3' }) : null,
        hoverRow ? h('g', null,
          h('rect', { x: tipX, y: 6, width: tipW, height: 16 * tipLines.length + 12, rx: 6, fill: '#1f2937', opacity: 0.92 }),
          tipLines.map((line, i) => h('text', {
            key: i, x: tipX + 10, y: 6 + 18 + i * 16, fontSize: 12, fill: '#fff'
          }, line))
        ) : null
      )
    }

    function ChartModal(props) {
      const { stock, state, onClose, onPatch } = props
      const saved = (state.charts && state.charts[stock.name]) || {}
      const [primary, setPrimary] = useState(saved.primary || 'cost')
      const [primaryType, setPrimaryType] = useState(saved.primaryType || 'line')
      const [secondary, setSecondary] = useState(saved.secondary || 'none')
      const [secondaryType, setSecondaryType] = useState(saved.secondaryType || 'bar')
      const [imported, setImported] = useState([])
      const [importText, setImportText] = useState('')
      const [note, setNote] = useState('')

      const source = stock.rawRecords || stock.records || []
      const all = calcRecords(source, stock.category)
      const points = all.filter((r) => !r.excluded)
      const [range, setRange] = useState([0, Math.max(0, points.length - 1)])

      const parseImported = () => {
        const list = String(importText || '').split(/\\r?\\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
          const cells = line.split(/[,\\s]+/).filter(Boolean)
          return { date: cells[0], value: Number(cells[1]) }
        }).filter((p) => /^\\d{4}-\\d{2}-\\d{2}/.test(p.date) && Number.isFinite(p.value))
        setImported(list)
        setNote(list.length ? '对比数据 ' + list.length + ' 个点，按日期取重合部分' : '没有解析到对比数据，格式：日期,数值')
      }

      const start = Math.min(range[0], range[1])
      const finish = Math.max(range[0], range[1])
      const typeSelect = (value, onChange) => h('select', { className: 'pos-select', value, onChange: (e) => onChange(e.target.value) },
        CHART_TYPES.map((t) => h('option', { key: t.key, value: t.key }, t.label)))

      return h(Modal, { title: stock.name + ' · 图表', onClose, maxWidth: 940 },
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '主指标'),
          h('select', { className: 'pos-select', value: primary, onChange: (e) => setPrimary(e.target.value) },
            METRICS.map((m) => h('option', { key: m.key, value: m.key }, m.label))),
          typeSelect(primaryType, setPrimaryType),
          h('span', { className: 'pos-muted', style: { fontSize: 12, marginLeft: 8 } }, '副指标'),
          h('select', { className: 'pos-select', value: secondary, onChange: (e) => setSecondary(e.target.value) },
            h('option', { value: 'none' }, '不显示'),
            METRICS.filter((m) => m.key !== primary).map((m) => h('option', { key: m.key, value: m.key }, m.label)),
            h('option', { value: 'imported' }, '导入数据')),
          typeSelect(secondaryType, setSecondaryType)
        ),

        secondary === 'imported'
          ? h('div', { style: { marginBottom: 8 } },
              h('textarea', {
                className: 'pos-input', style: { width: '100%', height: 64, padding: 8 },
                placeholder: '每行：日期,数值\\n2027-01-05,3200.5',
                value: importText, onChange: (e) => setImportText(e.target.value)
              }),
              h('div', { style: { display: 'flex', gap: 8, marginTop: 4 } },
                h('button', { className: 'pos-mini', onClick: parseImported }, '解析对比数据'),
                h('span', { className: 'pos-muted', style: { fontSize: 12 } }, note))
            )
          : null,

        h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', margin: '6px 0' } },
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '显示范围'),
          h('input', { type: 'range', min: 0, max: Math.max(0, points.length - 1), value: start, style: { flex: 1 },
            onChange: (e) => setRange([Number(e.target.value), finish]) }),
          h('input', { type: 'range', min: 0, max: Math.max(0, points.length - 1), value: finish, style: { flex: 1 },
            onChange: (e) => setRange([start, Number(e.target.value)]) }),
          h('span', { className: 'pos-muted', style: { fontSize: 12, whiteSpace: 'nowrap' } },
            (start + 1) + '–' + (finish + 1) + ' / ' + points.length)
        ),

        h(ChartSvg, { points, primary, primaryType, secondary, secondaryType, imported, range: [start, finish] }),

        h('p', { className: 'pos-note' }, '勾选「未计入图表」的记录只从图上隐藏，累计值仍按全部记录计算。'),

        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
          h('button', { className: 'pos-btn', onClick: onClose }, '关闭'),
          h('button', { className: 'pos-btn primary', onClick: async () => {
            await onPatch('setChart', { name: stock.name, chart: { primary, primaryType, secondary, secondaryType } })
            setNote('图表配置已保存')
          } }, '保存配置')
        )
      )
    }

`

s = s.slice(0, start) + block + s.slice(end)
writeFileSync(p, s, 'utf8')
console.log('chart rewritten')
