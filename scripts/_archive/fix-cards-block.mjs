import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const startMarker = "                          related.length === 0"
const endMarker = "                        ) : null)\n"
const i = s.indexOf(startMarker)
const j = s.indexOf(endMarker, i)
if (i < 0 || j < 0) throw new Error('related block not found')

const block = `                          related.length === 0
                            ? h('div', { className: 'pos-muted', style: { fontSize: 12 } }, '暂无')
                            : h('table', { className: 'pos-list' },
                                h('thead', null, h('tr', null, ['日期', '标的', '盈亏', '是否按计划'].map((t, k) => h('th', { key: k }, t)))),
                                h('tbody', null, related.map((l) => h('tr', { key: l.id },
                                  h('td', null, l.startDate === l.endDate ? l.startDate : l.startDate + ' ~ ' + l.endDate),
                                  h('td', null, l.symbol),
                                  h('td', { style: { color: Number(l.pnl) > 0 ? '#b42318' : (Number(l.pnl) < 0 ? '#047857' : undefined) } }, Number(l.pnl).toFixed(2)),
                                  h('td', null, l.planned ? '是' : '否')
                                )))
                              )
                        ) : null)
`

s = s.slice(0, i) + block + s.slice(j + endMarker.length)
writeFileSync(p, s, 'utf8')
console.log('cards expanded block rewritten')
