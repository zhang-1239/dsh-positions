import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const start = s.indexOf('    const CARD_TAGS =')
const end = s.indexOf('    function Workbench() {')
if (start < 0 || end < 0) throw new Error('theory page block not found')

const page = `    const BEFORE = ['冷静', 'FOMO', '恐慌', '犹豫']
    const AFTER = ['踏实', '焦虑', '后悔']
    const STAGES = ['突破期', '回踩期', '震荡期']

    function cardStats(card, logs) {
      const mine = (logs || []).filter((l) => l.cardId === card.id)
      const wins = mine.filter((l) => Number(l.pnl) > 0).length
      const ratios = mine.map((l) => Number(l.pnlRatio)).filter((n) => Number.isFinite(n))
      return {
        refs: mine.length,
        wins,
        winrate: mine.length ? Math.round((wins / mine.length) * 100) : null,
        avgRatio: ratios.length ? (ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(2) : '—'
      }
    }

    function TheoryPage(props) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [view, setView] = useState('cards')
      const [expanded, setExpanded] = useState('')
      const [inboxText, setInboxText] = useState('')
      const [inboxTag, setInboxTag] = useState('idea')
      const [standardDraft, setStandardDraft] = useState(null)
      const [cardDraft, setCardDraft] = useState(null)
      const [logDraft, setLogDraft] = useState(null)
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

      const inbox = data ? data.inbox : []
      const standards = data ? data.standards : []
      const cards = data ? data.cards : []
      const logs = data ? data.logs : []
      const cardName = (id) => {
        const c = cards.find((x) => x.id === id)
        return c ? c.name : '(已删除)'
      }

      const saveInbox = async () => {
        if (!inboxText.trim()) return
        await act('addInbox', { text: inboxText.trim(), tag: inboxTag })
        setInboxText('')
      }
      const convert = async (id, to) => {
        await act('convertInbox', { id, to })
        setNote(to === 'card' ? '已在「策略卡」生成草稿' : '已在「字段标准」生成草稿')
      }

      const newStandard = () => setStandardDraft({ id: '', name: '', tag: '', logic: '', note: '' })
      const saveStandard = async () => {
        if (!standardDraft || !standardDraft.name.trim()) { setNote('标准名称不能为空'); return }
        await act('saveStandard', { standard: standardDraft })
        setStandardDraft(null)
        setNote('字段标准已保存')
      }

      const newCard = () => setCardDraft({ id: '', name: '', tag: '', ifText: '', thenText: '', elseText: '' })
      const saveCard = async () => {
        if (!cardDraft || !cardDraft.name.trim()) { setNote('策略卡名称不能为空'); return }
        await act('saveCard', { card: cardDraft })
        setCardDraft(null)
        setNote('策略卡已保存')
      }

      const emptyLog = () => ({
        id: '', date: today(), symbol: '', stage: STAGES[0], cardId: cards[0] ? cards[0].id : '',
        entryReason: '', emotionBefore: BEFORE[0], emotionAfter: AFTER[0], planned: true, deviation: '',
        pnl: '', pnlRatio: '', review: ''
      })
      const newLog = () => { if (!cards.length) { setNote('先建一张策略卡'); return } setLogDraft(emptyLog()) }
      const saveLog = async () => {
        if (!logDraft) return
        if (logDraft.planned === false && !String(logDraft.deviation || '').trim()) {
          setNote('未按计划执行时，偏离原因必填')
          return
        }
        await act('saveLog', { log: logDraft })
        setLogDraft(null)
        setNote('日志已保存')
      }

      const filteredLogs = logs.filter((l) =>
        (!filterCard || l.cardId === filterCard) &&
        (!filterSymbol || l.symbol.includes(filterSymbol)) &&
        (!filterFrom || l.date >= filterFrom) &&
        (!filterTo || l.date <= filterTo)
      ).sort((a, b) => String(b.date).localeCompare(String(a.date)))

      const tab = (key, label) => h('button', {
        className: 'pos-mini' + (view === key ? ' on' : ''),
        onClick: () => setView(key)
      }, label)

      const tagChip = (tag) => h('span', {
        className: 'pos-chip',
        style: {
          height: 20, fontSize: 11,
          background: tag === 'term' ? '#eef4ff' : '#fff7e6',
          borderColor: tag === 'term' ? '#c7d2fe' : '#f3d19e',
          color: tag === 'term' ? '#2457d6' : '#b45309'
        }
      }, tag === 'term' ? '名词' : '想法')

      return h('div', { className: 'pos-root' },
        h('style', null, CSS),
        h('div', { className: 'pos-wrap' },
          h('div', { className: 'pos-head' },
            h('div', null,
              h(PageTabs, { tab: 'theory', onChange: props && props.onTab }),
              h('p', { className: 'pos-sub' }, '沉淀交易认知、定义量化标准、固化纪律、记录实盘。')
            ),
            null
          ),

          error ? h('div', { className: 'pos-error' }, error) : null,

          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' } },
            tab('inbox', '收集箱'),
            tab('standards', '字段标准'),
            tab('cards', '策略卡'),
            tab('logs', '交易日志'),
            h('span', { className: 'pos-muted', style: { fontSize: 12, marginLeft: 8 } },
              view === 'inbox' ? '共 ' + inbox.length + ' 条'
                : view === 'standards' ? '共 ' + standards.length + ' 条'
                  : view === 'cards' ? '共 ' + cards.length + ' 张'
                    : '共 ' + logs.length + ' 条'),
            view === 'standards' ? h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: newStandard }, '+ 新建标准') : null,
            view === 'cards' ? h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: newCard }, '+ 新建策略卡') : null,
            view === 'logs' ? h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: newLog }, '+ 新建日志') : null
          ),

          note ? h('div', { className: 'pos-note' }, note) : null,

          view === 'inbox'
            ? h('div', null,
                h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 12 } },
                  h('textarea', {
                    className: 'pos-input', style: { width: '100%', height: 80, padding: 8, marginBottom: 8 },
                    placeholder: '随手记：一句想法、一个词、一个观察…',
                    value: inboxText, onChange: (e) => setInboxText(e.target.value)
                  }),
                  h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
                    tagChip(inboxTag),
                    h('select', { className: 'pos-select', value: inboxTag, onChange: (e) => setInboxTag(e.target.value) },
                      h('option', { value: 'idea' }, '想法'), h('option', { value: 'term' }, '名词')),
                    h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: saveInbox }, '保存'))),
                inbox.length === 0
                  ? h('div', { className: 'pos-empty' }, '还没有速记')
                  : inbox.map((item) => h('div', { key: item.id, className: 'pos-card', style: { padding: 10, marginBottom: 8 } },
                      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 } },
                        tagChip(item.tag),
                        h('span', { className: 'pos-muted', style: { fontSize: 11 } }, new Date(item.createdAt).toLocaleString('zh-CN')),
                        item.convertedTo ? h('span', { className: 'pos-chip ok', style: { height: 20, fontSize: 10 } }, item.convertedTo === 'card' ? '已转为策略卡' : '已转为字段标准') : null,
                        h('button', { className: 'pos-link danger', style: { marginLeft: 'auto' }, onClick: () => act('deleteInbox', { id: item.id }) }, '删除')),
                      h('div', { style: { fontSize: 13, whiteSpace: 'pre-wrap' } }, item.text),
                      item.tag === 'idea' && !item.convertedTo
                        ? h('div', { style: { marginTop: 6, display: 'flex', gap: 8 } },
                            h('button', { className: 'pos-mini', onClick: () => convert(item.id, 'card') }, '转为策略卡'),
                            h('button', { className: 'pos-mini', onClick: () => convert(item.id, 'standard') }, '转为字段标准'))
                        : null))
              )
            : null,

          view === 'standards'
            ? h('div', null,
                standardDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('div', { style: { display: 'flex', gap: 8, marginBottom: 6 } },
                    h('input', { className: 'pos-input', style: { flex: 1 }, placeholder: '标准名称，如：机构趋势股标准', value: standardDraft.name, onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { name: e.target.value })) }),
                    h('input', { className: 'pos-input', style: { width: 120 }, placeholder: '关联标签', value: standardDraft.tag, onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { tag: e.target.value })) })),
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 70, padding: 6, marginBottom: 6 }, placeholder: '逻辑条件，如：市值>500亿 AND 换手率<5% AND 均线多头排列', value: standardDraft.logic, onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { logic: e.target.value })) }),
                  h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 8 }, placeholder: '备注', value: standardDraft.note, onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { note: e.target.value })) }),
                  h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                    h('button', { className: 'pos-btn', onClick: () => setStandardDraft(null) }, '取消'),
                    h('button', { className: 'pos-btn primary', onClick: saveStandard }, '保存')))
                  : null,
                standards.length === 0 && !standardDraft
                  ? h('div', { className: 'pos-empty' }, '还没有字段标准')
                  : standards.map((std) => h('div', { key: std.id, className: 'pos-card', style: { padding: 10, marginBottom: 8 } },
                      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                        h('strong', null, std.name),
                        std.tag ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 11 } }, std.tag) : null,
                        h('button', { className: 'pos-link', style: { marginLeft: 'auto' }, onClick: () => setStandardDraft(JSON.parse(JSON.stringify(std))) }, '编辑'),
                        h('button', { className: 'pos-link danger', onClick: () => act('deleteStandard', { id: std.id }) }, '删除')),
                      std.logic ? h('div', { style: { marginTop: 6, fontSize: 12, color: '#344054', whiteSpace: 'pre-wrap' } }, std.logic) : null,
                      std.note ? h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 4 } }, std.note) : null))
              )
            : null,

          view === 'cards'
            ? h('div', null,
                cardDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
                    h('input', { className: 'pos-input', style: { flex: 1 }, placeholder: '策略名称，如：无量反抽卖出', value: cardDraft.name, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { name: e.target.value })) }),
                    h('input', { className: 'pos-input', style: { width: 140 }, list: 'std-list', placeholder: '适用标签', value: cardDraft.tag, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { tag: e.target.value })) })),
                  h('datalist', { id: 'std-list' }, standards.map((x) => h('option', { key: x.id, value: x.tag || x.name }))),
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 50, padding: 6, marginBottom: 6 }, placeholder: '触发条件 IF', value: cardDraft.ifText, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { ifText: e.target.value })) }),
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 50, padding: 6, marginBottom: 6 }, placeholder: '执行动作 THEN', value: cardDraft.thenText, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { thenText: e.target.value })) }),
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 50, padding: 6, marginBottom: 8 }, placeholder: '防守底线 ELSE', value: cardDraft.elseText, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { elseText: e.target.value })) }),
                  h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                    h('button', { className: 'pos-btn', onClick: () => setCardDraft(null) }, '取消'),
                    h('button', { className: 'pos-btn primary', onClick: saveCard }, '保存')))
                  : null,
                cards.length === 0 && !cardDraft
                  ? h('div', { className: 'pos-empty' }, '还没有策略卡')
                  : cards.map((card) => {
                      const stats = cardStats(card, logs)
                      const related = logs.filter((l) => l.cardId === card.id)
                      const open = expanded === card.id
                      return h('div', { key: card.id, className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }, onClick: () => setExpanded(open ? '' : card.id) },
                          h('strong', null, card.name),
                          card.tag ? h('span', { className: 'pos-chip', style: { height: 22, fontSize: 11 } }, card.tag) : null,
                          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '验证 ' + stats.refs + ' 次'),
                          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, stats.winrate === null ? '胜率 —' : '胜率 ' + stats.winrate + '%'),
                          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '平均盈亏比 ' + stats.avgRatio)),
                        open ? h('div', { style: { marginTop: 10, borderTop: '1px solid #eef1f6', paddingTop: 10 } },
                          h('p', { style: { margin: '0 0 6px' } }, h('strong', null, 'IF：'), card.ifText || '—'),
                          h('p', { style: { margin: '0 0 6px' } }, h('strong', null, 'THEN：'), card.thenText || '—'),
                          h('p', { style: { margin: '0 0 10px' } }, h('strong', null, 'ELSE：'), card.elseText || '—'),
                          h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
                            h('button', { className: 'pos-mini', onClick: () => setCardDraft(JSON.parse(JSON.stringify(card))) }, '编辑'),
                            h('button', { className: 'pos-mini', onClick: async () => {
                              if (window.confirm('删除这张策略卡？关联日志也会删除。')) await act('deleteCard', { id: card.id })
                            } }, '删除')),
                          related.length === 0
                            ? h('div', { className: 'pos-muted', style: { fontSize: 12 } }, '暂无关联日志')
                            : h('table', { className: 'pos-list' },
                                h('thead', null, h('tr', null, ['日期', '标的', '盈亏', '是否按计划'].map((t, k) => h('th', { key: k }, t)))),
                                h('tbody', null, related.map((l) => h('tr', { key: l.id },
                                  h('td', null, l.date), h('td', null, l.symbol),
                                  h('td', null, Number(l.pnl).toFixed(2)),
                                  h('td', null, l.planned ? '是' : '否'))))))
                        ) : null)
                    })
              )
            : null,

          view === 'logs'
            ? h('div', null,
                logDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
                    h('input', { type: 'date', className: 'pos-input', value: logDraft.date, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { date: e.target.value })) }),
                    h('input', { className: 'pos-input', placeholder: '标的', value: logDraft.symbol, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { symbol: e.target.value })) }),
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
                  logDraft.planned === false
                    ? h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 6 }, placeholder: '偏离原因（必填）', value: logDraft.deviation, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { deviation: e.target.value })) })
                    : null,
                  h('div', { style: { display: 'flex', gap: 8, marginBottom: 6 } },
                    h('input', { className: 'pos-input num', placeholder: '盈亏金额', value: logDraft.pnl, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { pnl: e.target.value })) }),
                    h('input', { className: 'pos-input num', placeholder: '盈亏比', value: logDraft.pnlRatio, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { pnlRatio: e.target.value })) })),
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
                      h('thead', null, h('tr', null, ['日期', '标的', '策略卡', '盈亏', '是否按计划', '操作'].map((t, k) => h('th', { key: k }, t)))),
                      h('tbody', null, filteredLogs.map((l) => h('tr', { key: l.id },
                        h('td', null, l.date),
                        h('td', null, l.symbol),
                        h('td', null, cardName(l.cardId)),
                        h('td', null, Number(l.pnl).toFixed(2)),
                        h('td', null, l.planned ? '是' : '否'),
                        h('td', null,
                          h('button', { className: 'pos-link', onClick: () => setLogDraft(JSON.parse(JSON.stringify(l))) }, '编辑'),
                          h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: async () => { if (window.confirm('删除这条日志？')) await act('deleteLog', { id: l.id }) } }, '删除'))))))
              )
            : null
        )
      )
    }

`

s = s.slice(0, start) + page + s.slice(end)
writeFileSync(p, s, 'utf8')
console.log('theory page 4 tabs patched')
