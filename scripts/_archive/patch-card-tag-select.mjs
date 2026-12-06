import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const oldTag = `                    h('input', { className: 'pos-input', style: { width: 140 }, list: 'std-list', placeholder: '适用标签', value: cardDraft.tag, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { tag: e.target.value })) })),
                  h('datalist', { id: 'std-list' }, standards.map((x) => h('option', { key: x.id, value: x.tag || x.name }))),`

if (!s.includes(oldTag)) throw new Error('tag block not found')

const newTag = `                    h('select', { className: 'pos-select', style: { width: 160 }, value: cardDraft.tag, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { tag: e.target.value })) },
                      h('option', { value: '' }, '选择适用标签'),
                      standards.map((x) => h('option', { key: x.id, value: x.tag || x.name }, x.tag || x.name)))),`

s = s.replace(oldTag, newTag)

const oldMap = `                  : cards.map((card) => {`
if (!s.includes(oldMap)) throw new Error('cards map not found')
s = s.replace(oldMap, `                  : cards.filter((c) => !cardDraft || c.id !== cardDraft.id).map((card) => {`)

writeFileSync(p, s, 'utf8')
console.log('card tag select + hide editing card')
