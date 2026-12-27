/**
 * 分红账本：服务端波次/计划动作 + 客户端计算口径。
 * 运行：node test/dividend.test.mjs
 */
import http from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert'
import { apply } from '../index.js'

const dir = mkdtempSync(join(tmpdir(), 'positions-dividend-test-'))
const routes = []
const disposers = []
const ctx = {
  effect: (fn) => {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push(dispose)
  },
  logger: { info: () => {}, warn: () => {} },
  webServer: { register: (route) => { routes.push(route) } }
}

apply(ctx, { dataDir: dir })
const route = routes.find((r) => r.path === '/positions')
assert.ok(route, '应注册 /positions 路由')

const server = http.createServer((req, res) => {
  if (String(req.url || '').startsWith('/positions')) route.handler(req, res)
  else { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"ok":false}') }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port

const get = async (suffix = '/state') => (await fetch(base + '/positions' + suffix)).json()
const post = async (type, payload) => {
  const res = await fetch(base + '/positions/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type, payload })
  })
  return { status: res.status, body: await res.json() }
}
const stockOf = (state, name) => state.stocks.find((s) => s.name === name)

try {
  const first = await get()
  assert.ok(first.ok && first.state.dividend, 'state 应带分红年份范围')
  assert.strictEqual(first.state.dividend.yearStart, 2025)
  assert.strictEqual(first.state.dividend.yearEnd, 2033)

  // 历史成交先不归波；claimUnassignedRecords 建「历史波」。
  await post('addTrade', { name: '分红测试股', date: '2025-01-10', side: '买入', price: 10, qty: 2000 })
  let state = (await get()).state
  let stock = stockOf(state, '分红测试股')
  assert.strictEqual(stock.records[0].waveId, undefined, '未开波时不自动归波')
  assert.ok(stock.dividend && Array.isArray(stock.dividend.waves), '新股票应带空分红结构')

  let res = await post('claimUnassignedRecords', { name: '分红测试股' })
  assert.strictEqual(res.status, 200)
  stock = stockOf(res.body.state, '分红测试股')
  const wave1 = stock.dividend.waves[0]
  assert.strictEqual(wave1.status, 'open')
  assert.strictEqual(wave1.label, '历史波')
  assert.strictEqual(stock.records[0].waveId, wave1.id, '未分波成交归入历史波')

  // 开波后进行中的成交自动归入；卖出也要进同一波。
  res = await post('addTrade', { name: '分红测试股', date: '2025-06-01', side: '卖出', price: 11, qty: 1800 })
  assert.strictEqual(res.status, 200)
  stock = stockOf(res.body.state, '分红测试股')
  assert.strictEqual(stock.records.find((r) => r.side === '卖出').waveId, wave1.id)

  res = await post('closeWave', { name: '分红测试股', id: wave1.id, date: '2025-12-31' })
  assert.strictEqual(res.status, 200)
  stock = stockOf(res.body.state, '分红测试股')
  assert.strictEqual(stock.dividend.waves[0].status, 'closed')
  assert.strictEqual(stock.dividend.waves[0].endDate, '2025-12-31')
  assert.strictEqual(
    (await post('addTrade', { name: '分红测试股', date: '2025-07-01', side: '买入', price: 10, qty: 1, waveId: wave1.id })).status,
    400,
    '已结束的波次不能再直接记成交'
  )

  // 第二波：开始日之前的成交不归进去，开始日之后的和显式指定 waveId 的才归入。
  res = await post('addWave', { name: '分红测试股', date: '2026-01-05' })
  assert.strictEqual(res.status, 200)
  stock = stockOf(res.body.state, '分红测试股')
  const wave2 = stock.dividend.waves[1]
  assert.strictEqual(wave2.status, 'open')
  assert.strictEqual(wave2.label, '第2波')

  res = await post('addTrade', { name: '分红测试股', date: '2025-12-01', side: '买入', price: 9, qty: 100 })
  stock = stockOf(res.body.state, '分红测试股')
  assert.strictEqual(stock.records.find((r) => r.date === '2025-12-01').waveId, undefined, '早于波次开始日不自动归波')
  res = await post('claimUnassignedRecords', { name: '分红测试股' })
  stock = stockOf(res.body.state, '分红测试股')
  assert.strictEqual(
    stock.dividend.waves.find((w) => w.id === wave2.id).startDate,
    '2025-12-01',
    '早于开波日的未分波成交并入后，开波日应往前挪'
  )

  res = await post('addTrade', { name: '分红测试股', date: '2026-02-01', side: '买入', price: 12, qty: 100 })
  stock = stockOf(res.body.state, '分红测试股')
  assert.strictEqual(stock.records.find((r) => r.date === '2026-02-01').waveId, wave2.id, '进行中的成交自动归入当前波')

  res = await post('addTrade', { name: '分红测试股', date: '2025-12-02', side: '买入', price: 9.5, qty: 50, waveId: wave2.id })
  assert.strictEqual(res.status, 200)
  stock = stockOf(res.body.state, '分红测试股')
  assert.strictEqual(stock.records.find((r) => r.date === '2025-12-02').waveId, wave2.id, '显式 waveId 可归入')
  assert.strictEqual(
    (await post('closeWave', { name: '分红测试股', id: wave2.id, date: '2025-12-31' })).status,
    400,
    '结束日期不能早于这一波最后一笔成交日期'
  )

  // 每 10 股分红、按年手填、年份范围。
  res = await post('setDividendPer10', { name: '分红测试股', per10: 4 })
  assert.strictEqual(res.status, 200)
  res = await post('setDividendPlan', { name: '分红测试股', year: 2027, value: 600 })
  assert.strictEqual(res.status, 200)
  res = await post('setDividendPlan', { name: '分红测试股', year: 2027, value: '' })
  assert.strictEqual(res.status, 200)
  res = await post('setDividendAnnual', { name: '分红测试股', year: 2027, field: 'interest', value: 123.45 })
  assert.strictEqual(res.status, 200)
  res = await post('setDividendAnnual', { name: '分红测试股', year: 2027, field: 'tax', value: 23.45 })
  assert.strictEqual(res.status, 200)
  res = await post('setDividendAnnual', { name: '分红测试股', year: 2027, field: 'interest', value: '' })
  assert.strictEqual(res.status, 200)
  res = await post('setDividendRange', { yearStart: 2024, yearEnd: 2030 })
  assert.strictEqual(res.status, 200)
  stock = stockOf(res.body.state, '分红测试股')
  assert.strictEqual(stock.dividend.per10, 4)
  assert.strictEqual(stock.dividend.plan['2027'], undefined)
  assert.strictEqual(stock.dividend.annual['2027'].interest, undefined, '清空手填利息后应恢复自动')
  assert.strictEqual(stock.dividend.annual['2027'].tax, 23.45, '手填扣税应保存')
  assert.deepStrictEqual(res.body.state.dividend, { yearStart: 2024, yearEnd: 2030 })

  // 改名后分红配置跟着走；删除波次只解绑成交。
  res = await post('renameStock', { from: '分红测试股', to: '分红测试股2' })
  assert.strictEqual(res.status, 200)
  state = (await get()).state
  assert.ok(stockOf(state, '分红测试股2').dividend)
  assert.strictEqual(stockOf(state, '分红测试股2').dividend.annual['2027'].tax, 23.45, '改名后年度手填值应跟着走')
  res = await post('deleteWave', { name: '分红测试股2', id: wave2.id })
  assert.strictEqual(res.status, 200)
  const afterDelete = stockOf(res.body.state, '分红测试股2')
  assert.ok(afterDelete.records.filter((r) => r.waveId === wave2.id).length === 0, '删除波次后成交解绑')

  // 合并两只股票：源波次换成不冲突的 id，源成交的 waveId 跟着改。
  await post('addTrade', { name: '合并源', date: '2026-01-01', side: '买入', price: 5, qty: 100 })
  const sourceClaim = await post('claimUnassignedRecords', { name: '合并源' })
  const sourceWave = stockOf(sourceClaim.body.state, '合并源').dividend.waves[0]
  await post('closeWave', { name: '合并源', id: sourceWave.id, date: '2026-06-30' })
  await post('addTrade', { name: '合并目标', date: '2026-01-01', side: '买入', price: 6, qty: 100 })
  await post('claimUnassignedRecords', { name: '合并目标' })
  const merged = await post('mergeStocks', { from: '合并源', to: '合并目标' })
  assert.strictEqual(merged.status, 200)
  const mergedStock = stockOf(merged.body.state, '合并目标')
  const ids = mergedStock.dividend.waves.map((w) => w.id)
  assert.strictEqual(new Set(ids).size, ids.length, '合并后波次 id 不重复')
  for (const record of mergedStock.records) {
    assert.ok(!record.waveId || ids.includes(record.waveId), '合并后成交的 waveId 必须有效')
  }

  // 参数校验。
  assert.strictEqual((await post('addWave', { name: '合并目标' })).status, 400, '已有一波进行中不能再开')
  assert.strictEqual((await post('closeWave', { name: '合并目标', id: '不存在' })).status, 400)
  assert.strictEqual((await post('setDividendPer10', { name: '合并目标', per10: -1 })).status, 400)
  assert.strictEqual((await post('setDividendPlan', { name: '合并目标', year: 2026, value: -1 })).status, 400)
  assert.strictEqual((await post('setDividendAnnual', { name: '合并目标', year: 2026, field: 'tax', value: -1 })).status, 400)
  assert.strictEqual((await post('setDividendAnnual', { name: '合并目标', year: 2026, field: 'other', value: 1 })).status, 400)
  assert.strictEqual((await post('setDividendRange', { yearStart: 2035, yearEnd: 2020 })).status, 200, '范围反过来应自动纠正')

  // 历史成就可以按勾选拆分：先归两笔成一波，关掉后再把剩下的一笔归成下一波。
  for (const date of ['2025-01-01', '2025-02-01', '2025-03-01']) {
    await post('addTrade', { name: '拆分测试股', date, side: '买入', price: 10, qty: 100 })
  }
  res = await post('assignRecordsToWave', { name: '拆分测试股', indexes: [0, 1] })
  assert.strictEqual(res.status, 200)
  stock = stockOf(res.body.state, '拆分测试股')
  assert.strictEqual(stock.dividend.waves.length, 1)
  assert.strictEqual(stock.dividend.waves[0].startDate, '2025-01-01')
  assert.strictEqual(stock.records.filter((r) => r.waveId === stock.dividend.waves[0].id).length, 2)
  await post('closeWave', { name: '拆分测试股', id: stock.dividend.waves[0].id, date: '2025-06-30' })
  assert.strictEqual(
    (await post('addWave', { name: '拆分测试股', date: '2025-06-29' })).status,
    400,
    '开波日期不能早于上一波的结束日期'
  )
  res = await post('assignRecordsToWave', { name: '拆分测试股', indexes: [2] })
  assert.strictEqual(res.status, 200)
  stock = stockOf(res.body.state, '拆分测试股')
  assert.strictEqual(stock.dividend.waves.length, 2)
  assert.strictEqual(stock.dividend.waves[1].startDate, '2025-03-01')
  assert.strictEqual((await post('assignRecordsToWave', { name: '拆分测试股', indexes: [0] })).status, 400, '已归波的成交不能再归一次')

  res = await post('setDividendHidden', { name: '拆分测试股', hidden: true })
  assert.strictEqual(res.status, 200)
  assert.strictEqual(stockOf(res.body.state, '拆分测试股').dividend.hidden, true)
  res = await post('setDividendHidden', { name: '拆分测试股', hidden: false })
  assert.strictEqual(stockOf(res.body.state, '拆分测试股').dividend.hidden, false)
  await post('setDividendHidden', { name: '拆分测试股', hidden: true })
  await post('setDividendAnnual', { name: '分红测试股2', year: 2028, field: 'interest', value: 88.8 })

  // 数据互通导出/导入：波次、每 10 股分红、年份范围都要带上，不能在小程序格式里丢掉。
  const exported = await get('/export-json')
  assert.ok(exported.ok && exported.payload.dividend, '导出应带年份范围')
  const importRes = await fetch(base + '/positions/import-json', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: exported.payload })
  })
  const imported = await importRes.json()
  assert.strictEqual(importRes.status, 200)
  const importedStock = imported.state.stocks.find((s) => s.name === '分红测试股2')
  assert.ok(importedStock && importedStock.dividend && importedStock.dividend.waves.length >= 1, '导入后应保留波次')
  assert.ok(importedStock.records.some((r) => r.waveId), '导入后应保留 waveId')
  assert.strictEqual(importedStock.dividend.annual['2027'].tax, 23.45, '导入后应保留年度手填扣税')
  assert.strictEqual(importedStock.dividend.annual['2028'].interest, 88.8, '导入后应保留年度手填利息')
  assert.deepStrictEqual(imported.state.dividend, { yearStart: 2020, yearEnd: 2035 }, '导入后应保留年份范围')
  assert.strictEqual(imported.state.stocks.find((s) => s.name === '拆分测试股').dividend.hidden, true, '导入后应保留移除标记')

  console.log('OK 分红账本服务端：波次归属 / 截止 / 结转 / 计划 / 改名合并')
} finally {
  server.close()
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch { /* ignore */ }
  }
  rmSync(dir, { recursive: true, force: true })
}

