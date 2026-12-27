import { readFileSync, writeFileSync } from 'node:fs'

// ---------------- 服务端 ----------------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

// 1) 允许在已有进行中轮时，从所选记录新建一轮
s = s.replace(
  "      if (dividend.waves.some((w) => w.status !== 'closed')) throw bad('这只股票已有一轮在进行中，先结束它或把记录归入本轮')\n",
  ''
)

// 2) 新动作：把记录移出轮次（回到未分轮次）
const anchor = '  setDividendPer10(state, payload) {'
if (!s.includes(anchor)) throw new Error('setDividendPer10 anchor missing')

const act = `  // 把记录移出所在轮次，回到「未分轮次」
  unassignRecords(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const indexes = Array.isArray(payload?.indexes)
      ? Array.from(new Set(payload.indexes.map((i) => Math.round(Number(i))).filter((i) => Number.isInteger(i) && i >= 0 && i < stock.records.length)))
      : []
    for (const index of indexes) {
      const record = stock.records[index]
      if (record && record.waveId) delete record.waveId
    }
    return state
  },

` + anchor

s = s.replace(anchor, act)

// 3) addTrade 自动归入「最新创建的进行中轮」
s = s.replace(
  "        const open = dividend.waves.find((w) => w.status !== 'closed')",
  "        const open = dividend.waves.filter((w) => w.status !== 'closed').slice(-1)[0]"
)
// 4) claimUnassignedRecords 归入最新进行中轮
s = s.replace(
  "    let wave = dividend.waves.find((w) => w.status !== 'closed')\n    if (!wave) {",
  "    let wave = dividend.waves.filter((w) => w.status !== 'closed').slice(-1)[0]\n    if (!wave) {"
)

writeFileSync(sp, s, 'utf8')
console.log('server waves: allow new round + unassign action')

// ---------------- 客户端 ----------------
const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')

// computeWaves 行带原记录索引
c = c.replace(
  "          return Object.assign({}, r, { fee, turnover, net })",
  "          return Object.assign({}, r, { fee, turnover, net, _index: (stock.records || []).indexOf(r) })"
)

// openWave 取最新一个进行中轮
c = c.replace(
  "        const openWave = waves.find((w) => !w.closed)",
  "        const openWave = waves.filter((w) => !w.closed).slice(-1)[0]"
)
c = c.replace(
  "      const selectedOpen = (selectedDiv.waves || []).find((w) => w.status !== 'closed')",
  "      const selectedOpen = (selectedDiv.waves || []).filter((w) => w.status !== 'closed').slice(-1)[0]"
)

// 顶部按钮文案区分
c = c.replace(
  "                        openWave ? '归入本轮' : '新建一轮并归入'),",
  "                        openWave ? '全部归入本轮' : '全部建成一轮'),"
)

// 移出本轮动作
c = c.replace(
  "      const claimUnassigned = async (name) => {",
  "      const unassignWaveRow = async (name, index) => {\n        if (index === undefined || index < 0) return\n        await act('unassignRecords', { name, indexes: [index] })\n      }\n      const claimUnassigned = async (name) => {"
)

// 明细表加「移出」列
c = c.replace(
  "                    h('th', null, '日期'), h('th', null, '方向'), h('th', null, '价格'),\n                    h('th', null, '数量'), h('th', null, '费用'), h('th', null, '净额')",
  "                    h('th', null, '日期'), h('th', null, '方向'), h('th', null, '价格'),\n                    h('th', null, '数量'), h('th', null, '费用'), h('th', null, '净额'), h('th', null, '操作')"
)
c = c.replace(
  "                    h('td', null, fmtAmount(r.fee)),\n                    h('td', null, fmtAmount(r.net))\n                  )))",
  "                    h('td', null, fmtAmount(r.fee)),\n                    h('td', null, fmtAmount(r.net)),\n                    h('td', null, h('button', { className: 'pos-link danger', onClick: () => unassignWaveRow(stock.name, r._index) }, '移出本轮'))\n                  )))"
)

// 底部：有进行中轮时提供「把所选新建一轮」
c = c.replace(
  `                          h('button', {
                            className: 'pos-mini',
                            disabled: busy || !selectedList.length,
                            onClick: () => assignSelectedUnassigned(stock.name, openWave)
                          }, openWave ? '把所选归入本轮' : '把所选建成一轮'),`,
  `                          h('button', {
                            className: 'pos-mini',
                            disabled: busy || !selectedList.length,
                            onClick: () => assignSelectedUnassigned(stock.name, openWave)
                          }, openWave ? '把所选归入本轮' : '把所选建成一轮'),
                          openWave
                            ? h('button', {
                                className: 'pos-mini',
                                disabled: busy || !selectedList.length,
                                title: '把选中的成交单独建成新的一轮（会同时存在两轮进行中）',
                                onClick: () => assignSelectedUnassigned(stock.name, null)
                              }, '把所选新建一轮')
                            : null,`
)

writeFileSync(cp, c, 'utf8')
console.log('client: move-out + new-round button patched')
