import { readFileSync, writeFileSync } from 'node:fs'

// ---------- 服务端：按组设置颜色 ----------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

const anchor = "  setRecordColor(state, payload) {"
if (!s.includes(anchor)) throw new Error('setRecordColor anchor missing')

const act = `  setGroupColor(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const groupLabel = str(payload?.groupLabel).trim()
    if (!groupLabel) throw bad('缺少分组')
    const color = String(payload?.color || '')
    const valid = /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : ''
    for (const record of stock.records) {
      if (record.groupLabel === groupLabel) record.color = valid
    }
    return state
  },

  setRecordColor(state, payload) {`

s = s.replace(anchor, act)
writeFileSync(sp, s, 'utf8')
console.log('server setGroupColor added')

// ---------- 客户端 ----------
const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')

// props
c = c.replace(
  "onSetRecordColor, onSetRecordTimes, ledgerLimit",
  "onSetRecordColor, onSetGroupColor, onSetRecordTimes, ledgerLimit"
)

// 应用颜色：组优先
const oldApply = `        if (onSetRecordColor) onSetRecordColor(stock.name, menu.index, color)
        setSelectedRows((prev) => prev.filter((x) => x !== menu.index))`
if (!c.includes(oldApply)) throw new Error('applyColor body not found')

const newApply = `        if (menu.groupLabel) {
          if (onSetGroupColor) onSetGroupColor(stock.name, menu.groupLabel, color)
          setSelectedRows([])
        } else {
          if (onSetRecordColor) onSetRecordColor(stock.name, menu.index, color)
          setSelectedRows((prev) => prev.filter((x) => x !== menu.index))
        }`

c = c.replace(oldApply, newApply)

// 组合标签：点击弹颜色菜单
const oldChip = `r.groupLabel ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 6, background: '#fff7e6', borderColor: '#f3d19e', color: '#b45309' } }, r.groupLabel) : null,`
if (!c.includes(oldChip)) throw new Error('group chip not found')

const newChip = `r.groupLabel ? h('span', {
                    className: 'pos-chip',
                    title: '点击给整组 ' + r.groupLabel + ' 设置颜色',
                    style: { height: 20, fontSize: 10, marginRight: 6, background: '#fff7e6', borderColor: '#f3d19e', color: '#b45309', cursor: 'pointer' },
                    onClick: (e) => {
                      e.stopPropagation()
                      setMenu({ x: e.clientX, y: e.clientY, index: -1, groupLabel: r.groupLabel })
                    }
                  }, r.groupLabel) : null,`

c = c.replace(oldChip, newChip)

// 菜单打开时高亮整组
c = c.replace(
  "                className: ((menu && menu.index === i) || selectedRows.includes(i) ? 'pos-row-active ' : '')",
  "                className: ((menu && (menu.index === i || (menu.groupLabel && r.groupLabel === menu.groupLabel))) || selectedRows.includes(i) ? 'pos-row-active ' : '')"
)

// Page 传入
c = c.replace(
  "        onSetRecordColor: (name, index, color) => act('setRecordColor', { name, index, color }),",
  "        onSetRecordColor: (name, index, color) => act('setRecordColor', { name, index, color }),\n        onSetGroupColor: (name, groupLabel, color) => act('setGroupColor', { name, groupLabel, color }),"
)

writeFileSync(cp, c, 'utf8')
console.log('client group color wiring done')