/* ------------------------------------------------------------ 客户端口径 */

let factory = null
globalThis.window = {
  __ModuleLoader__: { load: (mod) => { factory = mod.factory } },
  confirm: () => true,
  prompt: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {},
  sessionStorage: { getItem: () => null, setItem: () => {} },
  localStorage: { getItem: () => null, setItem: () => {} },
  matchMedia: () => ({ matches: false, addEventListener: () => {} })
}
await import('../client.js')
assert.ok(factory, 'client.js 应注册 factory')

const hook = { states: [], effects: new Set(), cursor: 0 }
function useState(init) {
  const i = hook.cursor++
  if (!(i in hook.states)) hook.states[i] = typeof init === 'function' ? init() : init
  const set = (value) => { hook.states[i] = typeof value === 'function' ? value(hook.states[i]) : value }
  return [hook.states[i], set]
}
function useEffect(fn) {
  const i = hook.cursor++
  if (!hook.effects.has(i)) { hook.effects.add(i); fn() }
}
const React = {
  createElement: (type, props, ...children) => ({ type, props: Object.assign({}, props || {}, { children: children.flat(Infinity) }), children: children.flat(Infinity) }),
  useState,
  useEffect,
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value })
}
const mod = factory((id) => (id === 'react' ? React : {}))
const { computeWaves, waveYearMap, yearEndQty, dividendTaxByYear, DividendPage } = mod.__test
assert.ok(DividendPage, 'client.js 应导出 DividendPage')

