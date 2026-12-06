import { readFileSync, writeFileSync } from 'node:fs'

// 服务端：阻止重复标记
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

const old = `    const chartRule = payload?.chartRule === true
    for (const index of indexes) {`
if (!s.includes(old)) throw new Error('server group loop not found')

const neu = `    const chartRule = payload?.chartRule === true
    const already = indexes.filter((i) => stock.records[i] && stock.records[i].groupLabel)
    if (already.length) throw bad('已标记过分组的行不能重复标记，请先清除分组')
    for (const index of indexes) {`

s = s.replace(old, neu)
writeFileSync(sp, s, 'utf8')
console.log('server duplicate group guard')

// 客户端：按钮禁用 + 提示
const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')

const oldBtn = `          selectedRows.length
            ? h('button', {
                className: 'pos-mini',
                onClick: async () => {
                  const existing = stock.records
                    .map((r) => String(r.groupLabel || '').trim())
                    .filter((x) => /^T\\d+$/.test(x))
                    .map((x) => Number(x.slice(1)))
                  const next = (existing.length ? Math.max.apply(null, existing) : 0) + 1
                  await onMarkGroup(stock.name, selectedRows, 'T' + next)
                  setSelectedRows([])
                }
              }, '标记为 T 组')
            : null,`

if (!c.includes(oldBtn)) throw new Error('mark button not found')

const newBtn = `          selectedRows.length
            ? (() => {
                const grouped = selectedRows.filter((i) => stock.records[i] && stock.records[i].groupLabel)
                return h('button', {
                  className: 'pos-mini',
                  disabled: grouped.length > 0,
                  title: grouped.length ? '选中的行里有已标记的分组，请先清除分组' : '',
                  onClick: async () => {
                    const existing = stock.records
                      .map((r) => String(r.groupLabel || '').trim())
                      .filter((x) => /^T\\d+$/.test(x))
                      .map((x) => Number(x.slice(1)))
                    const next = (existing.length ? Math.max.apply(null, existing) : 0) + 1
                    await onMarkGroup(stock.name, selectedRows, 'T' + next)
                    setSelectedRows([])
                  }
                }, grouped.length ? '含已标记行' : '标记为 T 组')
              })()
            : null,`

c = c.replace(oldBtn, newBtn)
writeFileSync(cp, c, 'utf8')
console.log('client mark button guard')
