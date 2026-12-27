import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// ---------------------------------------------------------------- 1) 多图识别
const oldRecognize = `      const recognize = async (file) => {
        if (!enabled) {
          setError('截图识别需要联网：请先打开上面的「联网智能识别」开关' + (configured ? '' : '（默认用当前 Harness 模型，识别失败可在下方指定接口）'))
          return
        }
        setBusy(true); setError('')
        try {
          const dataUrl = (await shrinkImage(file)) || (await fileToDataUrl(file))
          const res = await fetch(API + '/recognize', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image: dataUrl })
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '识别失败')
          const list = Array.isArray(json.rows) ? json.rows : []
          if (!list.length) { setNote('没有从图片里识别出成交记录，换一张更清晰的截图试试'); return }
          const raw = list.map((r) => {
            const when = r.time ? ((r.date || today()) + ' ' + r.time) : (r.date || '')
            return [when, r.side || '', r.price || '', r.qty || '', '', r.name || ''].join(',')
          }).join('\\n')
          setText(raw)
          parse(raw)
          setNote('图片识别出 ' + list.length + ' 行，已放进预览，请核对（识别可能有误差）')
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy(false)
        }
      }`

if (!s.includes(oldRecognize)) throw new Error('recognize fn not found')

const newRecognize = `      const recognizeRows = async (file) => {
        if (!enabled) {
          throw new Error('截图识别需要联网：请先打开上面的「联网智能识别」开关' + (configured ? '' : '（默认用当前 Harness 模型，识别失败可在下方指定接口）'))
        }
        const dataUrl = (await shrinkImage(file)) || (await fileToDataUrl(file))
        const res = await fetch(API + '/recognize', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image: dataUrl })
        })
        const json = await res.json()
        if (!json.ok) throw new Error(json.error || '识别失败')
        return Array.isArray(json.rows) ? json.rows : []
      }
      const rowsToRaw = (list) => list.map((r) => {
        const when = r.time ? ((r.date || today()) + ' ' + r.time) : (r.date || '')
        return [when, r.side || '', r.price || '', r.qty || '', '', r.name || ''].join(',')
      }).join('\\n')
      const recognizeMany = async (files) => {
        const images = files.filter(Boolean)
        if (!images.length) return
        if (!enabled) {
          setError('截图识别需要联网：请先打开上面的「联网智能识别」开关')
          return
        }
        setBusy(true); setError('')
        const chunks = []
        const errs = []
        let okCount = 0
        try {
          for (let idx = 0; idx < images.length; idx++) {
            if (images.length > 1) setNote('正在识别第 ' + (idx + 1) + ' / ' + images.length + ' 张…')
            try {
              const list = await recognizeRows(images[idx])
              if (!list.length) { errs.push('第 ' + (idx + 1) + ' 张没有识别出记录'); continue }
              chunks.push(rowsToRaw(list))
              okCount++
            } catch (err) {
              errs.push('第 ' + (idx + 1) + ' 张：' + String(err.message || err))
            }
          }
          const raw = chunks.join('\\n')
          if (!raw) {
            setNote('都没有识别出成交记录。' + errs.join('；'))
            return
          }
          setText(raw)
          parse(raw)
          setNote('共 ' + images.length + ' 张图片：成功 ' + okCount + ' 张，已放进预览，请核对'
            + (errs.length ? '（' + errs.join('；') + '）' : ''))
        } finally {
          setBusy(false)
        }
      }
      const recognize = async (file) => recognizeMany([file])`

s = s.replace(oldRecognize, newRecognize)

// 2) 文件选择/拖拽/粘贴支持多张
s = s.replace(
  "h('input', { type: 'file', accept: 'image/*,.csv,.txt,.xlsx', onChange: (e) => ingest((e.target.files || [])[0]) })",
  "h('input', { type: 'file', accept: 'image/*,.csv,.txt,.xlsx', multiple: true, onChange: (e) => ingestMany(Array.from(e.target.files || [])) })"
)
s = s.replace(
  "onDrop: (e) => { e.preventDefault(); setHot(false); ingest((e.dataTransfer.files || [])[0]) }",
  "onDrop: (e) => { e.preventDefault(); setHot(false); ingestMany(Array.from(e.dataTransfer.files || [])) }"
)
s = s.replace(
  `          const items = Array.from((e.clipboardData && e.clipboardData.items) || [])
          const img = items.find((i) => i.type && i.type.startsWith('image/'))
          if (!img) return
          e.preventDefault()
          ingest(img.getAsFile())`,
  `          const items = Array.from((e.clipboardData && e.clipboardData.items) || [])
          const imgs = items.filter((i) => i.type && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter(Boolean)
          if (!imgs.length) return
          e.preventDefault()
          ingestMany(imgs)`
)