const zeroRule = {
  id: 'zero', name: '零费',
  categories: [{ id: 'cat-zero', name: 'A股', commissionRate: 0, minCommission: 0, stampDutyRate: 0, transferFeeRate: 0, otherFixed: 0 }]
}
const buy = { date: '2025-01-10', side: '买入', price: 10, qty: 2000, waveId: 'w1' }
const sell11 = { date: '2025-06-01', side: '卖出', price: 11, qty: 1800, waveId: 'w1' }
const wave = { id: 'w1', label: '第1波', status: 'closed', startDate: '2025-01-10', endDate: '2025-12-31' }
let stock = { name: '建设银行', code: '601939', dividend: { per10: 4, plan: {}, waves: [wave] }, records: [buy, sell11] }
let waves = computeWaves(stock, zeroRule)
assert.strictEqual(waves[0].totalBuyCost, 20000)
assert.strictEqual(waves[0].sellProceeds, 19800)
assert.strictEqual(waves[0].remainingQty, 200)
assert.strictEqual(waves[0].unrecovered, 200)
assert.strictEqual(waves[0].floatQty, 180, '2000@10 卖 1800@11 → 浮盈 180 股')
assert.strictEqual(waves[0].cashProfit, 0)
assert.deepStrictEqual(waveYearMap(stock, zeroRule), { 2025: 180 })

