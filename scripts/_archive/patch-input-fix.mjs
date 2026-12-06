import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 明细条数：文本态 + 提交时才 clamp
const oldLimitState = `      const [limit, setLimit] = useState(() => Math.max(10, Math.min(500, Number(ledgerLimit) || 50)))`
if (!s.includes(oldLimitState)) throw new Error('limit state not found')

s = s.replace(oldLimitState, `      const [limit, setLimit] = useState(() => Math.max(10, Math.min(500, Number(ledgerLimit) || 50)))
      const [limitText, setLimitText] = useState(String(Math.max(10, Math.min(500, Number(ledgerLimit) || 50))))
      const commitLimit = (raw) => {
        const v = Math.max(10, Math.min(500, Math.round(Number(raw) || 50)))
        setLimit(v)
        setLimitText(String(v))
        if (onSetLedgerLimit) onSetLedgerLimit(v)
      }`)

// 2) 输入框改为文本 + onBlur/Enter 提交
const oldInput = `          h('input', {
            type: 'number', min: 10, max: 500, className: 'pos-input num', style: { width: 60 }, value: limit,
            onChange: (e) => setLimit(Math.max(10, Math.min(500, Number(e.target.value) || 50))),
            onBlur: () => onSetLedgerLimit && onSetLedgerLimit(limit)
          }),`

if (!s.includes(oldInput)) throw new Error('limit input not found')

const newInput = `          h('input', {
            type: 'number', className: 'pos-input num', style: { width: 60 }, value: limitText,
            onChange: (e) => setLimitText(e.target.value),
            onBlur: () => commitLimit(limitText),
            onKeyDown: (e) => { if (e.key === 'Enter') commitLimit(limitText) }
          }),`

s = s.replace(oldInput, newInput)

// 3) 加载更早 / 全部：同步文本并提交
s = s.replace(
  "hiddenCount > 0 ? h('button', { className: 'pos-mini', onClick: () => setLimit(limit + 50) }, '加载更早') : null,",
  "hiddenCount > 0 ? h('button', { className: 'pos-mini', onClick: () => commitLimit(limit + 50) }, '加载更早') : null,"
)
s = s.replace(
  "hiddenCount > 0 ? h('button', { className: 'pos-mini', onClick: () => setLimit(filtered.length) }, '全部') : null,",
  "hiddenCount > 0 ? h('button', { className: 'pos-mini', onClick: () => commitLimit(Math.max(limit, filtered.length)) }, '全部') : null,"
)

// 4) 图表「一屏」输入同样处理
const oldWinState = "      const [windowSize, setWindowSize] = useState(saved.windowSize || 30)"
if (!s.includes(oldWinState)) throw new Error('windowSize state not found')
s = s.replace(oldWinState, `      const [windowSize, setWindowSize] = useState(saved.windowSize || 30)
      const [windowText, setWindowText] = useState(String(saved.windowSize || 30))
      const commitWindow = (raw) => {
        const v = Math.max(5, Math.min(200, Math.round(Number(raw) || 30)))
        setWindowSize(v)
        setWindowText(String(v))
      }`)

const oldWinInput = `          h('input', {
            type: 'number', min: 5, max: 200, className: 'pos-input num', style: { width: 64 },
            value: windowSize,
            onChange: (e) => setWindowSize(Math.max(5, Math.min(200, Number(e.target.value) || 30)))
          }),`

if (!s.includes(oldWinInput)) throw new Error('windowSize input not found')

s = s.replace(oldWinInput, `          h('input', {
            type: 'number', className: 'pos-input num', style: { width: 64 },
            value: windowText,
            onChange: (e) => setWindowText(e.target.value),
            onBlur: () => commitWindow(windowText),
            onKeyDown: (e) => { if (e.key === 'Enter') commitWindow(windowText) }
          }),`)

writeFileSync(p, s, 'utf8')
console.log('numeric inputs fixed')
