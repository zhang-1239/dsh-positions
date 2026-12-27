import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 图片识别追加到已有预览
const oldSet = `          setText(raw)
          parse(raw)
          setNote('共 ' + images.length + ' 张图片：成功 ' + okCount + ' 张，已放进预览，请核对'
            + (errs.length ? '（' + errs.join('；') + '）' : ''))`
if (!s.includes(oldSet)) throw new Error('recognizeMany set block not found')

const newSet = `          const baseText = String(text || '').trim()
          const combined = baseText ? baseText + '\\n' + raw : raw
          setText(combined)
          parse(combined)
          setNote('共 ' + images.length + ' 张图片：成功 ' + okCount + ' 张，已追加到预览（上方文本与下方行会一起重新解析）'
            + (errs.length ? '（' + errs.join('；') + '）' : ''))`

s = s.replace(oldSet, newSet)

// 2) 新建股票改为页面内输入（Electron 不支持 window.prompt）
const oldHandlers = `      const knownNames = new Set(stocks.map((s) => s.name))
      const assignRow = (i, value) => {
        let name = value
        if (value === '__new__' || value === '__new2__') {
          const input = window.prompt('新股票名称（如 三花智控），导入时会自动创建并归入「未分组」', '')
          if (!input || !input.trim()) return
          name = input.trim()
        }
        setRow(i, { name, isNew: !knownNames.has(name), auto: false })
      }
      const batchAssign = (value) => {
        let name = value
        if (value === '__new__' || value === '__new2__') {
          const input = window.prompt('新股票名称（将应用到待处理的行）', '')
          if (!input || !input.trim()) return
          name = input.trim()
        }
        setRows((prev) => prev.map((r) => (
          batchOnlyUnmatched && r.name ? r : Object.assign({}, r, { name, isNew: !knownNames.has(name), auto: false })
        )))
      }`

if (!s.includes(oldHandlers)) throw new Error('assign handlers not found')

const newHandlers = `      const knownNames = new Set(stocks.map((s) => s.name))
      const [newStock, setNewStock] = useState(null)
      const [newStockName, setNewStockName] = useState('')
      const applyBatchName = (name) => {
        setRows((prev) => prev.map((r) => (
          batchOnlyUnmatched && r.name ? r : Object.assign({}, r, { name, isNew: !knownNames.has(name), auto: false })
        )))
      }
      const assignRow = (i, value) => {
        if (value === '__new__' || value === '__new2__') {
          setNewStock({ mode: 'row', index: i })
          setNewStockName('')
          return
        }
        setRow(i, { name: value, isNew: !knownNames.has(value), auto: false })
      }
      const batchAssign = (value) => {
        if (value === '__new__' || value === '__new2__') {
          setNewStock({ mode: 'batch' })
          setNewStockName('')
          return
        }
        applyBatchName(value)
      }
      const confirmNewStock = () => {
        const name = newStockName.trim()
        if (!name) return
        if (newStock && newStock.mode === 'batch') applyBatchName(name)
        else if (newStock) setRow(newStock.index, { name, isNew: !knownNames.has(name), auto: false })
        setNewStock(null)
        setNewStockName('')
      }`

s = s.replace(oldHandlers, newHandlers)

// 3) 页面内输入条
const oldNote = `        error ? h('p', { className: 'pos-error' }, error) : null,
        note ? h('p', { className: 'pos-note' }, note) : null,`
if (!s.includes(oldNote)) throw new Error('note block not found')

const newNote = `        error ? h('p', { className: 'pos-error' }, error) : null,
        note ? h('p', { className: 'pos-note' }, note) : null,
        newStock ? h('div', { className: 'pos-quick', style: { display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' } },
          h('span', { style: { fontSize: 12 } }, newStock.mode === 'batch' ? '新股票名称（应用到待处理行）' : '新股票名称'),
          h('input', {
            className: 'pos-input', autoFocus: true, placeholder: '如 三花智控', value: newStockName,
            onChange: (e) => setNewStockName(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') confirmNewStock(); if (e.key === 'Escape') setNewStock(null) }
          }),
          h('button', { className: 'pos-btn primary', onClick: confirmNewStock }, '确定'),
          h('button', { className: 'pos-btn', onClick: () => setNewStock(null) }, '取消')
        ) : null,`

s = s.replace(oldNote, newNote)

writeFileSync(p, s, 'utf8')
console.log('multi-image append + inline new stock input patched')