stock = Object.assign({}, stock, { records: [buy, Object.assign({}, sell11, { price: 12 })] })
waves = computeWaves(stock, zeroRule)
assert.strictEqual(waves[0].unrecovered, 0)
assert.strictEqual(waves[0].floatQty, 200, '卖 1800@12 → 剩余 200 股全是浮盈')
assert.strictEqual(waves[0].cashProfit, 1600)

// 剩余股数和未回本成本结转到下一波，不会把已经赚到的股数再算一遍。
stock = Object.assign({}, stock, {
  records: [buy, sell11],
  dividend: { per10: 4, plan: {}, waves: [wave, { id: 'w2', label: '第2波', status: 'closed', startDate: '2026-01-01', endDate: '2026-12-31' }] }
})
waves = computeWaves(stock, zeroRule)
assert.strictEqual(waves[1].openingQty, 200)
assert.strictEqual(waves[1].openingCost, 200)
assert.strictEqual(waves[1].floatQty, 0, '空跑的第二波不重复产生浮盈')

const oversell = computeWaves({
  records: [
    { date: '2025-01-01', side: '买入', price: 10, qty: 100, waveId: 'w1' },
    { date: '2025-01-02', side: '卖出', price: 10, qty: 150, waveId: 'w1' }
  ],
  dividend: { per10: 0, plan: {}, waves: [wave] }
}, zeroRule)
assert.strictEqual(oversell[0].remainingQty, -50)
assert.strictEqual(oversell[0].oversold, true, '卖出超过买入应标记')
assert.strictEqual(oversell[0].floatQty, 0)

