import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 排序状态
s = s.replace(
  "      const [openGroup, setOpenGroup] = useState('')",
  "      const [openGroup, setOpenGroup] = useState('')\n      const [sortKey, setSortKey] = useState('endDate')\n      const [sortDir, setSortDir] = useState('desc')"
)

// 2) 排序列与排序后的列表
const oldList = `      const listGroups = selectedDate ? (byDate.get(selectedDate) ? byDate.get(selectedDate).groups : []) : groups`
if (!s.includes(oldList)) throw new Error('listGroups line not found')

const newList = `      const listGroups = selectedDate ? (byDate.get(selectedDate) ? byDate.get(selectedDate).groups : []) : groups
      const sortCols = [
        ['endDate', '结束日期'], ['label', 'T组'], ['buyQty', '买入数量'], ['sellQty', '卖出数量'],
        ['buy', '买入净额'], ['sell', '卖出净额'], ['profit', '收益'], ['status', '状态']
      ]
      const cmpGroup = (a, b) => {
        let va, vb
        if (sortKey === 'endDate') {
          va = String(a.endDate || '') + ' ' + String(a.endTime || '')
          vb = String(b.endDate || '') + ' ' + String(b.endTime || '')
        } else if (sortKey === 'label') {
          va = Number(String(a.label || '').replace(/\\D/g, '')) || 0
          vb = Number(String(b.label || '').replace(/\\D/g, '')) || 0
        } else if (sortKey === 'status') {
          va = a.complete ? 1 : 0
          vb = b.complete ? 1 : 0
        } else {
          va = a[sortKey] == null ? -Infinity : Number(a[sortKey])
          vb = b[sortKey] == null ? -Infinity : Number(b[sortKey])
        }
        if (va === vb) return 0
        return (va < vb ? -1 : 1) * (sortDir === 'asc' ? 1 : -1)
      }
      const sortedList = (view === 'table' ? groups.slice() : listGroups.slice()).sort(cmpGroup)`

s = s.replace(oldList, newList)

// 3) 表头可点击 + 箭头
const oldHead = `          h('thead', null, h('tr', null, ['结束日期', 'T组', '买入数量', '卖出数量', '买入净额', '卖出净额', '收益', '状态', '明细'].map((t, i) => h('th', { key: i }, t)))),`
if (!s.includes(oldHead)) throw new Error('thead line not found')

const newHead = `          h('thead', null, h('tr', null,
            sortCols.map(([key, title]) => h('th', {
              key,
              style: { cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' },
              title: '点击排序',
              onClick: () => {
                if (sortKey === key) setSortDir(sortDir === 'asc' ? 'desc' : 'asc')
                else { setSortKey(key); setSortDir(key === 'label' || key === 'endDate' ? 'asc' : 'desc') }
              }
            }, title + (sortKey === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '')))
              .concat([h('th', { key: 'detail' }, '明细')])
          )),`

s = s.replace(oldHead, newHead)

// 4) 表体用排序后的列表
const oldBody = `            (view === 'table' ? groups.slice().sort((a, b) => String(b.endDate).localeCompare(String(a.endDate))) : listGroups)
              .map((g) => [`
if (!s.includes(oldBody)) throw new Error('tbody source not found')
s = s.replace(oldBody, `            sortedList.map((g) => [`)

writeFileSync(p, s, 'utf8')
console.log('T-group table sorting patched')