// 3) ingestMany：多文件分发
const oldIngest = `      const ingest = async (file) => {
        if (!file) return
        setError('')
        if (String(file.type || '').startsWith('image/')) return recognize(file)`
if (!s.includes(oldIngest)) throw new Error('ingest fn not found')

const newIngest = `      const ingestMany = async (files) => {
        const arr = Array.from(files || []).filter(Boolean)
        if (!arr.length) return
        setError('')
        const images = arr.filter((f) => String(f.type || '').startsWith('image/') || /\\.(png|jpe?g|webp|bmp|gif)$/i.test(String(f.name || '')))
        if (images.length) return recognizeMany(images)
        return ingest(arr[0])
      }
      const ingest = async (file) => {
        if (!file) return
        setError('')
        if (String(file.type || '').startsWith('image/')) return recognize(file)`

s = s.replace(oldIngest, newIngest)

// 4) 新股票分配 / 批量分配
const oldSetRow = `      const setRow = (i, patch) => setRows((prev) => prev.map((r, idx) => (idx === i ? Object.assign({}, r, patch) : r)))
      const unmatched = rows.filter((r) => !r.invalid && !r.name).length`
if (!s.includes(oldSetRow)) throw new Error('setRow block not found')

const newSetRow = `      const setRow = (i, patch) => setRows((prev) => prev.map((r, idx) => (idx === i ? Object.assign({}, r, patch) : r)))
      const unmatched = rows.filter((r) => !r.invalid && !r.name).length
      const [batchOnlyUnmatched, setBatchOnlyUnmatched] = useState(true)
      const knownNames = new Set(stocks.map((s) => s.name))
      const assignRow = (i, value) => {
        let name = value
        if (value === '__new__') {
          const input = window.prompt('新股票名称（如 三花智控），导入时会自动创建并归入「未分组」', '')
          if (!input || !input.trim()) return
          name = input.trim()
        }
        setRow(i, { name, isNew: !knownNames.has(name), auto: false })
      }
      const batchAssign = (value) => {
        let name = value
        if (value === '__new__') {
          const input = window.prompt('新股票名称（将应用到待处理的行）', '')
          if (!input || !input.trim()) return
          name = input.trim()
        }
        setRows((prev) => prev.map((r) => (
          batchOnlyUnmatched && r.name ? r : Object.assign({}, r, { name, isNew: !knownNames.has(name), auto: false })
        )))
      }`

s = s.replace(oldSetRow, newSetRow)

// 5) 分红行预览：金额显示在「价格/金额」列，数量显示 —
s = s.replace(
  "h('thead', null, h('tr', null, ['日期', '方向', '价格', '数量', '费用', '匹配股票', ''].map((t, i) => h('th', { key: i }, t)))),",
  "h('thead', null, h('tr', null, ['日期', '方向', '价格/金额', '数量', '费用', '匹配股票', ''].map((t, i) => h('th', { key: i }, t)))),"
)

s = s.replace(
  `                h('td', null, h('input', {
                  type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, value: r.price,
                  onChange: (e) => setRow(i, { price: e.target.value })
                })),
                h('td', null, h('input', {
                  type: 'number', step: '1', className: 'pos-cell-input', style: { width: 80 }, value: r.qty,
                  onChange: (e) => setRow(i, { qty: e.target.value })
                })),`,
  `                h('td', null, (r.side === '分红' || r.side === '红利税')
                  ? h('input', {
                      type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 90 },
                      title: '分红 / 红利税金额（元）',
                      value: r.amount != null ? r.amount : '',
                      onChange: (e) => setRow(i, { amount: e.target.value })
                    })
                  : h('input', {
                      type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, value: r.price,
                      onChange: (e) => setRow(i, { price: e.target.value })
                    })),
                h('td', null, (r.side === '分红' || r.side === '红利税')
                  ? h('span', { className: 'pos-muted' }, '—')
                  : h('input', {
                      type: 'number', step: '1', className: 'pos-cell-input', style: { width: 80 }, value: r.qty,
                      onChange: (e) => setRow(i, { qty: e.target.value })
                    })),`
)