const fullLoss = computeWaves({
  records: [
    { date: '2025-01-01', side: '买入', price: 10, qty: 100, waveId: 'w1' },
    { date: '2025-01-02', side: '卖出', price: 8, qty: 100, waveId: 'w1' }
  ],
  dividend: {
    per10: 0, plan: {},
    waves: [
      { id: 'w1', label: '第1波', status: 'closed', startDate: '2025-01-01', endDate: '2025-01-31' },
      { id: 'w2', label: '第2波', status: 'open', startDate: '2025-02-01', endDate: '' }
    ]
  }
}, zeroRule)
assert.strictEqual(fullLoss[0].remainingQty, 0)
assert.strictEqual(fullLoss[0].unrecovered, 200, '清仓亏损留在本波')
assert.strictEqual(fullLoss[1].openingQty, 0)
assert.strictEqual(fullLoss[1].openingCost, 0, '清仓后不把亏损成本带到下一波')

assert.strictEqual(yearEndQty({ records: [buy, sell11] }, 2024), 0)
assert.strictEqual(yearEndQty({ records: [buy, sell11] }, 2025), 200)
assert.strictEqual(yearEndQty({ records: [buy, sell11, { date: '2026-03-01', side: '卖出', price: 12, qty: 50 }] }, 2025), 200)
assert.strictEqual(yearEndQty({ records: [buy, sell11, { date: '2026-03-01', side: '卖出', price: 12, qty: 50 }] }, 2026), 150)

