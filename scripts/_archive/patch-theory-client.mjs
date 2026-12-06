import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const anchor = '    function apply(ctx) {'
if (!s.includes(anchor)) throw new Error('apply anchor missing')

const component = `    /* ------------------------------------------------------------ 理论库 */

    const THEORY_LABELS = { term: '名词解释', idea: '想法', strategy: '策略' }
    const RULE_OPS = ['>', '>=', '<', '<=', '==', '!=']

    function evalStrategy(strategy, values) {
      if (!strategy || !Array.isArray(strategy.rules)) return strategy && strategy.otherwise ? strategy.otherwise : ''
      const vals = values || {}
      const eq = (a, b) => {
        const na = Number(a)
        const nb = Number(b)
        if (Number.isFinite(na) && Number.isFinite(nb)) return na === nb
        return String(a) === String(b)
      }
      const cmp = (left, op, right) => {
        if (left === undefined || left === null || left === '') return false
        const a = Number(left)
        const b = Number(right)
        const numeric = Number.isFinite(a) && Number.isFinite(b)
        if (op === '==') return eq(left, right)
        if (op === '!=') return !eq(left, right)
        if (!numeric) return false
        if (op === '>') return a > b
        if (op === '>=') return a >= b
        if (op === '<') return a < b
        if (op === '<=') return a <= b
        return false
      }
      for (const rule of strategy.rules) {
        const when = Array.isArray(rule.when) ? rule.when : []
        if (when.length && when.every((c) => cmp(vals[c.key], c.op, c.value))) return rule.output
      }
      return strategy.otherwise || ''
    }

    function TheoryIcon(props) {
      const size = props?.size || 16
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M2.5 3.2c2-.6 4-.6 5.5.4v9c-1.5-1-3.5-1-5.5-.4v-9Z', stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'M13.5 3.2c-2-.6-4-.6-5.5.4v9c1.5-1 3.5-1 5.5-.4v-9Z', stroke: 'currentColor', strokeWidth: 1.2 })
      )
    }

    function TheoryPage() {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [typeFilter, setTypeFilter] = useState('all')
      const [query, setQuery] = useState('')
      const [selectedId, setSelectedId] = useState('')
      const [draft, setDraft] = useState(null)
      const [stockNames, setStockNames] = useState([])
      const [pickStock, setPickStock] = useState('')
      const [note, setNote] = useState('')

      const load = () => {
        fetch('/theory/state', { cache: 'no-store' })
          .then((r) => r.json())
          .then((json) => {
            if (!json.ok) throw new Error(json.error || '读取失败')
            setData(json.theory)
            setError('')
          })
          .catch((e) => setError(String(e.message || e)))
      }

      useEffect(() => { load() }, [])
      useEffect(() => {
        fetch('/positions/state', { cache: 'no-store' })
          .then((r) => r.json())
          .then((j) => { if (j.ok) setStockNames((j.state.stocks || []).map((s) => s.name)) })
          .catch(() => {})
      }, [])

      const act = async (type, payload) => {
        try {
          const res = await fetch('/theory/action', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '操作失败')
          setData(json.theory)
        } catch (e) { setError(String(e.message || e)) }
      }

      const items = data ? data.items : []
      const shown = items.filter((t) =>
        (typeFilter === 'all' || t.type === typeFilter) &&
        (!query || (t.title + t.body + t.tags.join(' ')).toLowerCase().includes(query.toLowerCase()))
      )

      const newItem = (type) => {
        setDraft({ id: '', type, title: '', body: '', tags: [], inputs: [], rules: [], otherwise: '' })
        setSelectedId('')
        setNote('')
      }

      const openItem = (t) => {
        setDraft(JSON.parse(JSON.stringify(t)))
        setSelectedId(t.id)
        setNote('')
      }

      const save = async () => {
        if (!draft) return
        const item = Object.assign({}, draft, { tags: (draft.tagsText !== undefined ? draft.tagsText : (draft.tags || []).join(',')).split(/[,，\\s]+/).filter(Boolean) })
        delete item.tagsText
        await act('saveTheory', { item })
        if (item.id) setSelectedId(item.id)
        setNote('已保存')
      }

      const remove = async () => {
        if (!draft || !draft.id) return
        if (!window.confirm('删除「' + draft.title + '」？')) return
        await act('deleteTheory', { id: draft.id })
        setDraft(null)
        setSelectedId('')
      }

      const setDraftField = (key, value) => setDraft(Object.assign({}, draft, { [key]: value }))

      const setInput = (i, patch) => setDraft(Object.assign({}, draft, { inputs: draft.inputs.map((it, idx) => idx === i ? Object.assign({}, it, patch) : it) }))
      const addInput = () => setDraft(Object.assign({}, draft, { inputs: (draft.inputs || []).concat([{ key: '', label: '', kind: 'number', unit: '' }]) }))
      const removeInput = (i) => setDraft(Object.assign({}, draft, { inputs: draft.inputs.filter((_, idx) => idx !== i) }))

      const setRule = (i, patch) => setDraft(Object.assign({}, draft, { rules: draft.rules.map((r, idx) => idx === i ? Object.assign({}, r, patch) : r) }))
      const addRule = () => setDraft(Object.assign({}, draft, { rules: (draft.rules || []).concat([{ when: [{ key: '', op: '>', value: '' }], output: '' }]) }))
      const removeRule = (i) => setDraft(Object.assign({}, draft, { rules: draft.rules.filter((_, idx) => idx !== i) }))
      const addCond = (i) => setRule(i, { when: setRule.when || [] })
      const setCond = (ri, ci, patch) => {
        const rules = draft.rules.map((r, idx) => idx === ri ? Object.assign({}, r, { when: r.when.map((c, j) => j === ci ? Object.assign({}, c, patch) : c) }) : r)
        setDraft(Object.assign({}, draft, { rules }))
      }
      const addCondition = (ri) => {
        const rules = draft.rules.map((r, idx) => idx === ri ? Object.assign({}, r, { when: (r.when || []).concat([{ key: '', op: '>', value: '' }]) }) : r)
        setDraft(Object.assign({}, draft, { rules }))
      }
      const removeCondition = (ri, ci) => {
        const rules = draft.rules.map((r, idx) => idx === ri ? Object.assign({}, r, { when: r.when.filter((_, j) => j !== ci) }) : r)
        setDraft(Object.assign({}, draft, { rules }))
      }

      const values = data && draft && draft.id ? (data.values[draft.id] || {}) : {}
      const stockValues = pickStock ? (values[pickStock] || {}) : {}
      const preview = draft && draft.type === 'strategy' && pickStock ? evalStrategy(draft, stockValues) : ''

      const setValue = async (key, value) => {
        if (!draft || !draft.id || !pickStock) return
        await act('setValue', { strategyId: draft.id, stock: pickStock, key, value })
      }

      return h('div', { className: 'pos-root' },
        h('style', null, CSS),
        h('div', { className: 'pos-wrap' },
          h('div', { className: 'pos-head' },
            h('div', null,
              h('h1', { className: 'pos-title' }, '理论库'),
              h('p', { className: 'pos-sub' }, '名词解释、想法、策略。策略可定义输入与规则，算出结果。')
            ),
            h('div', { className: 'pos-head-actions' },
              h('button', { className: 'pos-btn', onClick: () => newItem('term') }, '+ 名词'),
              h('button', { className: 'pos-btn', onClick: () => newItem('idea') }, '+ 想法'),
              h('button', { className: 'pos-btn primary', onClick: () => newItem('strategy') }, '+ 策略')
            )
          ),

          error ? h('div', { className: 'pos-error' }, error) : null,

          h('div', { className: 'pos-theory-layout' },
            h('div', { className: 'pos-theory-list' },
              h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 8 }, placeholder: '搜索标题 / 正文 / 标签', value: query, onChange: (e) => setQuery(e.target.value) }),
              h('div', { className: 'pos-chips', style: { marginBottom: 8 } },
                ['all', 'term', 'idea', 'strategy'].map((t) => h('button', {
                  key: t, className: 'pos-chip',
                  style: typeFilter === t ? { borderColor: '#2457d6', color: '#2457d6' } : undefined,
                  onClick: () => setTypeFilter(t)
                }, t === 'all' ? '全部' : THEORY_LABELS[t]))),
              shown.length === 0
                ? h('div', { className: 'pos-muted', style: { fontSize: 12, padding: 8 } }, '还没有内容')
                : shown.map((t) => h('div', {
                    key: t.id,
                    className: 'pos-theory-item' + (selectedId === t.id ? ' active' : ''),
                    onClick: () => openItem(t)
                  },
                    h('div', { style: { fontWeight: 600, fontSize: 13 } }, t.title),
                    h('div', { className: 'pos-muted', style: { fontSize: 11 } }, THEORY_LABELS[t.type] + (t.tags.length ? ' · ' + t.tags.join(' / ') : ''))))
            ),

            h('div', { className: 'pos-theory-editor' },
              draft
                ? h('div', null,
                    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 } },
                      h('input', { className: 'pos-input', style: { flex: 1 }, placeholder: '标题', value: draft.title, onChange: (e) => setDraftField('title', e.target.value) }),
                      h('select', { className: 'pos-select', value: draft.type, onChange: (e) => setDraftField('type', e.target.value) },
                        ['term', 'idea', 'strategy'].map((t) => h('option', { key: t, value: t }, THEORY_LABELS[t])))),
                    h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 8 }, placeholder: '标签（逗号分隔）',
                      value: draft.tagsText !== undefined ? draft.tagsText : (draft.tags || []).join(', '),
                      onChange: (e) => setDraftField('tagsText', e.target.value) }),
                    h('textarea', { className: 'pos-input', style: { width: '100%', height: 160, padding: 8, lineHeight: 1.6 }, placeholder: '正文…', value: draft.body, onChange: (e) => setDraftField('body', e.target.value) }),

                    draft.type === 'strategy'
                      ? h('div', { style: { marginTop: 12 } },
                          h('div', { className: 'pos-filter-head' }, h('span', null, '输入项'), h('button', { className: 'pos-mini', onClick: addInput }, '+ 输入项')),
                          (draft.inputs || []).map((it, i) => h('div', { key: i, className: 'pos-col-row' },
                            h('input', { className: 'pos-input', style: { width: 110 }, placeholder: 'key（英文）', value: it.key, onChange: (e) => setInput(i, { key: e.target.value }) }),
                            h('input', { className: 'pos-input', style: { width: 120 }, placeholder: '显示名', value: it.label, onChange: (e) => setInput(i, { label: e.target.value }) }),
                            h('select', { className: 'pos-select', value: it.kind, onChange: (e) => setInput(i, { kind: e.target.value }) },
                              h('option', { value: 'number' }, '数字'), h('option', { value: 'text' }, '文本')),
                            h('input', { className: 'pos-input', style: { width: 70 }, placeholder: '单位', value: it.unit || '', onChange: (e) => setInput(i, { unit: e.target.value }) }),
                            h('button', { className: 'pos-link danger', onClick: () => removeInput(i) }, '删除'))),

                          h('div', { className: 'pos-filter-head', style: { marginTop: 12 } }, h('span', null, '规则（从上往下，第一条命中的生效）'), h('button', { className: 'pos-mini', onClick: addRule }, '+ 规则')),
                          (draft.rules || []).map((r, ri) => h('div', { key: ri, style: { border: '1px solid #dde3ee', borderRadius: 8, padding: 8, marginBottom: 8 } },
                            (r.when || []).map((c, ci) => h('div', { key: ci, style: { display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 } },
                              h('select', { className: 'pos-select', value: c.key, onChange: (e) => setCond(ri, ci, { key: e.target.value }) },
                                h('option', { value: '' }, '选择输入项'),
                                (draft.inputs || []).map((it) => h('option', { key: it.key, value: it.key }, it.label || it.key))),
                              h('select', { className: 'pos-select', value: c.op, onChange: (e) => setCond(ri, ci, { op: e.target.value }) },
                                RULE_OPS.map((op) => h('option', { key: op, value: op }, op))),
                              h('input', { className: 'pos-input', style: { width: 100 }, placeholder: '值', value: c.value, onChange: (e) => setCond(ri, ci, { value: e.target.value }) }),
                              h('button', { className: 'pos-link danger', onClick: () => removeCondition(ri, ci) }, '×'))),
                            h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                              h('button', { className: 'pos-mini', onClick: () => addCondition(ri) }, '+ 条件'),
                              h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '输出'),
                              h('input', { className: 'pos-input', style: { width: 140 }, placeholder: '例如：缩量', value: r.output, onChange: (e) => setRule(ri, { output: e.target.value }) }),
                              h('button', { className: 'pos-link danger', style: { marginLeft: 'auto' }, onClick: () => removeRule(ri) }, '删除规则')))
                        ),
                          h('div', { className: 'pos-col-row' },
                            h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '都不命中时输出'),
                            h('input', { className: 'pos-input', style: { width: 160 }, placeholder: '例如：正常', value: draft.otherwise || '', onChange: (e) => setDraftField('otherwise', e.target.value) })),

                          draft.id
                            ? h('div', { style: { marginTop: 14, borderTop: '1px solid #eef1f6', paddingTop: 12 } },
                                h('div', { className: 'pos-filter-head' }, h('span', null, '试算')),
                                h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 } },
                                  h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '股票'),
                                  h('select', { className: 'pos-select', value: pickStock, onChange: (e) => setPickStock(e.target.value) },
                                    h('option', { value: '' }, '选择股票'),
                                    stockNames.map((n) => h('option', { key: n, value: n }, n)))),
                                (draft.inputs || []).map((it) => h('div', { key: it.key, className: 'pos-col-row' },
                                  h('span', { className: 'label' }, it.label + (it.unit ? '（' + it.unit + '）' : '')),
                                  h('input', {
                                    className: 'pos-input', style: { width: 140 }, placeholder: it.label,
                                    value: stockValues[it.key] !== undefined ? stockValues[it.key] : '',
                                    onChange: (e) => {
                                      const raw = it.kind === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value
                                      const next = Object.assign({}, data.values, { [draft.id]: Object.assign({}, data.values[draft.id], { [pickStock]: Object.assign({}, stockValues, { [it.key]: raw }) }) })
                                      setData(Object.assign({}, data, { values: next }))
                                      setValue(it.key, raw)
                                    }
                                  }))),
                                h('div', { style: { marginTop: 8 } },
                                  h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '结果：'),
                                  h('strong', { style: { color: '#2457d6' } }, preview || '—')))
                            : h('p', { className: 'pos-note' }, '先保存，才能给股票填输入值并试算。')
                        )
                      : null,

                    h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 } },
                      note ? h('span', { className: 'pos-chip ok', style: { height: 26, marginRight: 'auto' } }, note) : null,
                      draft.id ? h('button', { className: 'pos-btn', style: { color: '#b42318', borderColor: '#fecdca' }, onClick: remove }, '删除') : null,
                      h('button', { className: 'pos-btn primary', onClick: save }, '保存'))
                  )
                : h('div', { className: 'pos-empty' }, '左侧选择一条，或点右上角新建')
            )
          )
        )
      )
    }

` + anchor

s = s.replace(anchor, component)

// 侧边栏 + 主面板注册
const oldApply = `      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Page))
      )`
if (!s.includes(oldApply)) throw new Error('main register not found')

const newApply = `      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Page))
      )
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: 'theory', order: 9, label: () => '理论库' }, TheoryIcon)
      )
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: 'theory' }, () => h(TheoryPage))
      )`

s = s.replace(oldApply, newApply)

// CSS for theory layout
s = s.replace(
  '.pos-bulk {',
  '.pos-theory-layout { display:flex; gap:12px; align-items:flex-start; }\n.pos-theory-list { width:260px; flex:none; background:#fff; border:1px solid #dde3ee; border-radius:12px; padding:10px; max-height:72vh; overflow:auto; }\n.pos-theory-item { padding:8px; border-radius:8px; cursor:pointer; }\n.pos-theory-item:hover { background:#f5f7fb; }\n.pos-theory-item.active { background:#eef4ff; }\n.pos-theory-editor { flex:1; background:#fff; border:1px solid #dde3ee; border-radius:12px; padding:12px; min-height:300px; }\n.pos-bulk {'
)

writeFileSync(p, s, 'utf8')
console.log('theory page patched')
