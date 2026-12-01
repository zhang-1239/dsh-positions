import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 刷新 → 重新读取
s = s.replace(
  "h('button', { className: 'pos-btn', onClick: load, disabled: busy }, '刷新')",
  "h('button', { className: 'pos-btn', onClick: load, disabled: busy }, '重新读取')"
)

// 2) EntryPanel：页签状态 + 今日清单
const anchor = `      const requestClose = () => {`
if (!s.includes(anchor)) throw new Error('requestClose not found')

const block = `      const [tab, setTab] = useState('input')
      const todayStr = today()
      const todayRows = []
      ;(state.stocks || []).forEach((stock) => {
        ;(stock.records || []).forEach((r) => { if (r.date === todayStr) todayRows.push({ stock: stock.name, r }) })
      })
      const todayCount = todayRows.length
      const todayView = h('div', null,
        h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 8 } },
          '今天（' + todayStr + '）共 ' + todayCount + ' 条记录，只读。'),
        todayCount === 0
          ? h('div', { className: 'pos-empty', style: { padding: 24 } }, '今天还没有记录')
          : h('table', { className: 'pos-list' },
              h('thead', null, h('tr', null, ['股票', '方向', '价格/金额', '数量', '费用', '类型'].map((t, i) => h('th', { key: i }, t)))),
              h('tbody', null, todayRows.map(({ stock, r }, i) => h('tr', { key: i },
                h('td', null, stock),
                h('td', null, r.side),
                h('td', null, (r.side === '分红' || r.side === '红利税') ? Number(r.amount || 0).toFixed(2) : fmtPrice(r.price)),
                h('td', null, (r.side === '分红' || r.side === '红利税') ? '—' : r.qty),
                h('td', null, r.feeOverride != null ? Number(r.feeOverride).toFixed(2) : '—'),
                h('td', null, '实际成交')
              )))
            )
      )
` + anchor

s = s.replace(anchor, block, 1)

// 3) Modal 内：页签 + 包裹原内容
const modalOpen = "      return h(Modal, { title: '录入成交', onClose: requestClose, maxWidth: 900 },"
if (!s.includes(modalOpen)) throw new Error('modal open not found')

const modalNew = `      return h(Modal, { title: '录入成交', onClose: requestClose, maxWidth: 900 },
        h('div', { style: { display: 'flex', gap: 6, marginBottom: 8 } },
          h('button', { className: 'pos-mini' + (tab === 'input' ? ' on' : ''), onClick: () => setTab('input') }, '录入'),
          h('button', { className: 'pos-mini' + (tab === 'today' ? ' on' : ''), onClick: () => setTab('today') }, '今日记录 ' + todayCount)),
        tab === 'today' ? todayView : null,
        h('div', { style: { display: tab === 'input' ? 'block' : 'none' } },`

s = s.replace(modalOpen, modalNew)

// 4) 包裹收尾：在 footer 的 ")" 之后补一个 ")"
const footer = `          h('button', { className: 'pos-btn primary', disabled: !rows.length || unmatched > 0 || busy, onClick: () => onImport(rows) }, '确认导入')
        )
      )`
if (!s.includes(footer)) throw new Error('footer not found')

s = s.replace(footer, `          h('button', { className: 'pos-btn primary', disabled: !rows.length || unmatched > 0 || busy, onClick: () => onImport(rows) }, '确认导入')
        )
        )
      )`)

writeFileSync(p, s, 'utf8')
console.log('today tab + rename refresh patched')