// 红利税：持股 ≤30 天 20%，≤365 天 10%，超过 1 年 0。
const shortTax = dividendTaxByYear({ records: [
  { date: '2025-01-01', side: '买入', price: 10, qty: 1000 },
  { date: '2025-01-31', side: '卖出', price: 11, qty: 1000 }
] }, 0.4)
assert.ok(Math.abs(shortTax[2025] - 80) < 1e-9, '≤30 天按 20%')
const yearTax = dividendTaxByYear({ records: [
  { date: '2025-01-01', side: '买入', price: 10, qty: 1000 },
  { date: '2026-01-01', side: '卖出', price: 11, qty: 1000 }
] }, 0.4)
assert.ok(Math.abs(yearTax[2026] - 40) < 1e-9, '365 天按 10%')
const longTax = dividendTaxByYear({ records: [
  { date: '2025-01-01', side: '买入', price: 10, qty: 1000 },
  { date: '2026-01-02', side: '卖出', price: 11, qty: 1000 }
] }, 0.4)
assert.strictEqual(longTax[2026] || 0, 0, '超过 1 年 0')

// 渲染一次：确认页面能读状态、显示三块表和计算值。
const divState = {
  stocks: [{
    name: '建设银行', code: '601939', group: '', price: 11, dayPnl: 0, archived: false, order: 0, fields: {},
    dividend: { per10: 4, plan: {}, waves: [wave] },
    records: [
      { date: '2025-01-10', time: '', side: '买入', price: 10, qty: 2000, excluded: false, color: '', groupId: '', groupLabel: '', waveId: 'w1' },
      { date: '2025-06-01', time: '', side: '卖出', price: 11, qty: 1800, excluded: false, color: '', groupId: '', groupLabel: '', waveId: 'w1' }
    ]
  }],
  rows: [], theory: '', feeRate: 0.0003, ui: { colorSides: true, ledgerLimit: 50 }, groupOrder: [],
  charts: {}, columns: [], positionsFields: [], feeRules: [zeroRule], activeFeeRule: 'zero', vision: {},
  tags: [], activeTags: [], calc: {}, dividend: { yearStart: 2025, yearEnd: 2026 }
}
const previousFetch = globalThis.fetch
globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, state: divState }) })
const collect = (node, out = []) => {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) { node.forEach((n) => collect(n, out)); return out }
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (typeof node.type === 'function') return collect(node.type(node.props || {}), out)
  return collect(node.children, out)
}
const inputValues = (node, out = []) => {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { node.forEach((n) => inputValues(n, out)); return out }
  if (node.type === 'input') out.push(String(node.props && node.props.value))
  if (typeof node.type === 'function') return inputValues(node.type(node.props || {}), out)
  return inputValues(node.children, out)
}
const findInput = (node, predicate) => {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findInput(item, predicate)
      if (hit) return hit
    }
    return null
  }
  if (typeof node.type === 'function') return findInput(node.type(node.props || {}), predicate)
  if (node.type === 'input' && predicate(node.props || {})) return node
  return findInput(node.children, predicate)
}
try {
  hook.states = []; hook.effects = new Set(); hook.cursor = 0
  DividendPage({})
  await new Promise((resolve) => setTimeout(resolve, 10))
  hook.cursor = 0
  const tree = DividendPage({})
  const text = collect(tree).join('\n')
  const values = inputValues(tree)
  assert.ok(text.includes('波次账本'), '应显示波次账本')
  assert.ok(text.includes('实时持有表'), '应显示实时持有表')
  assert.ok(text.includes('年度汇总表'), '应显示年度汇总表')
  assert.ok(text.includes('卖出时扣税(元)'), '卖出时扣税字段应标出单位')
  assert.ok(text.includes('180'), '应显示浮盈数量 180')
  assert.ok(text.includes('72.00'), '预计分红收入 = 180 × 4 ÷ 10 = 72（显示 72.00）')
  assert.ok(values.includes('80.00'), '年度利息默认 = 200 股 × 0.4 = 80')
  assert.ok(values.includes('-72.00'), '卖出 1800 股在 2025-01-10→2025-06-01 卖出，按 10% 默认扣税 72')
  assert.ok(text.includes('现价 11.00'), '每10股预计分红输入框后应显示现价')
  console.log('OK 分红账本客户端：浮盈口径 / 结转 / 年末持股 / 红利税 / 页面渲染')
} finally {
  globalThis.fetch = previousFetch
}

