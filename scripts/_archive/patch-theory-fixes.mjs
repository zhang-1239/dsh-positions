import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) inboxDraft 状态
s = s.replace(
  "      const [inboxTag, setInboxTag] = useState('idea')",
  "      const [inboxTag, setInboxTag] = useState('idea')\n      const [inboxDraft, setInboxDraft] = useState(null)"
)

// 2) 收集箱：编辑表单 + 隐藏编辑项 + 所有未转化可转
const oldInboxList = `                inbox.length === 0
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
                        : null))`

if (!s.includes(oldInboxList)) throw new Error('inbox list block not found')

const newInboxList = `                inboxDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 80, padding: 8, marginBottom: 8 }, value: inboxDraft.text, onChange: (e) => setInboxDraft(Object.assign({}, inboxDraft, { text: e.target.value })) }),
                  h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
                    h('select', { className: 'pos-select', value: inboxDraft.tag, onChange: (e) => setInboxDraft(Object.assign({}, inboxDraft, { tag: e.target.value })) },
                      h('option', { value: 'idea' }, '想法'), h('option', { value: 'term' }, '名词')),
                    h('button', { className: 'pos-btn', style: { marginLeft: 'auto' }, onClick: () => setInboxDraft(null) }, '取消'),
                    h('button', { className: 'pos-btn primary', onClick: async () => { await act('updateInbox', { id: inboxDraft.id, text: inboxDraft.text, tag: inboxDraft.tag }); setInboxDraft(null) } }, '保存')))
                  : null,
                inbox.filter((i) => !inboxDraft || i.id !== inboxDraft.id).length === 0
                  ? h('div', { className: 'pos-empty' }, '还没有速记')
                  : inbox.filter((i) => !inboxDraft || i.id !== inboxDraft.id).map((item) => h('div', { key: item.id, className: 'pos-card', style: { padding: 10, marginBottom: 8 } },
                      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 } },
                        tagChip(item.tag),
                        h('span', { className: 'pos-muted', style: { fontSize: 11 } }, new Date(item.createdAt).toLocaleString('zh-CN')),
                        item.convertedTo ? h('span', { className: 'pos-chip ok', style: { height: 20, fontSize: 10 } }, item.convertedTo === 'card' ? '已转为策略卡' : '已转为字段标准') : null,
                        h('button', { className: 'pos-link', style: { marginLeft: 'auto' }, onClick: () => setInboxDraft(JSON.parse(JSON.stringify(item))) }, '编辑'),
                        h('button', { className: 'pos-link danger', onClick: () => act('deleteInbox', { id: item.id }) }, '删除')),
                      h('div', { style: { fontSize: 13, whiteSpace: 'pre-wrap' } }, item.text),
                      !item.convertedTo
                        ? h('div', { style: { marginTop: 6, display: 'flex', gap: 8 } },
                            h('button', { className: 'pos-mini', onClick: () => convert(item.id, 'card') }, '转为策略卡'),
                            h('button', { className: 'pos-mini', onClick: () => convert(item.id, 'standard') }, '转为字段标准'))
                        : null))`

s = s.replace(oldInboxList, newInboxList)

// 3) 字段标准：输出字段 + 内容；列表隐藏编辑项
s = s.replace(
  `                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 70, padding: 6, marginBottom: 6 }, placeholder: '逻辑条件，如：市值>500亿 AND 换手率<5% AND 均线多头排列', value: standardDraft.logic, onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { logic: e.target.value })) }),`,
  `                  h('div', { style: { display: 'flex', gap: 8, marginBottom: 6 } },
                    h('input', { className: 'pos-input', style: { flex: 1 }, placeholder: '输出字段，如：是否机构趋势', value: standardDraft.output || '', onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { output: e.target.value })) })),
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 60, padding: 6, marginBottom: 6 }, placeholder: '逻辑条件，如：市值>500亿 AND 换手率<5% AND 均线多头排列', value: standardDraft.logic, onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { logic: e.target.value })) }),
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 60, padding: 6, marginBottom: 6 }, placeholder: '内容 / 说明（这个标准到底看什么）', value: standardDraft.content || '', onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { content: e.target.value })) }),`
)

s = s.replace(
  `                  : standards.map((std) => h('div', { key: std.id, className: 'pos-card', style: { padding: 10, marginBottom: 8 } },`,
  `                  : standards.filter((std) => !standardDraft || std.id !== standardDraft.id).map((std) => h('div', { key: std.id, className: 'pos-card', style: { padding: 10, marginBottom: 8 } },`
)

// 标准列表显示输出字段
s = s.replace(
  `                        h('button', { className: 'pos-link', style: { marginLeft: 'auto' }, onClick: () => setStandardDraft(JSON.parse(JSON.stringify(std))) }, '编辑'),`,
  `                        std.output ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10 } }, '输出：' + std.output) : null,
                        h('button', { className: 'pos-link', style: { marginLeft: 'auto' }, onClick: () => setStandardDraft(JSON.parse(JSON.stringify(std))) }, '编辑'),`
)

// 4) 策略卡：编辑时隐藏当前卡；标签真下拉
s = s.replace(
  `                      h('input', { className: 'pos-input', style: { width: 140 }, list: 'std-list', placeholder: '适用标签', value: cardDraft.tag, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { tag: e.target.value })) })),
                  h('datalist', { id: 'std-list' }, standards.map((x) => h('option', { key: x.id, value: x.tag || x.name }))),`,
  `                    h('select', { className: 'pos-select', style: { width: 160 }, value: cardDraft.tag, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { tag: e.target.value })) },
                      h('option', { value: '' }, '选择适用标签'),
                      standards.map((x) => h('option', { key: x.id, value: x.tag || x.name }, x.tag || x.name)))),`
)

s = s.replace(
  `                  : cards.map((card) => {`,
  `                  : cards.filter((c) => !cardDraft || c.id !== cardDraft.id).map((card) => {`
)

writeFileSync(p, s, 'utf8')
console.log('theory fixes patched')
