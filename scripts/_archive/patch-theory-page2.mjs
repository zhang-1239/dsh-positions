import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const start = s.indexOf('    function TheoryPage(props) {')
const end = s.indexOf('    function Workbench() {')
if (start < 0 || end < 0) throw new Error('TheoryPage block not found')

const page = `    const CARD_TAGS = ['游资', '机构', '红利', '周期错位']
    const LOG_STAGES = ['突破期', '回踩期', '震荡期']
    const BEFORE = ['冷静', 'FOMO', '恐慌', '犹豫']
    const AFTER = ['踏实', '焦虑', '后悔']

    function cardStats(card, logs) {
      const mine = (logs || []).filter((l) => l.cardId === card.id)
      const settled = mine.filter((l) => Number(l.pnl) !== 0)
      const wins = settled.filter((l) => Number(l.pnl) > 0)
      return {
        refs: mine.length,
        settled: settled.length,
        wins: wins.length,
        winrate: settled.length ? Math.round((wins.length / settled.length) * 100) : null
      }
    }

    function TheoryPage(props) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [view, setView] = useState('cards')
      const [expanded, setExpanded] = useState('')
      const [cardDraft, setCardDraft] = useState(null)
      const [logDraft, setLogDraft] = useState(null)
      const [noteType, setNoteType] = useState('term')
      const [noteDraft, setNoteDraft] = useState(null)
      const [filterCard, setFilterCard] = useState('')
      const [filterFrom, setFilterFrom] = useState('')
      const [filterTo, setFilterTo] = useState('')
      const [filterSymbol, setFilterSymbol] = useState('')
      const [note, setNote] = useState('')

      const load = () => {
        fetch('/theory/state', { cache: 'no-store' })
          .then((r) => r.json())
          .then((j) => {
            if (!j.ok) throw new Error(j.error || '读取失败')
            setData(j.theory)
            setError('')
          })
          .catch((e) => setError(String(e.message || e)))
      }
      useEffect(() => { load() }, [])

      const act = async (type, payload) => {
        try {
          const res = await fetch('/theory/action', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '操作失败')
          setData(json.theory)
          setError('')
        } catch (e) { setError(String(e.message || e)) }
      }

      const cards = data ? data.cards : []
      const logs = data ? data.logs : []
      const items = data ? data.items : []
      const cardName = (id) => {
        const c = cards.find((x) => x.id === id)
        return c ? c.name : '(已删除)'
      }

      const newCard = () => setCardDraft({ id: '', name: '', tag: CARD_TAGS[0], ifText: '', thenText: '', elseText: '' })
      const saveCard = async () => {
        if (!cardDraft || !cardDraft.name.trim()) { setNote('策略卡名称不能为空'); return }
        await act('saveCard', { card: cardDraft })
        setCardDraft(null)
        setNote('策略卡已保存')
      }
      const delCard = async (id) => {
        if (!window.confirm('删除这张策略卡？关联的交易日志也会删除。')) return
        await act('deleteCard', { id })
      }

      const emptyLog = () => ({
        id: '', startDate: today(), endDate: today(), symbol: '', stage: LOG_STAGES[0],
        cardId: cards[0] ? cards[0].id : '', entryReason: '', emotionBefore: BEFORE[0], emotionAfter: AFTER[0],
        planned: true, deviation: '', pnl: '', pnlRatio: '', maxDrawdown: '', review: ''
      })
      const newLog = () => { if (!cards.length) { setNote('先建一张策略卡'); return } setLogDraft(emptyLog()) }
      const saveLog = async () => {
        if (!logDraft) return
        await act('saveLog', { log: logDraft })
        setLogDraft(null)
        setNote('日志已保存')
      }
      const delLog = async (id) => {
        if (!window.confirm('删除这条日志？')) return
        await act('deleteLog', { id })
      }

      const filteredLogs = logs.filter((l) =>
        (!filterCard || l.cardId === filterCard) &&
        (!filterSymbol || l.symbol.includes(filterSymbol)) &&
        (!filterFrom || l.startDate >= filterFrom) &&
        (!filterTo || l.endDate <= filterTo)
      ).sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)))

      const notesShown = items.filter((t) => t.type === noteType)

      const subTab = (key, label) => h('button', {
        className: 'pos-mini' + (view === key ? ' on' : ''),
        onClick: () => setView(key)
      }, label)

      return h('div', { className: 'pos-root' },
        h('style', null, CSS),
        h('div', { className: 'pos-wrap' },
          h('div', { className: 'pos-head' },
            h('div', null,
              h(PageTabs, { tab: 'theory', onChange: props && props.onTab }),
              h('p', { className: 'pos-sub' }, '策略卡与交易日志，用来验证自己的规则。')
            ),
            h('div', { className: 'pos-head-actions' },
              h('button', { className: 'pos-mini', onClick: () => { setView('notes'); setNoteType('term') } }, '名词解释'),
              h('button', { className: 'pos-mini', onClick: () => { setView('notes'); setNoteType('idea') } }, '想法'))
          ),

          error ? h('div', { className: 'pos-error' }, error) : null,

          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 } },
            subTab('cards', '策略卡'),
            subTab('logs', '交易日志'),
            h('span', { className: 'pos-muted', style: { fontSize: 12, marginLeft: 8 } },
              view === 'cards' ? '共 ' + cards.length + ' 张' : (view === 'logs' ? '共 ' + logs.length + ' 条' : noteType === 'term' ? '名词解释' : '想法')),
            view === 'cards' ? h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: newCard }, '+ 新建策略卡') : null,
            view === 'logs' ? h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: newLog }, '+ 新建日志') : null,
            view === 'notes' ? h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: () => setNoteDraft({ id: '', type: noteType, title: '', body: '', tags: [] }) }, '+ 新建') : null
          ),

          note ? h('div', { className: 'pos-note' }, note) : null,

          view === 'cards'
            ? h('div', null,
                cardDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
                    h('input', { className: 'pos-input', style: { flex: 1 }, placeholder: '名称，如：无量反抽卖出', value: cardDraft.name, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { name: e.target.value })) }),
                    h('select', { className: 'pos-select', value: cardDraft.tag, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { tag: e.target.value })) },
                      CARD_TAGS.map((t) => h('option', { key: t, value: t }, t)))),
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 56, marginBottom: 6, padding: 6 }, placeholder: '触发条件 IF', value: cardDraft.ifText, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { ifText: e.target.value })) }),
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 56, marginBottom: 6, padding: 6 }, placeholder: '执行动作 THEN', value: cardDraft.thenText, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { thenText: e.target.value })) }),
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 56, marginBottom: 8, padding: 6 }, placeholder: '防守底线 ELSE', value: cardDraft.elseText, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { elseText: e.target.value })) }),
                  h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                    h('button', { className: 'pos-btn', onClick: () => setCardDraft(null) }, '取消'),
                    h('button', { className: 'pos-btn primary', onClick: saveCard }, '保存')))
                  : null,

                cards.length === 0 && !cardDraft
                  ? h('div', { className: 'pos-empty' }, '还没有策略卡，点右上角新建')
                  : cards.map((card) => {
                      const stats = cardStats(card, logs)
                      const related = logs.filter((l) => l.cardId === card.id)
                      const open = expanded === card.id
                      return h('div', { key: card.id, className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }, onClick: () => setExpanded(open ? '' : card.id) },
                          h('strong', null, card.name),
                          h('span', { className: 'pos-chip', style: { height: 22, fontSize: 11 } }, card.tag),
                          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '验证 ' + stats.refs + ' 次'),
                          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, stats.winrate === null ? '胜率 —' : '胜率 ' + stats.winrate + '%'),
                          h('span', { className: 'pos-muted', style: { fontSize: 12, marginLeft: 'auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 320 } }, card.ifText || '（未填 IF）')),
                        open ? h('div', { style: { marginTop: 10, borderTop: '1px solid #eef1f6', paddingTop: 10 } },
                          h('p', { style: { margin: '0 0 6px' } }, h('strong', null, 'IF：'), card.ifText || '—'),
                          h('p', { style: { margin: '0 0 6px' } }, h('strong', null, 'THEN：'), card.thenText || '—'),
                          h('p', { style: { margin: '0 0 10px' } }, h('strong', null, 'ELSE：'), card.elseText || '—'),
                          h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
                            h('button', { className: 'pos-mini', onClick: () => setCardDraft(JSON.parse(JSON.stringify(card))) }, '编辑'),
                            h('button', { className: 'pos-mini', onClick: () => delCard(card.id) }, '删除')),
                          h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 4 } }, '关联日志'),
                          related.length === 0
                            ? h('div', { className: 'pos-muted', style: { fontSize: 12 } }, '暂无')
                            : h('table', { className: 'pos-list' },
                                h('thead', null, h('tr', null, ['日期', '标的', '盈亏', '是否按计划'].map((t, i) => h('th', { key: i }, t)))),
                                h('tbody', null, related.map((l) => h('tr', { key: l.id },
                                  h('td', null, l.startDate === l.endDate ? l.startDate : l.startDate + ' ~ ' + l.endDate),
                                  h('td', null, l.symbol),
                                  h('td', { style: { color: Number(l.pnl) > 0 ? '#b42318' : (Number(l.pnl) < 0 ? '#047857' : undefined) } }, Number(l.pnl).toFixed(2)),
                                  h('td', null, l.planned ? '是' : '否')))))
                              )
                        ) : null)
                    })
              )
            : null,

          view === 'logs'
            ? h('div', null,
                logDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
                    h('input', { type: 'date', className: 'pos-input', value: logDraft.startDate, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { startDate: e.target.value })) }),
                    h('span', { className: 'pos-muted' }, '~'),
                    h('input', { type: 'date', className: 'pos-input', value: logDraft.endDate, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { endDate: e.target.value })) }),
                    h('input', { className: 'pos-input', placeholder: '标的', value: logDraft.symbol, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { symbol: e.target.value })) }),
                    h('select', { className: 'pos-select', value: logDraft.stage, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { stage: e.target.value })) },
                      LOG_STAGES.map((x) => h('option', { key: x, value: x }, x))),
                    h('select', { className: 'pos-select', value: logDraft.cardId, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { cardId: e.target.value })) },
                      cards.map((c) => h('option', { key: c.id, value: c.id }, c.name)))),
                  h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 6 }, placeholder: '入场理由：因为[条件]且[证据]，所以[动作]', value: logDraft.entryReason, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { entryReason: e.target.value })) }),
                  h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
                    h('select', { className: 'pos-select', value: logDraft.emotionBefore, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { emotionBefore: e.target.value })) },
                      BEFORE.map((x) => h('option', { key: x, value: x }, '入场前：' + x))),
                    h('select', { className: 'pos-select', value: logDraft.emotionAfter, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { emotionAfter: e.target.value })) },
                      AFTER.map((x) => h('option', { key: x, value: x }, '入场后：' + x))),
                    h('label', { style: { fontSize: 12 } },
                      h('input', { type: 'checkbox', checked: logDraft.planned === true, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { planned: e.target.checked })) }),
                      ' 按计划')),
                  h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
                    h('input', { className: 'pos-input num', placeholder: '盈亏金额', value: logDraft.pnl, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { pnl: e.target.value })) }),
                    h('input', { className: 'pos-input num', placeholder: '盈亏比', value: logDraft.pnlRatio, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { pnlRatio: e.target.value })) }),
                    h('input', { className: 'pos-input num', placeholder: '最大浮亏%', value: logDraft.maxDrawdown, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { maxDrawdown: e.target.value })) })),
                  h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 6 }, placeholder: '偏离原因（未按计划时填）', value: logDraft.deviation, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { deviation: e.target.value })) }),
                  h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 8 }, placeholder: '复盘一句话', value: logDraft.review, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { review: e.target.value })) }),
                  h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                    h('button', { className: 'pos-btn', onClick: () => setLogDraft(null) }, '取消'),
                    h('button', { className: 'pos-btn primary', onClick: saveLog }, '保存')))
                  : null,

                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
                  h('input', { type: 'date', className: 'pos-input', value: filterFrom, onChange: (e) => setFilterFrom(e.target.value) }),
                  h('span', { className: 'pos-muted' }, '~'),
                  h('input', { type: 'date', className: 'pos-input', value: filterTo, onChange: (e) => setFilterTo(e.target.value) }),
                  h('select', { className: 'pos-select', value: filterCard, onChange: (e) => setFilterCard(e.target.value) },
                    h('option', { value: '' }, '全部策略卡'),
                    cards.map((c) => h('option', { key: c.id, value: c.id }, c.name))),
                  h('input', { className: 'pos-input', placeholder: '标的', value: filterSymbol, onChange: (e) => setFilterSymbol(e.target.value) }),
                  h('button', { className: 'pos-mini', onClick: () => { setFilterFrom(''); setFilterTo(''); setFilterCard(''); setFilterSymbol('') } }, '清空筛选')),

                filteredLogs.length === 0
                  ? h('div', { className: 'pos-empty' }, '还没有日志')
                  : h('table', { className: 'pos-list' },
                      h('thead', null, h('tr', null, ['日期', '标的', '策略卡', '盈亏', '是否按计划', '操作'].map((t, i) => h('th', { key: i }, t)))),
                      h('tbody', null, filteredLogs.map((l) => h('tr', { key: l.id },
                        h('td', null, l.startDate === l.endDate ? l.startDate : l.startDate + ' ~ ' + l.endDate),
                        h('td', null, l.symbol),
                        h('td', null, cardName(l.cardId)),
                        h('td', { style: { color: Number(l.pnl) > 0 ? '#b42318' : (Number(l.pnl) < 0 ? '#047857' : undefined) } }, Number(l.pnl).toFixed(2)),
                        h('td', null, l.planned ? '是' : '否'),
                        h('td', null,
                          h('button', { className: 'pos-link', onClick: () => setLogDraft(JSON.parse(JSON.stringify(l))) }, '编辑'),
                          h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: () => delLog(l.id) }, '删除'))))))
              )
            : null,

          view === 'notes'
            ? h('div', null,
                noteDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 6 }, placeholder: '标题', value: noteDraft.title, onChange: (e) => setNoteDraft(Object.assign({}, noteDraft, { title: e.target.value })) }),
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 120, padding: 6, marginBottom: 8 }, placeholder: '正文', value: noteDraft.body, onChange: (e) => setNoteDraft(Object.assign({}, noteDraft, { body: e.target.value })) }),
                  h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                    h('button', { className: 'pos-btn', onClick: () => setNoteDraft(null) }, '取消'),
                    h('button', { className: 'pos-btn primary', onClick: async () => { await act('saveTheory', { item: noteDraft }); setNoteDraft(null) } }, '保存')))
                  : null,
                notesShown.length === 0
                  ? h('div', { className: 'pos-empty' }, noteType === 'term' ? '还没有名词解释' : '还没有想法')
                  : notesShown.map((t) => h('div', { key: t.id, className: 'pos-card', style: { padding: 10, marginBottom: 8 } },
                      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                        h('strong', null, t.title),
                        h('span', { className: 'pos-muted', style: { fontSize: 12 } }, (t.tags || []).join(' / ')),
                        h('button', { className: 'pos-link', style: { marginLeft: 'auto' }, onClick: () => setNoteDraft(JSON.parse(JSON.stringify(t))) }, '编辑'),
                        h('button', { className: 'pos-link danger', onClick: async () => { if (window.confirm('删除？')) await act('deleteTheory', { id: t.id }) } }, '删除')),
                      h('p', { style: { margin: '6px 0 0', whiteSpace: 'pre-wrap', fontSize: 12, color: '#475467' } }, t.body)))
              )
            : null
        )
      )
    }

`

s = s.slice(0, start) + page + s.slice(end)
writeFileSync(p, s, 'utf8')
console.log('TheoryPage rewritten to cards/logs')