// 6) 单行快捷区：分红显示金额
s = s.replace(
  `              h('input', { type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, value: rows[0].price, onChange: (e) => setRow(0, { price: e.target.value }) }),
              h('span', null, '×'),
              h('input', { type: 'number', step: '1', className: 'pos-cell-input', style: { width: 80 }, value: rows[0].qty, onChange: (e) => setRow(0, { qty: e.target.value }) }),`,
  `              (rows[0].side === '分红' || rows[0].side === '红利税')
                ? h('input', { type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 90 }, title: '分红 / 红利税金额（元）', value: rows[0].amount != null ? rows[0].amount : '', onChange: (e) => setRow(0, { amount: e.target.value }) })
                : [
                    h('input', { key: 'p', type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, value: rows[0].price, onChange: (e) => setRow(0, { price: e.target.value }) }),
                    h('span', { key: 'x' }, '×'),
                    h('input', { key: 'q', type: 'number', step: '1', className: 'pos-cell-input', style: { width: 80 }, value: rows[0].qty, onChange: (e) => setRow(0, { qty: e.target.value }) })
                  ],`
)

// 7) 单行下拉：新建股票
s = s.replace(
  `              h('select', { className: 'pos-import-select', value: rows[0].name, onChange: (e) => setRow(0, { name: e.target.value }) },
                h('option', { value: '' }, '— 选股票 —'),
                rows[0].isNew ? h('option', { key: '__new', value: rows[0].name }, '新建：' + rows[0].name) : null,
                stocks.map((s) => h('option', { key: s.name, value: s.name }, s.name))
              ),`,
  `              h('select', { className: 'pos-import-select', value: rows[0].name, onChange: (e) => assignRow(0, e.target.value) },
                h('option', { value: '' }, '— 选股票 —'),
                rows[0].isNew ? h('option', { key: '__new', value: rows[0].name }, '新建：' + rows[0].name) : null,
                stocks.map((s) => h('option', { key: s.name, value: s.name }, s.name)),
                h('option', { value: '__new2__' }, '＋ 新建股票…')
              ),`
)

// 8) 多行表格：批量设置 + 每行新建选项
s = s.replace(
  `        rows.length > 1
          ? h('table', { className: 'pos-import-table' },`,
  `        rows.length > 1
          ? h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' } },
              h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '批量设股票'),
              h('select', { className: 'pos-import-select', value: '', onChange: (e) => { const v = e.target.value; if (v) batchAssign(v); e.target.value = '' } },
                h('option', { value: '' }, '— 选择股票 —'),
                stocks.map((s) => h('option', { key: s.name, value: s.name }, s.name)),
                h('option', { value: '__new__' }, '＋ 新建股票…')),
              h('label', { style: { fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 } },
                h('input', { type: 'checkbox', checked: batchOnlyUnmatched, onChange: (e) => setBatchOnlyUnmatched(e.target.checked) }),
                '只改未匹配的行'))
          : null,

        rows.length > 1
          ? h('table', { className: 'pos-import-table' },`
)

s = s.replace(
  `                  h('select', { className: 'pos-import-select', value: r.name, onChange: (e) => setRow(i, { name: e.target.value }) },
                    h('option', { value: '' }, '— 请选择 —'),
                    r.isNew ? h('option', { key: '__new', value: r.name }, '新建：' + r.name) : null,
                    stocks.map((s) => h('option', { key: s.name, value: s.name }, s.name))
                  )),`,
  `                  h('select', { className: 'pos-import-select', value: r.name, onChange: (e) => assignRow(i, e.target.value) },
                    h('option', { value: '' }, '— 请选择 —'),
                    r.isNew ? h('option', { key: '__new', value: r.name }, '新建：' + r.name) : null,
                    stocks.map((s) => h('option', { key: s.name, value: s.name }, s.name)),
                    h('option', { value: '__new2__' }, '＋ 新建股票…')
                  )),`
)

// 9) assignRow 处理 __new2__
s = s.replace(
  `      const assignRow = (i, value) => {
        let name = value
        if (value === '__new__') {`,
  `      const assignRow = (i, value) => {
        let name = value
        if (value === '__new__' || value === '__new2__') {`
)
s = s.replace(
  `      const batchAssign = (value) => {
        let name = value
        if (value === '__new__') {`,
  `      const batchAssign = (value) => {
        let name = value
        if (value === '__new__' || value === '__new2__') {`
)

writeFileSync(p, s, 'utf8')
console.log('multi-image + dividend preview + new-stock assignment patched')
