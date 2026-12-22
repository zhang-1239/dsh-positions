import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) calcRecords 输出带 time
s = s.replace(
  "              amount, excluded: r.excluded === true, color: r.color || '', groupId: r.groupId || '', groupLabel: r.groupLabel || '', feeFromImport: true",
  "              time: r.time || '', amount, excluded: r.excluded === true, color: r.color || '', groupId: r.groupId || '', groupLabel: r.groupLabel || '', feeFromImport: true"
)
s = s.replace(
  "            date: r.date, side: r.side, price: Number(r.price), qty: Number(r.qty),",
  "            date: r.date, time: r.time || '', side: r.side, price: Number(r.price), qty: Number(r.qty),"
)

// 2) 插入 TGroupModal
const anchor = '    function Ledger(props) {'
if (!s.includes(anchor)) throw new Error('Ledger anchor missing')

const modal = `    function tGroupStats(stock, category) {
      const computed = calcRecords(stock.records || [], category)
      const map = new Map()
      computed.forEach((r) => {
        if (!r.groupLabel) return
        let g = map.get(r.groupLabel)
        if (!g) {
          g = { label: r.groupLabel, buy: 0, sell: 0, buyCount: 0, sellCount: 0, endDate: '', endTime: '', records: [] }
          map.set(r.groupLabel, g)
        }
        g.records.push(r)
        if (r.side === '买入') { g.buy += r.net; g.buyCount += 1 }
        else if (r.side === '卖出') {
          g.sell += r.net
          g.sellCount += 1
          if (!g.endDate || r.date > g.endDate || (r.date === g.endDate && String(r.time || '') > g.endTime)) {
            g.endDate = r.date
            g.endTime = r.time || ''
          }
        }
      })
      const groups = Array.from(map.values()).map((g) => {
        const complete = g.buyCount > 0 && g.sellCount > 0
        return Object.assign({}, g, { complete, profit: complete ? g.sell - g.buy : null })
      })
      return { groups, computed }
    }

    function TGroupModal(props) {
      const { stock, category, onClose } = props
      const [selectedDate, setSelectedDate] = useState('')
      const [view, setView] = useState('chart')
      const [openGroup, setOpenGroup] = useState('')
      const stats = tGroupStats(stock, category)
      const groups = stats.groups
      const done = groups.filter((g) => g.complete && g.endDate)
      const total = done.reduce((a, g) => a + g.profit, 0)
      const wins = done.filter((g) => g.profit > 0).length
      const winrate = done.length ? Math.round((wins / done.length) * 100) : 0

      const byDate = new Map()
      done.forEach((g) => {
        let d = byDate.get(g.endDate)
        if (!d) { d = { date: g.endDate, profit: 0, count: 0, groups: [] }; byDate.set(g.endDate, d) }
        d.profit += g.profit
        d.count += 1
        d.groups.push(g)
      })
      const dates = Array.from(byDate.keys()).sort()

      const W = 860, H = 250, padL = 56, padR = 12, padT = 22, padB = 34
      const innerW = W - padL - padR
      const innerH = H - padT - padB
      let lo = 0, hi = 0
      dates.forEach((d) => { const v = byDate.get(d).profit; lo = Math.min(lo, v); hi = Math.max(hi, v) })
      const span = (hi - lo) || 1
      const yOf = (v) => padT + innerH * (hi - v) / span
      const step = dates.length ? innerW / dates.length : innerW
      const barW = Math.min(46, Math.max(6, step * 0.56))

      const chart = dates.length
        ? h('svg', { width: '100%', viewBox: '0 0 ' + W + ' ' + H, style: { maxWidth: '100%', height: 'auto', display: 'block' } },
            h('line', { x1: padL, x2: W - padR, y1: yOf(0), y2: yOf(0), stroke: '#cbd5e1', strokeWidth: 1 }),
            dates.map((d, i) => {
              const day = byDate.get(d)
              const up = day.profit >= 0
              const yTop = Math.min(yOf(day.profit), yOf(0))
              const hgt = Math.max(1, Math.abs(yOf(day.profit) - yOf(0)))
              const x = padL + i * step + (step - barW) / 2
              const active = selectedDate === d
              return h('g', { key: d, style: { cursor: 'pointer' }, onClick: () => setSelectedDate(selectedDate === d ? '' : d) },
                h('title', null, d + '：' + day.count + ' 笔，合计 ' + day.profit.toFixed(2)),
                h('rect', {
                  x, width: barW, y: yTop, height: hgt,
                  rx: 2,
                  fill: up ? '#b42318' : '#047857',
                  opacity: selectedDate && !active ? 0.35 : 0.9
                }),
                day.count > 1
                  ? h('circle', { cx: x + barW / 2, cy: (up ? yTop - 8 : yTop + hgt + 8), r: 3.4, fill: '#1d4ed8' })
                  : null,
                h('text', { x: x + barW / 2, y: H - 12, textAnchor: 'middle', fontSize: 10, fill: '#667085' },
                  dates.length <= 14 ? d.slice(5) : (i % Math.ceil(dates.length / 10) === 0 ? d.slice(5) : ''))
              )
            })
          )
        : h('div', { className: 'pos-empty', style: { padding: 24 } }, '还没有已平仓的 T 组')

      const listGroups = selectedDate ? (byDate.get(selectedDate) ? byDate.get(selectedDate).groups : []) : groups

      return h(Modal, { title: 'T组分析 · ' + stock.name, onClose, maxWidth: 980 },
        h('div', { style: { display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
          h('span', { className: 'pos-chip', style: { height: 24 } }, '共 ' + groups.length + ' 组'),
          h('span', { className: 'pos-chip', style: { height: 24 } }, '已平 ' + done.length + ' 组'),
          h('span', { className: 'pos-chip', style: { height: 24, color: total >= 0 ? '#b42318' : '#047857' } }, '累计 ' + (total >= 0 ? '+' : '') + total.toFixed(2)),
          h('span', { className: 'pos-chip', style: { height: 24 } }, '平均 ' + (done.length ? (total / done.length).toFixed(2) : '—')),
          h('span', { className: 'pos-chip', style: { height: 24 } }, '胜率 ' + winrate + '%'),
          h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => setView(view === 'chart' ? 'table' : 'chart') }, view === 'chart' ? '表格视图' : '图表视图')
        ),

        view === 'chart'
          ? h('div', null,
              chart,
              h('p', { className: 'pos-note', style: { margin: '4px 0 8px' } },
                '红=盈利、绿=亏损；蓝点是当天有多笔 T 合并；点柱子看当天明细。T 结束时间取组内卖出日。'),
              selectedDate
                ? h('div', { style: { marginBottom: 6 } },
                    h('span', { className: 'pos-muted', style: { fontSize: 12 } }, selectedDate + ' 当天 T 组明细 '),
                    h('button', { className: 'pos-mini', onClick: () => setSelectedDate('') }, '看全部日期'))
                : null
            )
          : h('p', { className: 'pos-note', style: { margin: '0 0 8px' } }, '全部 T 组平铺。'),

        h('table', { className: 'pos-list' },
          h('thead', null, h('tr', null, ['结束日期', 'T组', '买入净额', '卖出净额', '收益', '状态', '明细'].map((t, i) => h('th', { key: i }, t)))),
          h('tbody', null,
            (view === 'table' ? groups.slice().sort((a, b) => String(b.endDate).localeCompare(String(a.endDate))) : listGroups)
              .map((g) => [
                h('tr', { key: g.label },
                  h('td', null, g.endDate ? g.endDate + (g.endTime ? ' ' + String(g.endTime).slice(0, 5) : '') : '—'),
                  h('td', null, g.label),
                  h('td', null, g.buyCount ? g.buy.toFixed(2) : '—'),
                  h('td', null, g.sellCount ? g.sell.toFixed(2) : '—'),
                  h('td', { style: { color: g.profit === null ? undefined : g.profit >= 0 ? '#b42318' : '#047857' } }, g.profit === null ? '—' : g.profit.toFixed(2)),
                  h('td', null, g.complete ? '已平' : '未平'),
                  h('td', null, h('button', { className: 'pos-link', onClick: () => setOpenGroup(openGroup === g.label ? '' : g.label) }, openGroup === g.label ? '收起' : '查看'))
                ),
                openGroup === g.label
                  ? h('tr', { key: g.label + '-detail' },
                      h('td', { colSpan: 7, style: { background: '#f8fafc' } },
                        g.records.map((r, k) => h('div', { key: k, style: { fontSize: 12, padding: '2px 0' } },
                          r.date + (r.time ? ' ' + r.time : '') + '  ' + r.side + '  ' + (r.side === '买入' || r.side === '卖出' ? fmtPrice(r.price) + ' × ' + r.qty + '  净额 ' + r.net.toFixed(2) : '') + (r.excluded ? '  （未计入图表）' : '')))))
                  : null
              ])
          )
        )
      )
    }

` + anchor

s = s.replace(anchor, modal)

// 3) Ledger：状态 + 按钮 + 弹窗
s = s.replace(
  "      const [selectedRows, setSelectedRows] = useState([])",
  "      const [selectedRows, setSelectedRows] = useState([])\n      const [tgroupOpen, setTgroupOpen] = useState(false)"
)

s = s.replace(
  "          h('button', { className: 'pos-mini', onClick: () => onChart && onChart(stock.name) }, '生成图表'),",
  "          h('button', { className: 'pos-mini', onClick: () => setTgroupOpen(true) }, 'T组分析'),\n          h('button', { className: 'pos-mini', onClick: () => onChart && onChart(stock.name) }, '生成图表'),"
)

s = s.replace(
  "        menu ? h('div', {\n          className: 'pos-ctx-mask',",
  "        tgroupOpen ? h(TGroupModal, { stock, category, onClose: () => setTgroupOpen(false) }) : null,\n\n        menu ? h('div', {\n          className: 'pos-ctx-mask',"
)

writeFileSync(p, s, 'utf8')
console.log('T group analysis modal added')
