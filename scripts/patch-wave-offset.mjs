import { readFileSync, writeFileSync } from 'node:fs'

// ---------------- 服务端 ----------------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

// 1) 轮次保存「是否抵扣上轮未回本」开关（默认开）
s = s.replace(
  "      createdAt: str(item.createdAt).slice(0, 40)\n    })",
  "      offsetOpening: item.offsetOpening !== false,\n      createdAt: str(item.createdAt).slice(0, 40)\n    })"
)

// 2) 切换开关动作
const anchor = "  setDividendPer10(state, payload) {"
if (!s.includes(anchor)) throw new Error('anchor missing')
const act = `  setWaveOffset(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const dividend = ensureStockDividend(stock)
    const wave = dividend.waves.find((w) => w.id === str(payload?.id).trim())
    if (!wave) throw bad('找不到这一轮')
    wave.offsetOpening = payload?.on !== false
    return state
  },

` + anchor
s = s.replace(anchor, act)

writeFileSync(sp, s, 'utf8')
console.log('server wave offset option patched')

// ---------------- 客户端 ----------------
const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')

// 1) 现金盈利：可按开关决定是否扣上轮结转的未回本成本
const oldProfit = "        const cashProfit = Math.max(0, sellProceeds - totalBuyCost)"
if (!c.includes(oldProfit)) throw new Error('cashProfit formula not found')
c = c.replace(oldProfit, "        const offsetOpening = wave.offsetOpening !== false\n        const cashProfit = Math.max(0, sellProceeds - (offsetOpening ? totalBuyCost : buyCost))")

// 2) 去掉浮盈数量一行
c = c.replace(
  "              h('span', { style: { fontSize: 12 } }, '浮盈数量 ', h('b', null, fmtQty(wave.floatQty))),\n",
  ''
)

// 3) 加「盈亏抵扣」开关按钮（成交明细左边）
const oldActions = `            h('div', { className: 'pos-div-wave-actions' },
              wave.records.length
                ? h('button', {`
const newActions = `            h('div', { className: 'pos-div-wave-actions' },
              h('button', {
                className: 'pos-link',
                title: '本轮现金盈利是否扣除上一轮结转过来的未回本成本',
                onClick: () => act('setWaveOffset', { name: stock.name, id: wave.id, on: wave.offsetOpening === false })
              }, '盈亏抵扣：' + (wave.offsetOpening !== false ? '是' : '否')),
              wave.records.length
                ? h('button', {`

if (!c.includes(oldActions)) throw new Error('wave actions anchor not found')
c = c.replace(oldActions, newActions)

writeFileSync(cp, c, 'utf8')
console.log('client wave offset + remove floatQty done')
