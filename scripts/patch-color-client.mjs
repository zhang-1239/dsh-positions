import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 计算记录带颜色
s = s.replace(
  "              amount, excluded: r.excluded === true, feeFromImport: true",
  "              amount, excluded: r.excluded === true, color: r.color || '', feeFromImport: true"
)
s = s.replace(
  "            excluded: r.excluded === true,\n            feeFromImport: r.feeOverride !== undefined",
  "            excluded: r.excluded === true,\n            color: r.color || '',\n            feeFromImport: r.feeOverride !== undefined"
)

// 2) 右键菜单状态
const oldState = "      const [editing, setEditing] = useState(-1)"
if (!s.includes(oldState)) throw new Error('ledger editing state not found')
s = s.replace(oldState, oldState + "\n      const [menu, setMenu] = useState(null)")

// 3) 行：右键 + 背景色
const oldRowOpen = "              return h('tr', { key: 'h' + i, onDoubleClick: () => { if (!isEdit) { setEditing(i); setDraft(Object.assign({}, r)) } } },"
if (!s.includes(oldRowOpen)) throw new Error('row open not found')

const newRowOpen = `              return h('tr', {
                key: 'h' + i,
                style: r.color ? { backgroundColor: r.color } : undefined,
                onDoubleClick: () => { if (!isEdit) { setEditing(i); setDraft(Object.assign({}, r)) } },
                onContextMenu: (e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setMenu({ x: e.clientX, y: e.clientY, index: i })
                }
              },`

s = s.replace(oldRowOpen, newRowOpen)

// 4) 菜单渲染：放在 Ledger 返回的根 div 末尾
const oldReturnEnd = `        h('p', { className: 'pos-note' }, '测算只用于比较，不写入历史；保存后留在本机。费用带 * 表示用的是导入文件里自带的费用，不是按费率算的。')
      )`

if (!s.includes(oldReturnEnd)) throw new Error('ledger return end not found')

const newReturnEnd = `        h('p', { className: 'pos-note' }, '测算只用于比较，不写入历史；保存后留在本机。费用带 * 表示用的是导入文件里自带的费用，不是按费率算的。'),

        menu ? h('div', {
          className: 'pos-ctx-mask',
          onClick: () => setMenu(null),
          onContextMenu: (e) => { e.preventDefault(); setMenu(null) }
        },
          h('div', {
            className: 'pos-ctx',
            style: { left: menu.x, top: menu.y },
            onClick: (e) => e.stopPropagation()
          },
            h('div', { className: 'pos-ctx-colors' },
              ['', '#fee2e2', '#ffedd5', '#fef9c3', '#dcfce7', '#dbeafe', '#ede9fe', '#f3f4f6'].map((c) => h('button', {
                key: c || 'none',
                className: 'pos-color' + (c === '' ? ' none' : ''),
                style: c ? { background: c } : undefined,
                title: c || '无颜色',
                onClick: () => {
                  onSetRecordColor && onSetRecordColor(stock.name, menu.index, c)
                  setMenu(null)
                }
              }))
            ),
            h('div', { className: 'pos-ctx-actions' },
              h('button', {
                className: 'pos-link',
                onClick: () => {
                  setEditing(menu.index)
                  setDraft(Object.assign({}, stock.records[menu.index]))
                  setMenu(null)
                }
              }, '编辑'),
              h('button', {
                className: 'pos-link danger',
                onClick: () => {
                  onDeleteRecord(stock.name, stock.records[menu.index])
                  setMenu(null)
                }
              }, '删除')
            )
          )
        ) : null
      )`

s = s.replace(oldReturnEnd, newReturnEnd)

// 5) 解构 props
s = s.replace(
  "onMoveRecord, onToggleExcluded, onUpdateRecord } = props",
  "onMoveRecord, onToggleExcluded, onUpdateRecord, onSetRecordColor } = props"
)

// 6) Page 传入
s = s.replace(
  "        onUpdateRecord: (name, index, patch) => act('updateRecord', { name, index, patch }),",
  "        onUpdateRecord: (name, index, patch) => act('updateRecord', { name, index, patch }),\n        onSetRecordColor: (name, index, color) => act('setRecordColor', { name, index, color }),"
)

// 7) CSS
s = s.replace(
  '.pos-toggle.on { background:#2457d6; color:#fff; border-color:#2457d6; }',
  '.pos-toggle.on { background:#2457d6; color:#fff; border-color:#2457d6; }\n.pos-ctx-mask { position:fixed; inset:0; z-index:80; }\n.pos-ctx { position:fixed; background:#fff; border:1px solid #dde3ee; border-radius:10px; box-shadow:0 12px 30px rgba(0,0,0,.18); padding:8px; min-width:220px; }\n.pos-ctx-colors { display:flex; gap:6px; padding:4px; }\n.pos-color { width:22px; height:22px; border-radius:5px; border:1px solid #d0d5dd; cursor:pointer; padding:0; }\n.pos-color.none { background:#fff; position:relative; }\n.pos-color.none::after { content:\'×\'; position:absolute; inset:0; display:flex; align-items:center; justify-content:center; color:#98a2b3; font-size:14px; }\n.pos-ctx-actions { display:flex; gap:12px; padding:6px 4px 2px; border-top:1px solid #eef1f6; margin-top:6px; }'
)

writeFileSync(p, s, 'utf8')
console.log('context menu colors patched')