// 年度汇总表：默认值可直接改，手填值显示为黄底，修改会调 setDividendAnnual 保存，清空恢复默认。
const annualState = JSON.parse(JSON.stringify(divState))
annualState.stocks[0].dividend.annual = { 2025: { interest: 90, tax: 100 } }
let annualCurrent = annualState
const annualActions = []
globalThis.fetch = async (url, options) => {
  if (String(url).includes('/action') && options && options.body) {
    const body = JSON.parse(options.body)
    annualActions.push(body)
    if (body.type === 'setDividendAnnual') {
      const next = JSON.parse(JSON.stringify(annualCurrent))
      const dividend = next.stocks[0].dividend
      const year = String(body.payload.year)
      dividend.annual = dividend.annual || {}
      dividend.annual[year] = dividend.annual[year] || {}
      if (body.payload.value === '') delete dividend.annual[year][body.payload.field]
      else dividend.annual[year][body.payload.field] = Number(body.payload.value)
      annualCurrent = next
    }
    return { ok: true, json: async () => ({ ok: true, state: annualCurrent }) }
  }
  return { ok: true, json: async () => ({ ok: true, state: annualCurrent }) }
}
try {
  hook.states = []; hook.effects = new Set(); hook.cursor = 0
  DividendPage({})
  await new Promise((resolve) => setTimeout(resolve, 10))
  hook.cursor = 0
  const annualTree = DividendPage({})
  const annualValues = inputValues(annualTree)
  const annualText = collect(annualTree).join('\n')
  assert.ok(annualValues.includes('90.00'), '手填利息应显示为 90.00')
  assert.ok(annualValues.includes('-100.00'), '手填扣税应显示为 -100.00')
  assert.ok(annualText.includes('90.00'), '利息合计应使用手填后的利息')
  assert.ok(annualText.includes('111.1%'), '扣税占比应使用手填后的扣税 ÷ 利息')
  const manualInterest = findInput(annualTree, (p) => p.value === '90.00' && String(p.className).includes('manual'))
  assert.ok(manualInterest, '手填利息输入框应标黄')

  const interestInput = findInput(annualTree, (p) => String(p.title || '').includes('按年末持股估算'))
  assert.ok(interestInput, '默认利息应可编辑')
  await interestInput.props.onBlur({ target: { value: '95' } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.ok(
    annualActions.some((a) => a.type === 'setDividendAnnual' && a.payload.field === 'interest' && a.payload.value === 95),
    '修改利息应保存手填值'
  )

  const taxInput = findInput(annualTree, (p) => String(p.title || '').includes('按先进先出估算'))
  assert.ok(taxInput, '默认扣税应可编辑')
  await taxInput.props.onBlur({ target: { value: '-120' } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.ok(
    annualActions.some((a) => a.type === 'setDividendAnnual' && a.payload.field === 'tax' && a.payload.value === 120),
    '修改扣税应保存为正数金额'
  )

  await manualInterest.props.onBlur({ target: { value: '' } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.ok(
    annualActions.some((a) => a.type === 'setDividendAnnual' && a.payload.field === 'interest' && a.payload.value === ''),
    '清空手填值应恢复默认'
  )
  console.log('OK 分红账本年度汇总表：默认值可改 / 手填保存 / 清空恢复')
} finally {
  globalThis.fetch = previousFetch
}

// 结束波次弹窗：点击卡片上的「结束本波」应打开带日期和结果的确认框。
function firstButton(node, label) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = firstButton(item, label)
      if (hit) return hit
    }
    return null
  }
  if (typeof node.type === 'function') return firstButton(node.type(node.props || {}), label)
  if (node.type === 'button' && collect(node).join('').includes(label)) return node
  return firstButton(node.children, label)
}

const openState = JSON.parse(JSON.stringify(divState))
openState.stocks[0].dividend.waves[0].status = 'open'
openState.stocks[0].dividend.waves[0].endDate = ''
globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, state: openState }) })
try {
  hook.states = []; hook.effects = new Set(); hook.cursor = 0
  DividendPage({})
  await new Promise((resolve) => setTimeout(resolve, 10))
  hook.cursor = 0
  let openTree = DividendPage({})
  const closeBtn = firstButton(openTree, '结束本波')
  assert.ok(closeBtn, '进行中的波次应有「结束本波」按钮')
  await closeBtn.props.onClick()
  hook.cursor = 0
  openTree = DividendPage({})
  const modalText = collect(openTree).join('\n')
  assert.ok(modalText.includes('结束日期'), '结束弹窗应能选结束日期')
  assert.ok(modalText.includes('结束本波'), '结束弹窗应有确认按钮')
  assert.ok(modalText.includes('浮盈数量'), '结束弹窗应预览本波浮盈数量')
  console.log('OK 分红账本弹窗：结束波次可选日期并预览结果')
} finally {
  globalThis.fetch = previousFetch
}

