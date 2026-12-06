import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 最近颜色状态与记录函数
const anchor = "      const [menu, setMenu] = useState(null)"
if (!s.includes(anchor)) throw new Error('menu state not found')

const block = `      const [menu, setMenu] = useState(null)
      const RECENT_KEY = 'dsh-positions-recent-colors'
      const readRecent = () => {
        try {
          const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
          return Array.isArray(raw) ? raw.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 6) : []
        } catch { return [] }
      }
      const [recentColors, setRecentColors] = useState(readRecent)
      const applyColor = (color) => {
        if (!menu) return
        if (onSetRecordColor) onSetRecordColor(stock.name, menu.index, color)
        if (/^#[0-9a-f]{6}$/i.test(color)) {
          const lower = color.toLowerCase()
          const next = [lower].concat(recentColors.filter((c) => c.toLowerCase() !== lower)).slice(0, 6)
          setRecentColors(next)
          try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)) } catch { /* ignore */ }
        }
        setMenu(null)
      }`

s = s.replace(anchor, block, 1)

// 2) 预设颜色走 applyColor
s = s.replace(
  `                onClick: () => {
                  onSetRecordColor && onSetRecordColor(stock.name, menu.index, c)
                  setMenu(null)
                }`,
  `                onClick: () => applyColor(c)`
)

// 3) 自定义颜色走 applyColor
s = s.replace(
  `                  onChange: (e) => {
                    onSetRecordColor && onSetRecordColor(stock.name, menu.index, e.target.value)
                    setMenu(null)
                  }`,
  `                  onChange: (e) => applyColor(e.target.value)`
)

// 4) 最近颜色一排（在自定义色之前）
const oldCustom = `              h('label', { className: 'pos-color custom', title: '自定义颜色' },`
if (!s.includes(oldCustom)) throw new Error('custom swatch not found')

const newCustom = `              recentColors.length ? h('span', { className: 'pos-ctx-sep' }) : null,
              recentColors.map((c) => h('button', {
                key: 'r' + c,
                className: 'pos-color recent',
                style: { background: c },
                title: '最近使用：' + c,
                onClick: () => applyColor(c)
              })),
              h('label', { className: 'pos-color custom', title: '自定义颜色' },`

s = s.replace(oldCustom, newCustom)

// 5) CSS
s = s.replace(
  '.pos-color.custom { position:relative;',
  '.pos-ctx-sep { width:1px; align-self:stretch; background:#eef1f6; margin:4px 2px; }\n.pos-color.recent { border-style:dashed; }\n.pos-color.custom { position:relative;'
)

writeFileSync(p, s, 'utf8')
console.log('recent colors added')
