import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 「生成图表」挪到标题行（颜色按钮左边）
const oldHead = `        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '历史记录 + 测算'),
          h('button', {
            className: 'pos-mini', style: { marginLeft: 'auto' },
            onClick: () => onToggleColor && onToggleColor(!colorSides)
          }, colorSides ? '不显示颜色' : '显示颜色')),`

if (!s.includes(oldHead)) throw new Error('ledger header not found')

const newHead = `        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '历史记录 + 测算'),
          h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => onChart && onChart(stock.name) }, '生成图表'),
          h('button', {
            className: 'pos-mini',
            onClick: () => onToggleColor && onToggleColor(!colorSides)
          }, colorSides ? '不显示颜色' : '显示颜色')),`

s = s.replace(oldHead, newHead)

// 2) 删掉底部原来的「生成图表」
s = s.replace(
  "          onChart ? h('button', { className: 'pos-mini', style: { marginRight: 'auto' }, onClick: () => onChart(stock.name) }, '生成图表') : null,\n",
  ''
)

// 3) 工作日展开工具
const anchor = '    function ChartModal(props) {'
if (!s.includes(anchor)) throw new Error('ChartModal anchor')

const helper = `    function expandWorkdays(points) {
      if (!points.length) return []
      const map = new Map(points.map((p) => [p.date, p]))
      const start = new Date(points[0].date + 'T00:00:00Z')
      const end = new Date(points[points.length - 1].date + 'T00:00:00Z')
      const out = []
      let last = null
      for (let d = new Date(start.getTime()); d.getTime() <= end.getTime(); d.setUTCDate(d.getUTCDate() + 1)) {
        const day = d.getUTCDay()
        if (day === 0 || day === 6) continue
        const key = d.toISOString().slice(0, 10)
        if (map.has(key)) {
          last = map.get(key)
          out.push(last)
        } else if (last) {
          out.push(Object.assign({}, last, { date: key, filled: true }))
        }
      }
      return out
    }

` + anchor

s = s.replace(anchor, helper)

// 4) ChartModal：状态与展示数据
const oldRangeState = `      const source = stock.rawRecords || stock.records || []
      const all = calcRecords(source, stock.category)
      const points = all.filter((r) => !r.excluded)
      const [range, setRange] = useState(() => {
        const n = points.length
        const size = Math.min(n, 30)
        return [Math.max(0, n - size), Math.max(0, n - 1)]
      })`

if (!s.includes(oldRangeState)) throw new Error('chart range block not found')

const newRangeState = `      const [windowSize, setWindowSize] = useState(saved.windowSize || 30)
      const [workdays, setWorkdays] = useState(saved.workdays === true)
      const source = stock.rawRecords || stock.records || []
      const all = calcRecords(source, stock.category)
      const points = all.filter((r) => !r.excluded)
      const displayPoints = workdays ? expandWorkdays(points) : points
      const [range, setRange] = useState(() => {
        const n = points.length
        const size = Math.min(n, 30)
        return [Math.max(0, n - size), Math.max(0, n - 1)]
      })

      useEffect(() => {
        const n = displayPoints.length
        const size = Math.min(n, windowSize)
        setRange([Math.max(0, n - size), Math.max(0, n - 1)])
      }, [workdays, windowSize, displayPoints.length])`

s = s.replace(oldRangeState, newRangeState)

// 5) 顶部控件：一屏条数 + 全工作日展示
const oldControls = `          typeSelect(secondaryType, setSecondaryType)
        ),`

if (!s.includes(oldControls)) throw new Error('controls block not found')

const newControls = `          typeSelect(secondaryType, setSecondaryType),
          h('span', { className: 'pos-muted', style: { fontSize: 12, marginLeft: 8 } }, '一屏'),
          h('input', {
            type: 'number', min: 5, max: 200, className: 'pos-input num', style: { width: 64 },
            value: windowSize,
            onChange: (e) => setWindowSize(Math.max(5, Math.min(200, Number(e.target.value) || 30)))
          }),
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '条'),
          h('button', {
            className: 'pos-mini' + (workdays ? ' on' : ''),
            onClick: () => setWorkdays(!workdays),
            title: '按工作日展开，没有记录的工作日沿用前一天'
          }, '全工作日展示')
        ),`

s = s.replace(oldControls, newControls)

// 6) 传给图表和时间轴的数据
s = s.replace(
  "        h(ChartSvg, { points, primary, primaryType, secondary, secondaryType, imported, range: [start, finish] }),\n        h(TimelineRange, { points, primary, range: [start, finish], onChange: setRange }),",
  "        h(ChartSvg, { points: displayPoints, primary, primaryType, secondary, secondaryType, imported, range: [start, finish] }),\n        h(TimelineRange, { points: displayPoints, primary, range: [start, finish], onChange: setRange }),"
)

// 7) 保存配置带上 windowSize/workdays
s = s.replace(
  "await onPatch('setChart', { name: stock.name, chart: { primary, primaryType, secondary, secondaryType } })",
  "await onPatch('setChart', { name: stock.name, chart: { primary, primaryType, secondary, secondaryType, windowSize, workdays } })"
)

// 8) pos-mini.on 样式
s = s.replace(
  '.pos-mini:hover { border-color:#2457d6; color:#2457d6; }',
  '.pos-mini:hover { border-color:#2457d6; color:#2457d6; }\n.pos-mini.on { background:#2457d6; color:#fff; border-color:#2457d6; }'
)

writeFileSync(p, s, 'utf8')
console.log('chart options + button move patched')