// 股票删除入口：可以只从分红账本移除（可恢复），也可以连同持仓一起删除。
const hiddenState = JSON.parse(JSON.stringify(divState))
hiddenState.stocks[0].dividend.hidden = true
globalThis.fetch = async (url) => {
  if (String(url).includes('/action')) return { ok: true, json: async () => ({ ok: true, state: hiddenState }) }
  return { ok: true, json: async () => ({ ok: true, state: divState }) }
}
try {
  hook.states = []; hook.effects = new Set(); hook.cursor = 0
  DividendPage({})
  await new Promise((resolve) => setTimeout(resolve, 10))
  hook.cursor = 0
  let deleteTree = DividendPage({})
  const deleteBtn = firstButton(deleteTree, '删除')
  assert.ok(deleteBtn, '每只股票卡片应有删除入口')
  await deleteBtn.props.onClick()
  hook.cursor = 0
  deleteTree = DividendPage({})
  const deleteModalText = collect(deleteTree).join('\n')
  assert.ok(deleteModalText.includes('仅从本页移除'), '删除弹窗应提供只从本页移除')
  assert.ok(deleteModalText.includes('连同持仓一起删除'), '删除弹窗应提供连同持仓删除')
  const hideBtn = firstButton(deleteTree, '仅从本页移除')
  assert.ok(hideBtn, '删除弹窗应有「仅从本页移除」按钮')
  await hideBtn.props.onClick()
  hook.cursor = 0
  deleteTree = DividendPage({})
  const hiddenText = collect(deleteTree).join('\n')
  assert.ok(hiddenText.includes('已从本页移除 1 只'), '移除后应出现在本页移除列表')
  assert.ok(hiddenText.includes('恢复 建设银行'), '移除后可恢复')
  console.log('OK 分红账本股票删除：仅从本页移除 / 连同持仓删除 / 恢复入口')
} finally {
  globalThis.fetch = previousFetch
}

function hasDisplayNone(node) {
  if (!node || typeof node !== 'object') return false
  if (Array.isArray(node)) return node.some(hasDisplayNone)
  if (node.props && node.props.style && node.props.style.display === 'none') return true
  if (typeof node.type === 'function') return hasDisplayNone(node.type(node.props || {}))
  return hasDisplayNone(node.children)
}

// 每个大模块（波次账本/实时持有表/年度汇总表）都能收起。
globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, state: divState }) })
try {
  hook.states = []; hook.effects = new Set(); hook.cursor = 0
  DividendPage({})
  await new Promise((resolve) => setTimeout(resolve, 10))
  hook.cursor = 0
  let collapseTree = DividendPage({})
  const collapseBtn = firstButton(collapseTree, '收起')
  assert.ok(collapseBtn, '大模块应有收起按钮')
  await collapseBtn.props.onClick()
  hook.cursor = 0
  collapseTree = DividendPage({})
  assert.ok(hasDisplayNone(collapseTree), '收起后模块内容应隐藏')
  console.log('OK 分红账本模块收起')
} finally {
  globalThis.fetch = previousFetch
}

console.log('\nDIVIDEND TEST PASS')
