/**
 * 理论库页面渲染冒烟测试（无 React / 无 DOM）
 *
 * 用最小 hook 运行时直接调用 TheoryPage，验证「策略卡 ↔ 交易日志」联动的
 * 关键输出与点击路径，避免改完客户端只靠肉眼看。
 *
 * 运行：node test/client.smoke.mjs
 */
import assert from 'node:assert'

/* ---------------------------------------------------------------- 假 React */

let factory = null
globalThis.window = {
  __ModuleLoader__: { load: (mod) => { factory = mod.factory } },
  confirm: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
  innerWidth: 1440,
  matchMedia: () => ({ matches: false, addEventListener: () => {} })
}
await import('../client.js')
assert.ok(factory, 'client.js 未调用 window.__ModuleLoader__.load')

const hook = { states: [], effects: new Set(), cursor: 0 }

function useState(init) {
  const i = hook.cursor++
  if (!(i in hook.states)) hook.states[i] = typeof init === 'function' ? init() : init
  const set = (v) => { hook.states[i] = typeof v === 'function' ? v(hook.states[i]) : v }
  return [hook.states[i], set]
}
function useEffect(fn) {
  const i = hook.cursor++
  if (!hook.effects.has(i)) { hook.effects.add(i); fn() }
}

const React = {
  createElement: (type, props, ...children) => {
    const kids = children.flat(Infinity)
    return { type, props: Object.assign({}, props || {}, { children: kids }), children: kids }
  },
  useState,
  useEffect,
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value })
}

/* ---------------------------------------------------------------- 假数据 */

const theory = {
  version: 3,
  items: [],
  values: {},
  inbox: [{ id: 'in-1', text: '别在涨停板上追高', tag: 'avoid', convertedTo: '', createdAt: '2026-12-03T10:00:00.000Z' }],
  standards: [
    { id: 'std-1', name: '均线多头', tag: '均线', kind: 'text', logic: 'MA5>MA20', output: '均线多头', content: '', note: '' },
    {
      id: 'std-band-vol', name: '量比档', kind: 'band',
      inputs: [{ key: 'vol', label: '量比', type: 'number' }],
      outputs: [{ key: 'band', label: '档位', type: 'enum', options: ['低', '中', '高'] }],
      engine: { mode: 'constant', thresholds: { low: 0.8, mid: 3 } }
    },
    {
      id: 'std-band-turn', name: '换手档', kind: 'band',
      inputs: [{ key: 'turn', label: '换手率', type: 'number' }, { key: 'industry', label: '行业', type: 'enum' }],
      outputs: [{ key: 'band', label: '档位', type: 'enum', options: ['低', '中', '高'] }],
      engine: {
        mode: 'industry', industryInput: 'industry',
        industries: [{ name: '银行', low: 1, mid: 3 }, { name: '默认', low: 3, mid: 7 }]
      }
    },
    {
      id: 'std-band-amp', name: '振幅档', kind: 'band',
      inputs: [{ key: 'amp', label: '振幅', type: 'number' }, { key: 'industry', label: '行业', type: 'enum' }],
      outputs: [{ key: 'band', label: '档位', type: 'enum', options: ['低', '中', '高'] }],
      engine: {
        mode: 'industry', industryInput: 'industry',
        industries: [{ name: '银行', low: 1, mid: 3 }, { name: '默认', low: 2, mid: 4 }]
      }
    },
    {
      id: 'std-27', name: '27组合评价', kind: 'combo',
      inputs: [
        { key: 'volBand', label: '量比档', type: 'standard', ref: 'std-band-vol', refOutput: 'band' },
        { key: 'turnBand', label: '换手档', type: 'standard', ref: 'std-band-turn', refOutput: 'band' },
        { key: 'ampBand', label: '振幅档', type: 'standard', ref: 'std-band-amp', refOutput: 'band' }
      ],
      outputs: [
        { key: 'id', label: '组合编号', type: 'number' },
        { key: 'meaning', label: '市场含义', type: 'text' }
      ],
      engine: { combos: [{ id: 4, vol: '低', turn: '中', amp: '低', meaning: '缩量横盘，方向不明', value: '⭐⭐ 等待', score: 2 }] }
    }
  ],
  cards: [{
    id: 'card-1', name: '缩量反抽', tag: '均线', action: 'sell', ifText: '缩量且跌破 MA5', thenText: '减仓一半', elseText: '持有观察',
    conditions: [{ field: 'f1', op: '>', value: '', refField: 'f2', refFactor: 1, fieldOffset: 1, refOffset: 2 }],
    entryGroups: [{
      logic: 'and',
      conditions: [{ field: 'f1', op: '>', value: '', refField: 'f2', refFactor: 1, fieldOffset: 1, refOffset: 2 }],
      steps: [
        { offset: 0, logic: 'and', conditions: [{ field: 'f1', op: '>', value: '', refField: 'f2', refFactor: 1, fieldOffset: 1, refOffset: 2 }] },
        { offset: 3, logic: 'and', conditions: [{ field: 'f2', op: '==', value: '大' }] }
      ]
    }]
  }],
  backtests: [{
    id: 'bt-1', at: '2026-12-16T14:36:00.000Z', mode: 'pair', cardId: 'card-1', cardName: '缩量反抽', holdDays: 15, entryMode: 'same', batchId: 'btg-test-1',
    datasetName: '板块强度', stockValue: '', stockField: '',
    summary: {
      trades: 3, signals: 3, entrySignals: 5, skippedByHolding: 2, wins: 2, winRate: 0.6667, avgReturn: 0.02, expectancy: 0.02,
      profitFactor: 1.8, payoff: 1.5, cumulativeReturn: 0.043, equityMaxDrawdown: 0.075, maxDrawdown: 0.035, best: 0.05, worst: -0.03, rows: 100
    },
    trades: [{
      openAt: '2026-12-16 14:30', openPrice: 10, closeAt: '2026-12-16 14:40', closePrice: 10.2,
      bars: 10, ret: 0.02, grossRet: 0.0201, reason: 'exit', exitGroup: 1, entryGroup: 1,
      maxDrawdown: 0.035,
      entryDetail: '入场情景 1（且）：最低 <= 均价线 × 1.005 且 最低 >= 均价线 × 0.995 且 收盘 > 均价线 × 1 且 收盘 >= 开盘 × 1 且 总手 > 量均20 × 1.2',
      reasonDetail: '出场：情景1（且）：收盘 >= 开盘 × 1.05'
    }],
    sample: []
  }],
  localTemplates: [{ id: 'local-0', name: '回踩拐头', description: '依赖均价线：最低不破黄线', desc: '', formula: '', steps: [{ op: 'pullback', vwap: '均价线', low: '最低', source: '收盘', open: '开盘', band: 0.002, pierce: 0, prior: 3, out: '回踩拐头' }] }],
  datasets: [{
    id: 'ds-1',
    name: '板块强度',
    note: '测试数据集',
    fields: [
      { key: 'f1', label: '市值', type: 'number', unit: '亿', options: [] },
      { key: 'f2', label: '强弱', type: 'enum', unit: '', options: ['大', '中', '小'] }
    ],
    rows: [{ id: 'row-1', date: '2026-12-01', values: { f1: 1200, f2: '大' }, tags: ['机构'], updatedAt: '' }],
    derived: [{ key: 'd1', label: '强弱判断', rules: [{ when: [{ key: 'f1', op: '>', value: 1000 }], output: '强' }], otherwise: '弱' }],
    createdAt: '',
    updatedAt: ''
  }, {
    id: 'ds-2',
    kind: 'eval27',
    standardId: 'std-27',
    name: '27组合评价',
    note: '',
    fields: [
      { key: 'f_stock', label: '股票', type: 'text', unit: '', options: [] },
      { key: 'f_industry', label: '行业', type: 'enum', unit: '', options: ['银行', '默认'] },
      { key: 'f_vol', label: '量比', type: 'number', unit: '', options: [] },
      { key: 'f_turn', label: '换手率', type: 'number', unit: '%', options: [] },
      { key: 'f_amp', label: '振幅', type: 'number', unit: '%', options: [] }
    ],
    derived: [],
    rows: [{
      id: 'row-e1',
      date: '2026-12-03',
      values: { f_stock: '示例银行', f_industry: '银行', f_vol: 0.5, f_turn: 2, f_amp: 1 },
      tags: [],
      updatedAt: ''
    }],
    createdAt: '',
    updatedAt: ''
  }],
  eval27: {
    volume: { low: 0.8, mid: 3 },
    industries: [
      { name: '银行', aliases: [], turnLow: 1, turnMid: 3, ampLow: 1, ampMid: 3 },
      { name: '默认', aliases: [], turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 4 }
    ],
    combos: [
      { id: 4, vol: '低', turn: '中', amp: '低', meaning: '缩量横盘，方向不明', value: '⭐⭐ 等待', score: 2 }
    ]
  },
  logs: [
    {
      id: 'log-1', date: '2026-12-01', symbol: '示例股票A', stage: '回踩期', cardId: 'card-1',
      entryReason: '缩量回踩未破 MA20', emotionBefore: '冷静', emotionAfter: '踏实',
      planned: true, deviation: '', pnl: 120, pnlRatio: 2.5, maxDrawdown: 0, review: ''
    },
    {
      id: 'log-2', date: '2026-12-02', symbol: '示例股票B', stage: '突破期', cardId: 'gone',
      entryReason: '追高', emotionBefore: 'FOMO', emotionAfter: '后悔',
      planned: false, deviation: '没等回踩', pnl: -80, pnlRatio: 0.6, maxDrawdown: 0, review: ''
    }
  ]
}

/* 大盘页 fixture（0.51.0） */
const marketDefaultConfig = {
  version: 'market-v1',
  updatedAt: '',
  benchmarks: [
    { id: 'sz399001', name: '深证成指', code: '399001', market: 'SZ', secid: '0.399001', tencent: 'sz399001', role: 'main', enabled: true, datasetId: 'ds-market-399001' },
    { id: 'sh000300', name: '沪深300', code: '000300', market: 'SH', secid: '1.000300', tencent: 'sh000300', role: 'aux', enabled: true, datasetId: 'ds-market-000300' },
    { id: 'sh000852', name: '中证1000', code: '000852', market: 'SH', secid: '1.000852', tencent: 'sh000852', role: 'ref', enabled: true, datasetId: 'ds-market-000852' }
  ],
  rules: {
    maShort: 20, maLong: 60, slopeLookback: 5,
    crash: { enabled: true, dayDropPct: -2.5, ret5Pct: -5 },
    auxWeak: { enabled: true },
    overheat: { enabled: true, ret20Pct: 10, ma20BiasPct: 8 },
    intraday: { enabled: false, dropPct: -1 }
  },
  levels: {
    3: { name: '进攻', positionCap: 1 },
    2: { name: '正常', positionCap: 0.6 },
    1: { name: '轻仓', positionCap: 0.25 },
    0: { name: '禁止做多', positionCap: 0 }
  },
  globalFilter: { enabled: false, levels: [3, 2] }
}
const marketChecks = [
  { key: 'closeAboveMa20', label: '收盘 > MA20', pass: true, actual: 35.71, target: 34.82 },
  { key: 'closeAboveMa60', label: '收盘 > MA60', pass: true, actual: 35.71, target: 34.1 },
  { key: 'ma20AboveMa60', label: 'MA20 > MA60', pass: true, actual: 34.82, target: 34.1 },
  { key: 'ma20Rising', label: 'MA20 向上', pass: true, actual: 34.82, target: 34.41 }
]
const marketModifiers = [
  { key: 'crashGuard', label: '急跌保护', enabled: true, hit: false, delta: 0, detail: '单日 -0.42%' },
  { key: 'auxWeak', label: '辅基准走弱', enabled: true, hit: false, delta: 0, detail: '收盘 41.00 ≥ MA60 39.00' },
  { key: 'overheat', label: '过热保护', enabled: true, hit: true, delta: -1, detail: '20 日涨幅 +10.8% ≥ +10%' },
  { key: 'intradayWeak', label: '分时确认', enabled: false, hit: false, delta: 0, detail: '已关闭' }
]
const marketEnvToday = {
  asOf: '2026-12-31', generatedAt: '2026-12-31T15:05:00+08:00', version: 'market-v1', configHash: 'abc123def456',
  close: 35.71, changePct: -0.42,
  level: 2, levelCode: 'L2', levelName: '正常', positionCap: 0.6, baseLevel: 3, score: 4,
  checks: marketChecks, modifiers: marketModifiers, tags: ['多头排列', '缩量'],
  reasons: ['基础分 4/4 → L3 进攻', '过热保护命中：20 日涨幅 +10.8% ≥ +10% → 降 1 档', '最终 L2 正常（仓位上限 60%）']
}
const marketFixture = {
  version: 'market-v1',
  configHash: 'abc123def456',
  warnings: [],
  config: JSON.parse(JSON.stringify(marketDefaultConfig)),
  benchmarks: [
    Object.assign({}, marketDefaultConfig.benchmarks[0], { status: { rows: 100, latestDate: '2026-12-31', datasetName: '大盘·深证成指·日线', datasetExists: true, hasData: true } }),
    Object.assign({}, marketDefaultConfig.benchmarks[1], { status: { rows: 100, latestDate: '2026-12-31', datasetName: '大盘·沪深300·日线', datasetExists: true, hasData: true } }),
    Object.assign({}, marketDefaultConfig.benchmarks[2], { status: { rows: 0, latestDate: '', datasetName: '', datasetExists: false, hasData: false } })
  ],
  current: marketEnvToday,
  history: [
    Object.assign({}, marketEnvToday, { asOf: '2026-12-30', date: '2026-12-30', level: 3, levelCode: 'L3', levelName: '进攻', positionCap: 1, close: 35.86, changePct: 1.2, tags: ['多头排列'], modifiers: [] }),
    Object.assign({}, marketEnvToday, { date: '2026-12-31' })
  ],
  cards: [
    { id: 'card-1', name: '缩量反抽', marketFilter: { mode: 'inherit', levels: [3, 2] }, effective: { active: false, levels: [3, 2, 1, 0], mode: 'inherit', source: 'off' }, allowedToday: true }
  ],
  datasets: [
    { id: 'ds-market-399001', name: '大盘·深证成指·日线', rowCount: 100, updatedAt: '' },
    { id: 'ds-1', name: '板块强度', rowCount: 1, updatedAt: '' }
  ],
  hasMain: true,
  mainBenchmarkId: 'sz399001'
}
const marketCalls = []

const calls = []
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url, opts })
  if (String(url).startsWith('/market/')) {
    if (String(url).startsWith('/market/state')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, market: marketFixture }) }
    }
    const mbody = JSON.parse(opts.body || '{}')
    marketCalls.push({ type: mbody.type, payload: mbody.payload || {} })
    if (mbody.type === 'saveMarketConfig') {
      marketFixture.config = JSON.parse(JSON.stringify(mbody.payload.config))
      marketFixture.configHash = 'changed-after-save'
      marketFixture.warnings = []
    }
    if (mbody.type === 'resetMarketConfig') {
      marketFixture.config = JSON.parse(JSON.stringify(marketDefaultConfig))
      marketFixture.configHash = 'abc123def456'
    }
    if (mbody.type === 'updateMarketBars') {
      const b = marketFixture.benchmarks.find((x) => x.id === mbody.payload.benchmarkId)
      if (b) b.status = { rows: 120, latestDate: '2027-01-05', datasetName: '大盘·深证成指·日线', datasetExists: true, hasData: true }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        market: marketFixture,
        update: { benchmarkId: mbody.payload.benchmarkId, name: '深证成指', rows: 120, added: 20, updated: 100, latestDate: '2027-01-05', source: '东方财富' }
      })
    }
  }
  if (opts.method === 'POST') {
    const body = JSON.parse(opts.body || '{}')
    if (body.type === 'saveDataset' && body.payload && body.payload.dataset) {
      const ds = body.payload.dataset
      theory.datasets = theory.datasets.filter((d) => d.id !== ds.id).concat([ds])
    }
    if (body.type === 'aiFieldChat') {
      theory.lastFieldChat = {
        at: '2026-12-17T00:00:00.000Z',
        reply: '好的，先给你一版草稿，你看看阈值要不要改。',
        draft: {
          name: '振幅测试', tag: '测试', kind: 'band',
          inputs: [{ key: 'amp', label: '振幅', type: 'number' }],
          outputs: [{ key: 'band', label: '振幅测试', type: 'enum', options: ['低', '中', '高'] }],
          engine: { mode: 'constant', thresholds: { low: 1, mid: 3 }, industries: [] },
          logic: '', content: '按振幅分档', note: ''
        },
        warning: ''
      }
    }
    if (body.type === 'updateBacktest' && Array.isArray(theory.backtests)) {
      const run = theory.backtests.find((x) => x.id === body.payload.id)
      if (run) run.stockValue = body.payload.stockValue
    }
    if (body.type === 'getTradeWindow') {
      theory.lastWindow = {
        runId: body.payload.runId, index: body.payload.index, entry: 1, exit: 2, before: 20, after: 12,
        vwapLabel: '均价线', labels: {}, at: '',
        bars: [
          { t: '2026-12-16 14:30', o: 10, h: 10.1, l: 9.95, c: 10.05, v: 100, rsi6: 50, rsi12: 50, dif: 0.01, dea: 0.02, hist: -0.01, vwap: 10, hit: false },
          { t: '2026-12-16 14:31', o: 10.05, h: 10.2, l: 10, c: 10.15, v: 120, rsi6: 60, rsi12: 55, dif: 0.02, dea: 0.02, hist: 0.002, vwap: 10.05, hit: true },
          { t: '2026-12-16 14:32', o: 10.15, h: 10.25, l: 10.05, c: 10.2, v: 130, rsi6: 70, rsi12: 60, dif: 0.03, dea: 0.02, hist: 0.006, vwap: 10.1, hit: false }
        ]
      }
    }
    if (body.type === 'previewStandard') {
      theory.lastFieldPreview = { ok: true, rows: 3, computed: 2, counts: { 低: 1, 高: 1 }, samples: [{ date: '2026-01-05', result: { band: '低' } }] }
    }
  }
  return { ok: true, status: 200, json: async () => ({ ok: true, theory }) }
}

/* ---------------------------------------------------------------- 渲染工具 */

const mod = factory((id) => (id === 'react' ? React : {}))
assert.ok(mod.__test && mod.__test.TheoryPage, 'client.js 需要导出 __test.TheoryPage')
const { TheoryPage, Page } = mod.__test

// 持仓页渲染回归：防止引用了不存在的变量导致整页空白
const positionsState = {
  stocks: [], ledger: [], groups: [], groupOrder: [],
  ui: { colorSides: true, ledgerLimit: 50 }, charts: {},
  columns: [
    { key: 'stock', label: '股票', builtin: true },
    { key: 'date', label: '日期', builtin: true },
    { key: 'side', label: '方向', builtin: true },
    { key: 'price', label: '价格', builtin: true },
    { key: 'qty', label: '数量', builtin: true },
    { key: 'note', label: '备注', builtin: true }
  ],
  feeRules: [{ id: 'f1', name: '默认', commission: 0.00025, minCommission: 5, stampTax: 0.0005, transferFee: 0.00001, dividendTax: 0.2 }],
  activeFeeRule: 'f1', vision: {}, stockTags: []
}
const realFetch = globalThis.fetch
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, state: positionsState }) })
let positionsError = null
try {
  hook.states = []; hook.effects = new Set(); hook.cursor = 0
  Page({})
  await new Promise((r) => setTimeout(r, 10))
  hook.cursor = 0
  Page({})
} catch (error) {
  positionsError = error
} finally {
  globalThis.fetch = realFetch
  hook.states = []; hook.effects = new Set(); hook.cursor = 0
}
if (positionsError && /is not defined/.test(String(positionsError.message))) throw positionsError

async function render() {
  hook.cursor = 0
  const tree = TheoryPage({})
  await new Promise((r) => setTimeout(r, 10))
  hook.cursor = 0
  return TheoryPage({})
}

function texts(node, out = []) {
  if (node === null || node === undefined || node === false || node === true) return out
  if (Array.isArray(node)) { for (const n of node) texts(n, out); return out }
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (typeof node.type === 'function') return texts(node.type(node.props || {}), out)
  return texts(node.children, out)
}

function walk(node, visit) {
  if (node === null || node === undefined || typeof node !== 'object') return
  if (Array.isArray(node)) { node.forEach((n) => walk(n, visit)); return }
  if (typeof node.type === 'function') { walk(node.type(node.props || {}), visit); return }
  visit(node)
  walk(node.children, visit)
}

function findButton(label) {
  let hit = null
  walk(tree, (n) => {
    if (hit || n.type !== 'button') return
    if (texts(n).join('').includes(label)) hit = n
  })
  return hit
}

function findNode(pred) {
  let hit = null
  walk(tree, (n) => { if (!hit && pred(n)) hit = n })
  return hit
}

function findButtonExact(label) {
  return findNode((n) => n.type === 'button' && texts(n).join('').trim() === label)
}

async function clickExact(label) {
  const btn = findButtonExact(label)
  assert.ok(btn, '找不到按钮：' + label)
  await btn.props.onClick()
  tree = await render()
}

function findButtonIn(node, label) {
  let hit = null
  walk(node, (n) => {
    if (hit || n.type !== 'button') return
    if (texts(n).join('').includes(label)) hit = n
  })
  return hit
}

async function click(label) {
  const btn = findButton(label)
  assert.ok(btn, '找不到按钮：' + label)
  await btn.props.onClick()
  tree = await render()
}

// 顶部大页签（持仓成本台 / 策略卡 / AI分析）与页面里的子页签可能重名，
// 点理论库子页签时按 pos-theory-tab 样式找，避免点到大页签。
function findTheoryTab(label) {
  return findNode((n) => n.type === 'button' &&
    String((n.props && n.props.className) || '').includes('pos-theory-tab') &&
    texts(n).join('').trim() === label)
}

async function clickTheoryTab(label) {
  const btn = findTheoryTab(label)
  assert.ok(btn, '找不到子页签：' + label)
  await btn.props.onClick()
  tree = await render()
}

async function clickCardHeader(name) {
  let hit = null
  walk(tree, (n) => {
    if (hit || n.type !== 'div' || !n.props.onClick) return
    const t = texts(n).join('')
    if (t.includes(name) && t.includes('验证')) hit = n
  })
  assert.ok(hit, '找不到策略卡头：' + name)
  hit.props.onClick()
  tree = await render()
}

/* ---------------------------------------------------------------- 断言 */

let tree = await render()
assert.ok(!findNode((n) => n.type === 'button' &&
  String((n.props && n.props.className) || '').includes('pos-tab') &&
  texts(n).join('').trim() === '分红账本'), '分红账本页签默认不展示')
await click('数据库')
let all = texts(tree).join('\n')
assert.ok(!findNode((n) => n.type === 'button' && texts(n).join('').trim() === '数据来源'), '数据库不应再有「数据来源」子页签')
assert.ok(!findNode((n) => n.type === 'button' && texts(n).join('').trim() === '数据表'), '数据库不应再有「数据表」子页签')
assert.ok(!findNode((n) => n.type === 'button' && texts(n).join('').trim() === '字段'), '「字段」子页签应已移除')
assert.ok(all.includes('数据文件夹'), '打开数据库应直接看到数据表内容')
assert.ok(all.includes('数据需求对话'), '数据需求对话应搬到数据表页顶部')
assert.ok(!all.includes('数据源对比'), '数据源对比应已删除')
assert.ok(all.indexOf('数据需求对话') < all.indexOf('取数提示'), '数据需求对话应在取数提示上面')

// 字段标准已挪进「处理规则」弹窗（默认收起，展开后能看到标准列表）
const rulesBtn = findButton('处理规则')
assert.ok(rulesBtn, '表行应有「处理规则」按钮')
await rulesBtn.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('① 补分钟时间') && all.includes('分钟号'), '① 补时间后面应有「分钟号」按钮')
assert.ok(all.includes('③ 本地字段') && all.includes('回踩拐头'), '③ 本地字段里应显示本机模板字段（展示方式和字段一样）')
assert.ok(!all.includes('本机模板') && !all.includes('日内四件套'), '不应再有「内置模板/本机模板」区块')
const localPill = findNode((n) => n.type === 'span' && String((n.props && n.props.className) || '').includes('pos-calc') && texts(n).join('').includes('回踩拐头'))
assert.ok(localPill && String(localPill.props.className).includes('primary'), '还没生成的本机字段应是蓝色（primary），和上面字段一样')
assert.ok(!all.includes('进阶'), '快速补列不应再有进阶行（已挪到 ①/③）')
// 字段释义：每个字段都有 类型/标签/版本/被引用/规则来源/最近更新/输入输出/规则摘要/规则明细
const avgPill = findNode((n) => n.type === 'span' && String((n.props && n.props.className) || '').includes('pos-calc') && texts(n).join('').includes('均价线'))
assert.ok(avgPill, '应有均价线字段')
const gearBtn = findButtonIn(avgPill, '⚙')
assert.ok(gearBtn, '字段应有 ⚙')
gearBtn.props.onClick({ stopPropagation() {} })
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('字段释义 · 均价线'), '应打开字段释义弹窗')
assert.ok(all.includes('字段维度'), '字段释义里应有字段维度区块')
assert.ok(all.includes('规则来源') && all.includes('输入字段') && all.includes('输出字段') && all.includes('规则摘要') && all.includes('规则明细'), '字段释义里应有全部维度')
const closeBtns = []
walk(tree, (n) => { if (n.type === 'button' && texts(n).join('').trim() === '关闭' && n.props && n.props.className === 'pos-btn') closeBtns.push(n) })
assert.ok(closeBtns.length >= 2, '应有字段释义弹窗的关闭按钮')
closeBtns[closeBtns.length - 1].props.onClick()
tree = await render()
// 本机模板的字段维度可编辑（保存回 local-templates.json）
const localPill2 = findNode((n) => n.type === 'span' && String((n.props && n.props.className) || '').includes('pos-calc') && texts(n).join('').includes('回踩拐头'))
assert.ok(localPill2, '应有回踩拐头药丸')
const localGear = findButtonIn(localPill2, '⚙')
assert.ok(localGear, '本机字段应有 ⚙')
localGear.props.onClick({ stopPropagation() {} })
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('字段释义 · 回踩拐头'), '应打开本机字段释义')
assert.ok(all.includes('字段维度（本机模板，可直接改）'), '本机模板维度应可直接改')
assert.ok(all.includes('保存本机模板') && all.includes('规则明细'), '应有保存本机模板与规则明细')
{
  const cbs2 = []
  walk(tree, (n) => { if (n.type === 'button' && texts(n).join('').trim() === '关闭' && n.props && n.props.className === 'pos-btn') cbs2.push(n) })
  cbs2[cbs2.length - 1].props.onClick()
  tree = await render()
  all = texts(tree).join('\n')
}
assert.ok(!all.includes('⑤ 字段标准'), '不应再有 ⑤ 字段标准区块')
assert.ok(all.includes('振幅档') && all.includes('量比档') && all.includes('27组合评价'), '字段标准应在 ③ 里显示为字段药丸')
await clickExact('关闭')

const gear = findNode((n) => n.type === 'button' && n.props && n.props.title === '联网设置')
assert.ok(gear, '应有联网设置按钮')
gear.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('理论页允许联网') && all.includes('持仓页允许联网'), '应有页面级联网设置')
assert.ok(all.includes('页签展示') && all.includes('是否展示，默认为否'), '应有页签展示设置及默认值')
await click('关闭')

// 策略卡已合并到回测页上半部分，原「策略卡」子页签删除
await clickTheoryTab('回测')
all = texts(tree).join('\n')
assert.ok(all.includes('缩量反抽'), '应显示策略卡名')
// 适用字段/标签已从列表移除（策略直接读数据集字段），不再断言标签展示
assert.ok(all.includes('回测验证') && all.includes('回测胜率') && all.includes('回测盈亏比'), '应有回测统计三列')
assert.ok(all.includes('交易验证') && all.includes('交易胜率') && all.includes('交易盈亏比'), '应有交易统计三列')
assert.ok(all.includes('1 次（3 笔）'), '回测验证应显示回测记录数与样本数')
assert.ok(all.includes('66.7%（2/3）'), '回测胜率应按回测样本汇总')
assert.ok(all.includes('1.50'), '回测盈亏比应来自回测的 payoff')
assert.ok(all.includes('1 次 · 最近 2026-12-01'), '交易验证应显示日志次数和最近日期')
assert.ok(all.includes('100%（1/1） · 按计划 100%'), '交易胜率应带分子分母和按计划比例')
assert.ok(all.includes('2.50'), '交易盈亏比应来自关联日志')
assert.ok(!all.includes('(已删除)'), '策略卡视图不应出现孤儿日志')
assert.ok(all.includes('卖出'), '策略卡应显示「卖出」状态标签')
assert.ok(!all.includes('策略卡统计'), '顶部重复的策略卡统计表应已删除（下方主表已有验证/胜率）')
console.log('FILTER DEBUG', all.split('\n').filter((l) => /全部|实盘策略|买入|卖出|空策略|等待/.test(l)).slice(0, 12).join(' || '))
  assert.ok(all.includes('全部 1') && all.includes('实盘策略 0') && all.includes('买入 0') && all.includes('卖出 1') && all.includes('空策略 0'), '应有按类型的筛选与数量')
const cardTab = findTheoryTab('回测')
assert.ok(String(cardTab.props.className).includes('pos-theory-tab'), '理论库页签应使用加大样式')
assert.ok(!findTheoryTab('策略卡'), '「策略卡」子页签应已删除')
assert.ok(findTheoryTab('灵感') && findTheoryTab('回测') && findTheoryTab('交易日志') && findTheoryTab('数据库'), '应只剩 4 个子页签')
console.log('OK 策略卡统计：回测 3 列 + 交易 3 列（回测 66.7% 2/3 / 1.50；交易 100% 1/1 / 2.50）')
console.log('OK 量化状态：卖出小点标签 + 全部/买入/卖出/等待 筛选')

// 状态筛选：没有买入卡时给出空态，再切回全部
await click('买入 0')
all = texts(tree).join('\n')
assert.ok(all.includes('这个状态下还没有策略卡'), '筛选空态应提示')
await click('买入 0')

// 策略卡编辑：条件字段分类 + 比较列也是字段下拉 + 勾全天联动
await clickExact('编辑')
{
  const optGroups = []
  walk(tree, (n) => { if (n.type === 'optgroup') optGroups.push(n) })
  const groupLabels = optGroups.map((g) => g.props.label)
  assert.ok(groupLabels.includes('同花顺原字段') && groupLabels.includes('快速补列') && groupLabels.includes('用户本地字段'),
    '条件字段应分为 同花顺原字段 / 快速补列 / 用户本地字段：' + groupLabels.join('、'))
  assert.ok(!groupLabels.some((l) => String(l).indexOf('表：') === 0), '不应再按表名分组')
  const ths = optGroups.find((g) => g.props.label === '同花顺原字段')
  const thsLabels = (ths.children || []).map((o) => texts(o).join('').trim())
  assert.deepStrictEqual(thsLabels, ['时间', '开盘', '最高', '最低', '收盘', '涨幅', '振幅', '总手', '金额', '换手%', '成交次数'],
    '同花顺原字段应按固定顺序')
  const quick = optGroups.find((g) => g.props.label === '快速补列')
  assert.ok((quick.children || []).some((o) => texts(o).join('').trim() === '量比'), '快速补列应含量比')
  assert.ok((quick.children || []).some((o) => texts(o).join('').trim() === '当日开盘价'), '快速补列应含当日开盘价')
  assert.ok((quick.children || []).some((o) => texts(o).join('').trim() === '日内开涨幅'), '快速补列应含日内开涨幅')
  const local = optGroups.find((g) => g.props.label === '用户本地字段')
  assert.ok((local.children || []).some((o) => texts(o).join('').trim() === '回踩拐头'), '用户本地字段应含回踩拐头')
  const dyn = optGroups.find((g) => g.props.label === '持仓计算类')
  assert.ok(dyn, '应有单独的「持仓计算类」分组')
  assert.ok(!groupLabels.includes('持仓动态'), '原「持仓动态」分组应改名')
  const dynLabels = (dyn.children || []).map((o) => texts(o).join('').trim())
  for (const name of ['现价', '成本价', '入场价', '持有根数', '持仓最高价', '最高浮盈', '回撤']) {
    assert.ok(dynLabels.includes(name), '持仓计算类应含：' + name)
  }
  assert.ok(!dynLabels.includes('日期') && !dynLabels.includes('股票'), '持仓计算类不应混入数据库「持仓」表的列')
  const refSelect = findNode((n) => n.type === 'select' &&
    (n.children || []).some((c) => c && c.type === 'option' && texts(c).join('').trim() === '比较列'))
  assert.ok(refSelect && (refSelect.children || []).some((c) => c && c.type === 'optgroup'), '比较列应是字段下拉')
  assert.ok(!texts(tree).join('\n').includes('改用固定值'), '右边不应再有切换固定值的按钮')
  assert.ok(texts(tree).join('\n').includes('固定值') && texts(tree).join('\n').includes('比较列'), '固定值和比较列应同时展示')
  const unitSelect = findNode((n) => n.type === 'select' && String((n.props && n.props.title) || '').includes('固定值单位'))
  assert.ok(unitSelect && (unitSelect.children || []).some((c) => texts(c).join('').trim() === '%'), '固定值应能选择单位')
  const slotInput = (label) => {
    const box = findNode((n) => n.type === 'label' && texts(n).join('').includes(label) &&
      (n.children || []).some((c) => c.type === 'input'))
    return box && (box.children || []).find((c) => c.type === 'input')
  }
  const allDay = slotInput('全天（9:30-15:00）')
  assert.ok(allDay, '应有全天勾选框')
  allDay.props.onChange()
  tree = await render()
  for (const label of ['早盘（9:35-10:30）', '上午（10:30-11:30）', '午后（13:00-14:30）', '尾盘（14:30-15:00）', '全天（9:30-15:00）']) {
    const input = slotInput(label)
    assert.ok(input && input.props.checked === true, '勾全天应自动勾上：' + label)
  }
  // 适用时间类别挪到适用时间周期后面同一行；说明小字收进「标题」后面的 ⓘ 弹窗
  const timeRow = findNode((n) => n.type === 'div' && Array.isArray(n.children) &&
    n.children.some((c) => c && c.type === 'strong' && texts(c).join('').trim() === '适用时间周期') &&
    n.children.some((c) => c && c.type === 'label' && texts(c).join('').includes('全天（9:30-15:00）')))
  assert.ok(timeRow, '适用时间类别应和适用时间周期排在同一行')
  const timeChildren = timeRow.children
  const periodIdx = timeChildren.findIndex((c) => c && c.type === 'strong' && texts(c).join('').trim() === '适用时间周期')
  const slotIdx = timeChildren.findIndex((c) => c && c.type === 'strong' && texts(c).join('').trim() === '适用时间类别')
  assert.ok(slotIdx > periodIdx, '适用时间类别应在适用时间周期后面')
  const editorText = texts(tree).join('\n')
  assert.ok(!editorText.includes('字段下拉里的「持仓计算类」'), '说明小字不应再直接铺在策略卡编辑器里')
  const helpBtn = findNode((n) => n.type === 'button' && texts(n).join('').trim() === 'ⓘ' &&
    String((n.props && n.props.title) || '').includes('策略卡填写说明'))
  assert.ok(helpBtn, '标题后面应有填写说明小图标 ⓘ')
  await helpBtn.props.onClick({ stopPropagation() {} })
  tree = await render()
  const helpText = texts(tree).join('\n')
  assert.ok(helpText.includes('字段下拉里的「持仓计算类」') && helpText.includes('一条条件 = 字段') && helpText.includes('「计算类」可直接写字段和数字的算式'),
    '点 ⓘ 应弹窗展示原来的说明文字')
  await clickExact('知道了')
  console.log('OK 策略卡字段分类：同花顺原字段固定顺序 / 快速补列 / 用户本地字段 / 比较列下拉 / 全天联动')
}
await clickExact('取消')

// 回测：选规则 + 选数据 + 流式说明
await clickTheoryTab('回测')
all = texts(tree).join('\n')
assert.ok(all.includes('开始回测'), '回测页应有开始回测')
assert.ok(!all.includes('回测指标（行=策略卡，列=股票）'), '回测指标默认应收起')
const metricsBtn = findNode((n) => n.type === 'button' && texts(n).join('').trim().startsWith('回测指标'))
assert.ok(metricsBtn, '应有小的「回测指标」展开按钮')
metricsBtn.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('回测指标（行=策略卡，列=股票）'), '点开按钮后应展示回测指标矩阵')
assert.ok(all.includes('格内顺序：期望值 · 盈利因子 · 最大回撤'), '展开后应有指标说明')
assert.ok(all.includes('2.00% · 1.80 · 3.50%'), '展开后矩阵单元格只显示三个值')
assert.ok(all.includes('流式读取'), '回测页应说明不会整表加载')
assert.ok(all.includes('数据范围'), '数据范围应有加粗标题')
assert.ok(all.includes('持有周期'), '数据范围上面应有加粗的持有周期标题')
assert.ok(findNode((n) => n.type === 'input' && n.props && n.props.placeholder === '自定义根数'),
  '持有周期应支持自定义输入')
assert.ok(findNode((n) => n.type === 'button' && texts(n).join('').trim() === '至清仓' &&
  String((n.props && n.props.title) || '').includes('每个持有周期各生成一条回测')), '持有周期第一个按钮应为至清仓')
const holdChip30 = findNode((n) => n.type === 'button' && texts(n).join('').trim() === '30 根' &&
  String((n.props && n.props.title) || '').includes('每个持有周期各生成一条回测'))
assert.ok(holdChip30, '持有周期应有多选按钮')
holdChip30.props.onClick()
tree = await render()
all = texts(tree).join('\n')
const holdChip30On = findNode((n) => n.type === 'button' && texts(n).join('').trim() === '30 根' &&
  String((n.props && n.props.title) || '').includes('每个持有周期各生成一条回测'))
assert.ok(String((holdChip30On.props && holdChip30On.props.className) || '').includes(' on'), '点击后持有周期应选中')
assert.ok(all.includes('开始测算（2 条）'), '多选持有周期后开始测算应显示条数')
const editHoldBtn = findNode((n) => n.type === 'button' && texts(n).join('').trim() === '编辑' &&
  String((n.props && n.props.title) || '').includes('编辑已选持有周期'))
assert.ok(editHoldBtn, '添加后面应有编辑持有周期按钮')
editHoldBtn.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('编辑持有周期') && all.includes('当前已选') && all.includes('快捷按钮'),
  '编辑弹窗应能管理已选和快捷按钮')
const holdRemove30 = findNode((n) => n.type === 'button' && texts(n).join('').trim() === '30 根 ×' &&
  String((n.props && n.props.title) || '') === '从当前选择移除')
assert.ok(holdRemove30, '编辑弹窗应能删除当前已选的 30 根')
holdRemove30.props.onClick()
tree = await render()
const holdChip30Off = findNode((n) => n.type === 'button' && texts(n).join('').trim() === '30 根' &&
  String((n.props && n.props.title) || '').includes('每个持有周期各生成一条回测'))
assert.ok(!String((holdChip30Off.props && holdChip30Off.props.className) || '').includes(' on'), '在编辑弹窗删除后应取消选中')
const presetDelete5 = findNode((n) => n.type === 'button' && texts(n).join('').trim() === '删除' &&
  String((n.props && n.props.title) || '') === '从快捷按钮删除 5 根')
assert.ok(presetDelete5, '编辑弹窗每个快捷按钮后应有红色删除')
presetDelete5.props.onClick()
tree = await render()
assert.ok(!findNode((n) => n.type === 'button' && texts(n).join('').trim() === '5 根' &&
  String((n.props && n.props.title) || '').includes('每个持有周期各生成一条回测')), '点红色删除后 5 根快捷按钮应从表单隐藏')
assert.ok(findNode((n) => n.type === 'button' && texts(n).join('').trim() === '恢复' &&
  String((n.props && n.props.title) || '') === '恢复快捷按钮 5 根'), '删除的快捷按钮应能在已隐藏区恢复')
await clickExact('恢复默认快捷按钮')
tree = await render()
assert.ok(findNode((n) => n.type === 'button' && texts(n).join('').trim() === '5 根' &&
  String((n.props && n.props.title) || '').includes('每个持有周期各生成一条回测')), '恢复默认后 5 根快捷按钮应回来')
await clickExact('完成')
tree = await render()
all = texts(tree).join('\n')
assert.ok(findNode((n) => n.type === 'strong' && texts(n).join('').trim() === '价格列'), '价格列应是加粗字段名')
assert.ok(findNode((n) => n.type === 'select' && (n.children || []).some((c) => c && c.type === 'option' && texts(c).join('').trim() === '选字段')),
  '价格列后面应有可选字段的下拉框')
assert.ok(!all.includes('卖信号'), '买信号/卖信号下拉框应已删除')
{
  // 费用按钮：在「新增」左边；券商/费率/滑点收进弹窗；股票类型留在表单、排在入场方式之后
  const feeBtn = findButtonExact('费用')
  assert.ok(feeBtn, '回测按钮行应有「费用」按钮')
  const pageText = texts(tree).join('\n')
  assert.ok(pageText.indexOf('下一根开盘买入') < pageText.indexOf('股票类型'), '股票类型应排在「下一根开盘买入」后面')
  const btnRow = findNode((n) => n.type === 'div' && Array.isArray(n.children) &&
    n.children.some((c) => c && c.type === 'button' && texts(c).join('').trim() === '费用') &&
    n.children.some((c) => c && c.type === 'button' && texts(c).join('').trim() === '新增'))
  assert.ok(btnRow, '费用按钮应和新增按钮在同一行')
  const rowLabels = btnRow.children.filter((c) => c && c.type === 'button').map((c) => texts(c).join('').trim())
  assert.ok(rowLabels.indexOf('费用') >= 0 && rowLabels.indexOf('费用') < rowLabels.indexOf('新增'), '费用按钮应排在「新增」左边')
  assert.ok(!findNode((n) => n.type === 'input' && n.props && n.props.placeholder === '券商名称（记录用）'),
    '券商/费率/滑点字段应收进「费用」弹窗，不再直接铺在表单里')
  await feeBtn.props.onClick()
  tree = await render()
  all = texts(tree).join('\n')
  for (const label of ['券商名称', '佣金率', '印花税(买)', '印花税(卖)', '过户费', '其他费率', '滑点']) {
    assert.ok(all.includes(label), '费用弹窗应包含：' + label)
  }
  assert.ok(findNode((n) => n.type === 'input' && n.props && n.props.placeholder === '券商名称（记录用）'), '费用弹窗应有券商名称字段')
  const feeTypeSelect = findNode((n) => n.type === 'select' &&
    (n.children || []).some((o) => o && o.type === 'option' && texts(o).join('').trim() === 'A股') &&
    (n.children || []).some((o) => o && o.type === 'option' && texts(o).join('').trim() === '港股'))
  assert.ok(feeTypeSelect, '表单里应有股票类型 A股/ETF/港股')
  feeTypeSelect.props.onChange({ target: { value: 'ETF' } })
  tree = await render()
  assert.strictEqual(String(findNode((n) => n.type === 'input' && String((n.props && n.props.title) || '').includes('买卖双边佣金率')).props.value), '0.00601', '切到 ETF 应自动带入 ETF 佣金率')
  assert.strictEqual(String(findNode((n) => n.type === 'input' && String((n.props && n.props.title) || '').includes('卖出印花税率')).props.value), '0', 'ETF 卖出印花税应为 0')
  findNode((n) => n.type === 'select' && (n.children || []).some((o) => o && o.type === 'option' && texts(o).join('').trim() === '港股')).props.onChange({ target: { value: 'A股' } })
  tree = await render()
  assert.strictEqual(String(findNode((n) => n.type === 'input' && String((n.props && n.props.title) || '').includes('买卖双边佣金率')).props.value), '0.025', '切回 A股应自动带入 A股佣金率')
  assert.strictEqual(String(findNode((n) => n.type === 'input' && String((n.props && n.props.title) || '').includes('卖出印花税率')).props.value), '0.05', 'A股卖出印花税应为 0.05')
  await clickExact('完成')
  assert.ok(!findNode((n) => n.type === 'input' && n.props && n.props.placeholder === '券商名称（记录用）'), '点完成后费用弹窗应关闭')
}
await click('历史回测')
all = texts(tree).join('\n')
for (const col of ['组 / 时间', '最大持有K线根数', '入场信号', '实际成交', '胜率', '期望值', '累计净收益率', '盈利因子', '盈亏比', '最大回撤', '累计最大回撤']) {
  assert.ok(all.includes(col), '历史测算表头应有：' + col)
}
assert.ok(all.includes('2.00%') && all.includes('1.80') && all.includes('3.50%'), '历史测算行应显示期望值/盈利因子/最大回撤')
assert.ok(all.includes('4.30%'), '历史测算行应显示累计净收益率')
assert.ok(all.includes('7.50%'), '历史测算行应显示累计最大回撤')
{
  const info = findNode((n) => n.type === 'button' && String((n.props && n.props.title) || '').includes('累计最大回撤'))
  assert.ok(info, '累计最大回撤字段后应有含义图标')
  info.props.onClick({ stopPropagation() {} })
  tree = await render()
  assert.ok(texts(tree).join('\n').includes('逐笔复利后的净值曲线'), '点击含义图标应显示累计最大回撤的定义')
}
assert.ok(all.includes('历史快照未保存'), '没有规则快照的旧回测应显示历史快照未保存')
theory.backtests[0].ruleSnapshot = {
  filters: [{ field: '市值', op: '>', value: '1000', valueUnit: '' }],
  entryGroups: [{ logic: 'and', conditions: [{ field: '强弱', op: '==', value: '大', valueUnit: '' }] }],
  exitGroups: [{ logic: 'and', conditions: [{ field: '市值', op: '>', value: '', refField: '强弱', refFactor: 1 }] }],
  stopConditions: [{ field: '持仓涨幅', op: '<', value: '-2', valueUnit: '%' }],
  noOvernight: true,
  exitLogic: 'and'
}
theory.backtests[0].ruleBaseSnapshot = JSON.parse(JSON.stringify(theory.backtests[0].ruleSnapshot))
theory.backtests[0].ruleBaseSnapshot.exitGroups[0].conditions.push({ field: '强弱', op: '!=', value: '小', valueUnit: '' })
theory.backtests[0].ruleDiff = { changed: ['exit:0:c:0'], removed: ['exit:0:c:1'] }
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('市值 > 1000') && all.includes('强弱 == 大') && all.includes('市值 > 强弱 × 1'),
  '有规则快照的历史行应直接显示具体规则文本')
assert.ok(all.includes('持仓涨幅 < -2%') && all.includes('当日结束'), '兜底列应显示兜底条件和当日结束')
assert.ok(findNode((n) => n.type === 'div' && n.props && n.props.style && n.props.style.flexWrap === 'nowrap' && texts(n).join('').includes('市值 > 强弱 × 1')),
  '同一情景里的小条件应横向排列')
assert.ok(findNode((n) => n.type === 'span' && String((n.props && n.props.className) || '').includes('pos-rule-changed') && texts(n).join('').includes('市值 > 强弱 × 1')),
  '编辑后改动的条件应高亮')
assert.ok(findNode((n) => n.type === 'span' && String((n.props && n.props.className) || '').includes('pos-rule-deleted') && texts(n).join('').includes('已删：强弱 != 小')),
  '编辑后删掉的条件应以删除态显示')
assert.ok(!findNode((n) => n.type === 'button' && String((n.props && n.props.title) || '').includes('编辑这条回测的过滤')),
  '规则列里的旧编辑按钮应删除')
const histRuleEditBtn = findNode((n) => n.type === 'button' && String((n.props && n.props.title) || '').includes('编辑这次回测保存的临时策略卡'))
assert.ok(histRuleEditBtn, '历史测算行的操作列应有编辑策略卡按钮')
histRuleEditBtn.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('编辑临时策略卡'), '点击编辑按钮应打开临时策略卡编辑框')
assert.ok(findButtonExact('重算本条') && findButtonExact('重算本组'), '规则编辑框应能选择重算本条或本组')
assert.ok(findButtonExact('写回原策略卡'), '规则编辑框应能写回原策略卡')
await findButtonExact('写回原策略卡').props.onClick()
tree = await render()
const saveRuleCardCalls = calls.filter((c) => String(c.url).includes('/theory/action') && String((c.opts && c.opts.body) || '').includes('"type":"saveCard"'))
assert.ok(saveRuleCardCalls.length, '写回原策略卡应发 saveCard')
const saveRuleCardBody = JSON.parse(String(saveRuleCardCalls[saveRuleCardCalls.length - 1].opts.body))
assert.strictEqual(saveRuleCardBody.payload.card.filters[0].field, '市值', '写回策略卡应携带编辑后的过滤条件')
assert.ok(findButtonExact('导出'), '历史测算行应在删除前有导出按钮')
const histGroupFilter = findNode((n) => n.type === 'select' && (n.children || []).some((o) => texts(o).join('').trim() === '全部组'))
assert.ok(histGroupFilter, '历史测算应有回测组筛选')
assert.ok((histGroupFilter.children || []).some((o) => o.props && String(o.props.value) === 'btg-test-1'), '回测组筛选应列出本组')
assert.ok(all.includes('（1 条）'), '回测组选项应显示条数')
histGroupFilter.props.onChange({ target: { value: '__none__' } })
tree = await render()
assert.ok(!findNode((n) => n.type === 'button' && texts(n).join('').trim() === '查看详情'), '筛选到不存在/空组时应隐藏历史行')
await clickExact('清除筛选')
tree = await render()
const histDataFilter = findNode((n) => n.type === 'select' && (n.children || []).some((o) => texts(o).join('').trim() === '全部数据表'))
assert.ok(histDataFilter, '历史测算应有数据表筛选下拉框')
histDataFilter.props.onChange({ target: { value: '不存在的数据表' } })
tree = await render()
assert.ok(!findNode((n) => n.type === 'button' && texts(n).join('').trim() === '查看详情'), '筛选到不存在的数据表时应隐藏历史行')
await clickExact('清除筛选')
tree = await render()
const histHoldFilterInput = findNode((n) => n.type === 'input' && n.props && String(n.props.placeholder || '').includes('可输入持有根数'))
assert.ok(histHoldFilterInput, '历史测算应有持有根数筛选输入框')
histHoldFilterInput.props.onChange({ target: { value: '240' } })
tree = await render()
assert.ok(!findNode((n) => n.type === 'button' && texts(n).join('').trim() === '查看详情'), '筛选到不存在的持有根数时应隐藏历史行')
await clickExact('清除筛选')
tree = await render()
const histRow = findNode((n) => n.type === 'tr' && (n.children || []).some((td) => texts(td).join('').trim() === '15 根'))
assert.ok(histRow, '导出按钮应在这一行里')
{
  const opText = (histRow.children || []).map((td) => texts(td).join('')).find((t) => t.includes('查看详情'))
  assert.ok(opText && opText.includes('编辑策略卡') && opText.indexOf('编辑策略卡') < opText.indexOf('导出'),
    '编辑策略卡应在每一行操作列、导出前面')
}
assert.ok((histRow.children || []).some((td) => texts(td).join('').trim() === '15 根'), '历史测算行应在入场信号前显示用户设置的最大持有K线根数')
const histHead = findNode((n) => n.type === 'tr' && (n.children || []).some((th) => texts(th).join('').trim() === '最大持有K线根数'))
const histHeads = (histHead && histHead.children ? histHead.children : []).map((th) => texts(th).join('').trim())
assert.ok(histHeads.indexOf('最大持有K线根数') === histHeads.indexOf('入场信号') - 1, '最大持有K线根数应在入场信号前面一列')
assert.ok(histHeads.indexOf('实际成交') === histHeads.indexOf('入场信号') + 1, '入场信号后应紧跟实际成交')
assert.ok(histHeads.indexOf('组 / 时间') === 0, '组和时间应合并成第一列')
assert.ok(!histHeads.includes('策略卡') && !histHeads.includes('样本'), '历史测算表头不应再有策略卡和样本列')
assert.ok(texts(histRow.children[4]).join('').trim() === '5' && texts(histRow.children[5]).join('').trim() === '3',
  '历史测算行应分别显示入场信号数和实际成交数')
const groupHeaderRow = findNode((n) => n.type === 'tr' && texts(n).join('').includes('（1 条）') && texts(n).join('').includes('▾'))
assert.ok(groupHeaderRow, '历史测算应有可展开的回测组标题行')
assert.ok(Number(groupHeaderRow.children[0].props.style.fontWeight) === 700, '组标题应加粗')
assert.ok(groupHeaderRow.props.style.background !== histRow.props.style.background, '组行颜色应比组内结果行深')
assert.ok(texts(groupHeaderRow).join('').includes('全部') && texts(groupHeaderRow).join('').includes('板块强度'),
  '组标题行应显示股票和数据表')
assert.ok(!texts(groupHeaderRow).join('').includes('2.00%'), '组标题行不应汇总数字指标')
for (const label of ['查看详情', '套用参数', '编辑策略卡', '导出', '删除']) {
  assert.ok(texts(groupHeaderRow).join('').includes(label), '组标题行应有操作：' + label)
}
groupHeaderRow.props.onClick()
tree = await render()
assert.ok(!findNode((n) => n.type === 'tr' && (n.children || []).some((td) => texts(td).join('').trim() === '15 根')), '点击组标题后应折叠组内结果')
assert.ok(findNode((n) => n.type === 'tr' && texts(n).join('').includes('（1 条）') && texts(n).join('').includes('▸')), '折叠后组标题行应保留并显示收起箭头')
findNode((n) => n.type === 'tr' && texts(n).join('').includes('（1 条）') && texts(n).join('').includes('▸')).props.onClick()
tree = await render()
assert.ok(findNode((n) => n.type === 'tr' && (n.children || []).some((td) => texts(td).join('').trim() === '15 根')), '再点组标题应展开组内结果')
const histModal = findNode((n) => n.type === 'div' && n.props && String(n.props.className || '').split(' ').includes('pos-modal') && String(n.props.className || '').includes('resizable'))
assert.ok(histModal && histModal.props.style && histModal.props.style.maxWidth === 1760, '历史测算弹窗应加宽到能放下全部操作和规则列')
assert.ok(findNode((n) => n.type === 'div' && n.props && n.props.className === 'pos-resize-handle'), '历史测算弹窗右下角应有拖拽调整大小的标识')
const stockSpan = findNode((n) => n.type === 'span' && n.props && n.props.title === '点击修改股票名称')
assert.ok(stockSpan, '历史行股票名称应可点击修改')
stockSpan.props.onClick()
tree = await render()
let stockInput = findNode((n) => n.type === 'input' && n.props && n.props.placeholder === '全部')
assert.ok(stockInput, '点股票名称后应变成输入框')
stockInput.props.onChange({ target: { value: '三花智控' } })
tree = await render()
stockInput = findNode((n) => n.type === 'input' && n.props && n.props.placeholder === '全部')
await stockInput.props.onBlur()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('三花智控'), '改完股票名称后历史行应显示新名称')
await clickExact('查看详情')
all = texts(tree).join('\n')
assert.ok(!all.includes('交易 3 笔'), '测算详情红框里的交易笔数/胜率/平均收益应已删除')
assert.ok(all.includes('入场信号 5 次') && all.includes('实际成交 3 笔') && all.includes('因持仓跳过 2 次'),
  '测算详情应显示入场信号 / 实际成交 / 持仓跳过次数')
assert.ok(all.includes('成交 信号当根收盘'), '测算详情应显示本次使用的入场成交方式')
assert.ok(all.includes('期望值 2.00%') && all.includes('盈利因子 1.80') && all.includes('盈亏比 1.50') && all.includes('最大回撤 3.50%'),
  '测算详情外层应显示期望值/盈利因子/盈亏比/最大回撤')
assert.ok(all.includes('累计净收益率 4.30%'), '测算详情外层应显示累计净收益率')
assert.ok(all.includes('累计最大回撤 7.50%'), '测算详情外层应显示累计最大回撤')
assert.ok(!all.includes('整体最大回撤') && all.includes('本笔最大回撤'), '测算详情外层最大回撤应是单笔口径，并与本笔最大回撤列区分')
assert.ok(all.includes('3.50%'), '明细行应在收益后面显示该笔最大回撤')
assert.ok(findNode((n) => n.type === 'table' && n.props && n.props.style && n.props.style.tableLayout === 'fixed'),
  '开仓平仓明细表应固定列宽，长入场条件换行而不是把后面列顶出去')
assert.ok(findNode((n) => n.type === 'td' && n.props && n.props.style && n.props.style.whiteSpace === 'normal'),
  '入场情景/离场原因单元格应允许换行')
assert.ok(findButtonExact('导出表格（CSV）'), '测算详情应有导出表格（CSV）按钮')
{
  const head = findNode((n) => n.type === 'div' && n.props && n.props.className === 'pos-modal-head')
  const headText = head ? texts(head).join('') : ''
  assert.ok(headText.includes('导出表格（CSV）') && headText.includes('返回列表') &&
    headText.indexOf('导出表格（CSV）') < headText.indexOf('返回列表'), '导出表格（CSV）应放在返回列表左边')
}
assert.ok(!all.includes('配对交易明细') && !all.includes('情景组合统计（入场情景 → 离场）'), '配对明细说明和情景组合统计说明应删除')
assert.ok(all.includes('笔数（实际成交3笔）'), '组合统计表头应在笔数后显示实际成交笔数')
{
  const seeK = findNode((n) => n.type === 'button' && texts(n).join('').trim() === '看K线')
  assert.ok(seeK, '交易明细行应有「看K线」按钮')
  await seeK.props.onClick()
  tree = await render()
  all = texts(tree).join('\n')
  assert.ok(all.includes('K 线 · 第 1 笔'), '点「看K线」后应正常渲染K线窗口（不能白屏）')
  assert.ok(all.includes('成交量') && all.includes('RSI6 / RSI12') && all.includes('MACD(12,26,9)'),
    '看K线窗口应包含成交量 / RSI / MACD 副图')
  assert.ok(all.includes('收起'), '看K线窗口应有收起按钮')
}
{
  const sortButtons = []
  walk(tree, (n) => {
    if (n.type === 'button' && /按「.+」排序/.test(String((n.props && n.props.title) || ''))) sortButtons.push(n)
  })
  assert.strictEqual(sortButtons.length, 6, '测算详情应从开仓到收益的 6 个字段都可排序')
  const retSort = sortButtons.find((n) => String(n.props.title || '').includes('按「收益」排序'))
  retSort.props.onClick()
  tree = await render()
  const retSortAsc = findNode((n) => n.type === 'button' && String((n.props && n.props.title) || '').includes('按「收益」排序'))
  assert.ok(texts(retSortAsc).join('').includes('▲'), '点击收益表头后应显示升序标记')
}
{
  const backBtns = []
  walk(tree, (n) => { if (n.type === 'button' && texts(n).join('').trim() === '返回列表') backBtns.push(n) })
  assert.strictEqual(backBtns.length, 1, '测算详情只保留顶部一个「返回列表」，底部那个应删除')
}
await clickExact('返回列表')
await clickExact('关闭')
console.log('OK 回测页：规则 + 数据 + 流式读取说明')

// 灵感：新分类「避雷」可显示、可提交
await click('灵感')
all = texts(tree).join('\n')
assert.ok(all.includes('避雷'), '灵感应支持避雷分类')
assert.ok(all.includes('别在涨停板上追高'), '避雷条目应渲染')
console.log('OK 灵感：避雷分类显示')

// 数据库：数据集 / 字段（含单位、单选）/ 派生判断列 / CSV 导入 / 保存
await click('数据库')
all = texts(tree).join('\n')
assert.ok(all.includes('数据需求对话'), '数据库页顶部应有 AI 数据对话')
assert.ok(!all.includes('数据源对比'), '数据源对比应已删除')
assert.ok(all.includes('数据位置：'), '数据表应以一行小字显示数据位置')
assert.ok(all.indexOf('文件（数据文件夹）') < all.indexOf('数据位置：'), '「数据位置」应在「文件（数据文件夹）」这一行的右边')
assert.ok(!all.includes('扫描后点「导入」建表'), '文件行右边那句旧提示应删除')
assert.ok(all.indexOf('取数提示') < all.indexOf('文件（数据文件夹）'), '取数提示应在文件区上面')
assert.ok(all.indexOf('文件夹里没有待导入的文件') < all.indexOf('导入后原文件会留在数据文件夹'), '导入说明应排在待导入提示后面')
const chatInput = findNode((n) => n.type === 'input' && String(n.props.placeholder || '').includes('我想要全市场股票的上市日期'))
assert.ok(chatInput, '对话输入框的 placeholder 应是那句示例')
assert.ok(!all.includes('例如：我想要全市场股票的上市日期、名称、所属行业，每周更新一次；帮我想怎么弄。\n'), '空态示例行不应再单独显示')
assert.ok(all.includes('API接口'), '应有 API 接口入口')
assert.ok(!all.includes('打开文件夹'), '不应再有「打开文件夹」')
assert.ok(!all.includes('股票档案'), '不应再有股票档案模板按钮')
assert.ok(all.includes('字段字典'), '数据库应新增自动生成的字段字典表')
assert.ok(all.indexOf('字段字典') < all.indexOf('板块强度'), '字段字典应排在普通表前面')
const dictRow = findNode((n) => n.props && typeof n.props.onClick === 'function' && String(n.props.className || '').includes('pos-card') && texts(n).join('').includes('字段字典'))
assert.ok(dictRow, '字段字典应是可点击的数据库表行')
dictRow.props.onClick()
tree = await render()
all = texts(tree).join('\n')
for (const col of ['来源', '字段名', '类型', '标签', '版本', '规则来源', '释义', '公式 / 口径', '输入字段', '规则摘要', '规则明细', '出现表']) {
  assert.ok(all.includes(col), '字段字典应有列：' + col)
}
for (const src of ['同花顺原字段', '快速补列', '持仓计算类', '本地字段·本机模板', '本地字段·字段标准']) {
  assert.ok(all.includes(src), '字段字典应能区分来源：' + src)
}
assert.ok(all.includes('回踩拐头') && all.includes('收盘'), '字段字典应包含本地字段与同花顺字段')
assert.ok(!all.includes('保存数据集'), '字段字典应是只读的（没有保存/编辑按钮）')
const dictRow2 = findNode((n) => n.props && typeof n.props.onClick === 'function' && String(n.props.className || '').includes('pos-card') && texts(n).join('').includes('字段字典'))
dictRow2.props.onClick()
tree = await render()
const dsRow = findNode((n) => n.props && typeof n.props.onClick === 'function' && texts(n).join('').includes('板块强度'))
assert.ok(dsRow, '数据集应以可点击行显示')
dsRow.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('市值（亿）'), '数值字段表头应带单位')
assert.ok(all.includes('强弱'), '单选字段应显示')
assert.ok(all.includes('强弱判断（判断）'), '派生判断列应出现在表头')
assert.ok(all.includes('共 1 行'), '应显示行数')

// CSV 粘贴导入：表头对字段名，日期列写「日期」
await click('粘贴导入')
const area = findNode((n) => n.type === 'textarea' && String(n.props.placeholder || '').includes('日期'))
assert.ok(area, '应打开粘贴导入框')
area.props.onChange({ target: { value: '日期\t市值\t强弱\n2026-12-03\t900\t小' } })
tree = await render()
await click('解析并追加')
all = texts(tree).join('\n')
assert.ok(all.includes('共 2 行'), '导入后应追加一行')

await click('保存数据集')
const dsPost = calls.filter((c) => String(c.url).includes('/theory/action') && c.opts && c.opts.method === 'POST' && String(c.opts.body).includes('saveDataset'))
assert.ok(dsPost.length, '应发出 saveDataset 请求')
const dsBody = JSON.parse(dsPost[dsPost.length - 1].opts.body)
assert.strictEqual(dsBody.payload.dataset.id, 'ds-1')
assert.strictEqual(dsBody.payload.dataset.fields.length, 2)
assert.strictEqual(dsBody.payload.dataset.derived.length, 1, '判断列应一起提交')
assert.strictEqual(dsBody.payload.dataset.rows.length, 2, '应提交完整草稿（含导入行）')
assert.ok(dsBody.payload.dataset.rows.some((r) => r.date === '2026-12-03'), '导入行应保留日期')
console.log('OK 数据库：字段 / 判断列 / as-of 日期 / CSV 导入 / 保存整表')

// 27 组合评价：数据页只放数据（规则已挪到字段）
const evalRow = findNode((n) => n.props && typeof n.props.onClick === 'function' && String(n.props.className || '').includes('pos-card') && texts(n).join('').includes('27组合评价'))
assert.ok(evalRow, '27 组合评价应在表列表里')
evalRow.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('量比档'), '评价表应显示档位列')
assert.ok(all.includes('缩量横盘，方向不明'), '应按银行阈值算出组合 #4')
assert.ok(all.includes('⭐⭐ 等待'), '应显示实战价值')
assert.ok(all.includes('试算'), '应有试算卡')
assert.ok(!all.includes('规则设置'), '数据库页不应再有规则设置')
console.log('OK 27 组合评价：数据页只放数据 + 试算')

// 字段标准：药丸形式合并进 ③ 本地字段（点名称=计算/刷新，点⚙=字段释义/编辑）
const rulesBtn3 = findButton('处理规则')
assert.ok(rulesBtn3, '表行应有「处理规则」按钮')
await rulesBtn3.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('③ 本地字段'), '应有 ③ 本地字段')
for (const nm of ['振幅档', '换手档', '量比档', '27组合评价']) assert.ok(all.includes(nm), '③ 里应有字段标准药丸：' + nm)
const stdPill = findNode((n) => n.type === 'span' && String((n.props && n.props.className) || '').includes('pos-calc') && texts(n).join('').includes('27组合评价'))
assert.ok(stdPill, '应有 27组合评价 药丸')
const stdGear = findButtonIn(stdPill, '⚙')
assert.ok(stdGear, '药丸右侧应有设置按钮')
stdGear.props.onClick({ stopPropagation() {} })
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('字段释义 · 27组合评价'), '应打开字段释义弹窗')
assert.ok(all.includes('一句话释义') && all.includes('公式 / 参数'), '字段标准也应走统一的字段释义布局（一句话释义/公式）')
assert.ok(all.includes('字段维度（字段标准，可直接改）'), '字段标准维度区块应保留')
assert.ok(all.includes('规则（直接改）'), '字段释义里可直接编辑规则')
assert.ok(all.includes('AI 生成') && all.includes('检索提示词'), '规则区应有 AI 生成 / 检索提示词')
assert.ok(all.includes('类型（只读）'), '类型/版本/被引用应标只读')
assert.ok(all.includes('+ 输入') && all.includes('+ 输出'), '输入/输出字段应可增删')
assert.ok(all.includes('规则来源'), '应显示规则来源')
assert.ok(all.includes('市场含义') && all.includes('色阶'), '27 组合表应有含义/色阶')
const meaningInput = findNode((n) => n.type === 'input' && String(n.props.value || '').includes('缩量横盘'))
assert.ok(meaningInput, '应能编辑 27 组合含义')
meaningInput.props.onChange({ target: { value: '缩量横盘（改过）' } })
tree = await render()
await click('保存')
const stdPost = calls.filter((c) => String(c.url).includes('/theory/action') && c.opts && String(c.opts.body || '').includes('saveStandards'))
assert.ok(stdPost.length, '应发 saveStandards')
const stdBody = JSON.parse(stdPost[stdPost.length - 1].opts.body)
assert.strictEqual(stdBody.payload.standards[0].id, 'std-27')
assert.strictEqual(stdBody.payload.standards[0].engine.combos[0].meaning, '缩量横盘（改过）', '27 组合含义应随字段保存')
console.log('OK 字段释义可编辑：27 组合含义在弹窗里直接改，saveStandards 保存')
{
  const cbs = []
  walk(tree, (n) => { if (n.type === 'button' && texts(n).join('').trim() === '关闭' && n.props && n.props.className === 'pos-btn') cbs.push(n) })
  assert.ok(cbs.length >= 2, '应有字段释义/处理规则弹窗的关闭按钮')
  cbs[cbs.length - 1].props.onClick()
  tree = await render()
}
// 再打开 27组合评价 的字段释义，测试规则导入
const stdPill2 = findNode((n) => n.type === 'span' && String((n.props && n.props.className) || '').includes('pos-calc') && texts(n).join('').includes('27组合评价'))
const stdGear2 = findButtonIn(stdPill2, '⚙')
stdGear2.props.onClick({ stopPropagation() {} })
tree = await render()
await click('导入规则')
const importArea = findNode((n) => n.type === 'textarea' && String(n.props.placeholder || '').includes('粘贴规则 JSON'))
assert.ok(importArea, '应打开规则导入框')
importArea.props.onChange({ target: { value: JSON.stringify({ combos: [{ id: 1, vol: '低', turn: '低', amp: '低', meaning: '导入含义', value: '⭐ 回避', score: 1 }] }) } })
tree = await render()
await click('解析并应用')
all = texts(tree).join('\n')
assert.ok(all.includes('应为 27'), '导入后应提示组合数不是 27')
await click('保存')
const impPost = calls.filter((c) => String(c.url).includes('/theory/action') && c.opts && String(c.opts.body || '').includes('saveStandards'))
const impBody = JSON.parse(impPost[impPost.length - 1].opts.body)
assert.strictEqual(impBody.payload.standards[0].engine.combos[0].meaning, '导入含义')
assert.strictEqual(impBody.payload.standards[0].source.mode, 'import', '导入后来源应标为 import')
console.log('OK 规则导入：粘贴 JSON → 校验 → 应用 → 保存（来源标 import）')
{
  const cbs = []
  walk(tree, (n) => { if (n.type === 'button' && texts(n).join('').trim() === '关闭' && n.props && n.props.className === 'pos-btn') cbs.push(n) })
  cbs[cbs.length - 1].props.onClick()
  tree = await render()
}


// 新建字段：AI 对话（讨论阶段不写数据，点保存才存）
await clickExact('+ 新建字段')
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('新建字段（AI）'), '应打开 AI 新建字段')
assert.ok(all.includes('现在只是讨论'), '应说明讨论阶段不写数据')
const aiInput = findNode((n) => n.type === 'textarea' && String(n.props.placeholder || '').includes('说需求'))
assert.ok(aiInput, '应有对话输入框')
aiInput.props.onChange({ target: { value: '量比按行业分档' } })
tree = await render()
await click('发送')
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('振幅测试'), '应显示 AI 草稿卡片')
assert.ok(all.includes('手动编辑') && all.includes('试算') && all.includes('保存字段'), '草稿应有手动编辑/试算/保存')
{
  const calcBtns = []
  walk(tree, (n) => { if (n.type === 'button' && texts(n).join('').trim() === '试算') calcBtns.push(n) })
  assert.ok(calcBtns.length, '应有试算按钮')
  await calcBtns[calcBtns.length - 1].props.onClick()
  tree = await render()
}
all = texts(tree).join('\n')
assert.ok(all.includes('试算：3 行'), '应显示试算结果')
await click('手动编辑')
const aiJson = findNode((n) => n.type === 'textarea' && String(n.props.value || '').includes('"kind"'))
assert.ok(aiJson, '应有草稿 JSON 编辑框')
await click('保存字段')
tree = await render()
const aiSave = calls.filter((x) => String(x.url).includes('/theory/action') && x.opts && String(x.opts.body || '').includes('saveStandard'))
assert.ok(aiSave.length, '保存字段应发 saveStandard')
all = texts(tree).join('\n')
assert.ok(!all.includes('新建字段（AI）'), '保存后 AI 弹窗应关闭')
console.log('OK 新建字段：AI 对话（回复/草稿/试算/手动编辑/确认保存）')
// 分享字段：生成完整文档（说明 + 可导入 JSON）
const sharePill = findNode((n) => n.type === 'span' && String((n.props && n.props.className) || '').includes('pos-calc') && texts(n).join('').includes('27组合评价'))
const shareGear = findButtonIn(sharePill, '⚙')
assert.ok(shareGear, '应有设置按钮')
shareGear.props.onClick({ stopPropagation() {} })
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('分享'), '字段释义里应有分享按钮')
const shareBtn = findNode((n) => n.type === 'button' && texts(n).join('').trim() === '分享')
assert.ok(shareBtn, '应有分享按钮')
await shareBtn.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('分享字段：27组合评价'), '应打开分享字段弹窗')
const shareArea = findNode((n) => n.type === 'textarea' && String(n.props.value || '').includes('# 字段分享：27组合评价'))
assert.ok(shareArea, '分享文档应有人类可读说明')
const shareDoc = String(shareArea.props.value)
assert.ok(shareDoc.includes('dsh-positions-field-package'), '分享文档应含可导入 JSON')
assert.ok(shareDoc.includes('怎么导入'), '分享文档应有导入说明')
assert.ok(shareDoc.includes('量比档') && shareDoc.includes('换手档'), '组合字段分享应带上引用的分档字段')
await clickExact('完成')
{
  const cbs = []
  walk(tree, (n) => { if (n.type === 'button' && texts(n).join('').trim() === '关闭' && n.props && n.props.className === 'pos-btn') cbs.push(n) })
  cbs[cbs.length - 1].props.onClick()
  tree = await render()
}
console.log('OK 分享字段：生成 说明+JSON 完整文档（含引用字段）')

// 导入字段规则：粘贴内容 → 预览 → 导入
await clickExact('导入字段规则')
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('导入字段规则'), '应打开导入字段规则弹窗')
// 把上面「分享」生成的完整 Markdown 文档原样粘贴进去（模拟用户发给别人、别人粘贴）
const importArea2 = findNode((n) => n.type === 'textarea' && String(n.props.placeholder || '').includes('也可以把分享文档内容粘到这里'))
assert.ok(importArea2, '应有粘贴区')
importArea2.props.onChange({ target: { value: shareDoc } })
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('将导入') && all.includes('27组合评价'), '粘贴分享文档后应能解析并预览字段')
assert.ok(all.includes('量比档') && all.includes('换手档') && all.includes('振幅档'), '预览应包含引用字段')
{
  const impBtns = []
  walk(tree, (n) => { if (n.type === 'button' && texts(n).join('').trim() === '导入') impBtns.push(n) })
  assert.ok(impBtns.length, '应有导入按钮')
  await impBtns[impBtns.length - 1].props.onClick()
  tree = await render()
}
const impCall = calls.filter((x) => String(x.url).includes('/theory/action') && x.opts && String(x.opts.body || '').includes('importFieldPackage'))
assert.ok(impCall.length, '应发 importFieldPackage')
const impBody2 = JSON.parse(String(impCall[impCall.length - 1].opts.body))
const impStdNames = (impBody2.payload.package.standards || []).map((x) => x.name)
assert.ok(impStdNames.includes('27组合评价') && impStdNames.includes('量比档') && impStdNames.includes('换手档') && impStdNames.includes('振幅档'), '导入包应带齐主字段和引用字段：' + impStdNames.join(','))
all = texts(tree).join('\n')
assert.ok(!all.includes('选一个字段分享文档'), '导入后弹窗应关闭')
console.log('OK 导入字段规则：粘贴/选文件 → 预览 → 导入')

// 文本字段标准：点设置直接进编辑（和 振幅档 一样，不需要再点编辑）
const textPill = findNode((n) => n.type === 'span' && String((n.props && n.props.className) || '').includes('pos-calc') && texts(n).join('').includes('均线多头'))
assert.ok(textPill, '应有文本字段药丸 均线多头')
const textGear = findButtonIn(textPill, '⚙')
assert.ok(textGear, '文本字段应有 ⚙')
textGear.props.onClick({ stopPropagation() {} })
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('字段释义 · 均线多头'), '应打开文本字段释义')
assert.ok(all.includes('编辑中'), '文本字段应直接进入编辑态（不用再点编辑）')
const logicBox = findNode((n) => n.type === 'textarea' && String(n.props.value || '').includes('MA5>MA20'))
assert.ok(logicBox, '文本字段的逻辑条件应可直接改')
logicBox.props.onChange({ target: { value: 'MA5>MA30' } })
tree = await render()
{
  const saveBtns = []
  walk(tree, (n) => { if (n.type === 'button' && texts(n).join('').trim() === '保存') saveBtns.push(n) })
  assert.ok(saveBtns.length, '应有保存按钮')
  await saveBtns[saveBtns.length - 1].props.onClick()
  tree = await render()
}
const textPost = calls.filter((x) => String(x.url).includes('/theory/action') && x.opts && String(x.opts.body || '').includes('saveStandards'))
const textBody = JSON.parse(String(textPost[textPost.length - 1].opts.body))
assert.strictEqual(textBody.payload.standards[0].id, 'std-1')
assert.strictEqual(textBody.payload.standards[0].logic, 'MA5>MA30', '文本字段逻辑应随保存')
console.log('OK 文本字段：点设置直接编辑 / 逻辑条件可改 / 保存')
{
  const cbs = []
  walk(tree, (n) => { if (n.type === 'button' && texts(n).join('').trim() === '关闭' && n.props && n.props.className === 'pos-btn') cbs.push(n) })
  cbs[cbs.length - 1].props.onClick()
  tree = await render()
}

await clickExact('关闭')
await clickTheoryTab('回测')

// 交易日志：孤儿日志不再隐藏，并新增阶段、盈亏比列
await click('交易日志')
all = texts(tree).join('\n')
assert.ok(all.includes('阶段'), '日志表应有阶段列')
assert.ok(all.includes('盈亏比'), '日志表应有盈亏比列')
assert.ok(all.includes('回踩期'), '阶段值应展示')
assert.ok(all.includes('(已删除)'), '卡被删的日志应显示「(已删除)」')
assert.ok(all.includes('1 条日志所属的策略卡已删除'), '应提示孤儿日志条数')
console.log('OK 交易日志：阶段 / 盈亏比 / 孤儿日志提示')

// 策略卡改为表格：行内展示标签/统计/操作
await clickTheoryTab('回测')
all = texts(tree).join('\n')
assert.ok(all.includes('缩量反抽'), '表格应显示策略卡名')
assert.ok(all.includes('信号测试-卖出'), '卖出卡应标「信号测试-卖出」')
assert.ok(all.includes('编辑'), '表格每行应有编辑')
assert.ok(all.includes('删除'), '表格每行应有删除')
console.log('OK 策略卡表格：名称/标签/操作')

// 双击策略卡行直接进入编辑
{
  const row = findNode((n) => n.type === 'tr' && texts(n).join('').includes('缩量反抽'))
  assert.ok(row && typeof row.props.onDoubleClick === 'function', '策略卡行应支持双击编辑')
  row.props.onDoubleClick()
  tree = await render()
  all = texts(tree).join('\n')
  assert.ok(all.includes('适用主力类型') && all.includes('入场情景'), '双击策略卡行应直接打开编辑表单')
  await clickExact('取消')
  tree = await render()
  const row2 = findNode((n) => n.type === 'tr' && texts(n).join('').includes('缩量反抽'))
  row2.props.onClick({ target: { closest: () => null }, detail: 2 })
  tree = await render()
  all = texts(tree).join('\n')
  assert.ok(all.includes('适用主力类型'), '双击的第二次点击也应能直接进入编辑')
  await clickExact('取消')
  tree = await render()
}

// 时序情景：编辑卡里能看到锚点 + 偏移根，保存时带上 steps
{
  const cardRow = findNode((n) => n.type === 'tr' && texts(n).join('').includes('缩量反抽'))
  assert.ok(cardRow, '应有策略卡行')
  const editBtn = findNodeIn(cardRow, (n) => n.type === 'button' && texts(n).join('').trim() === '编辑')
  assert.ok(editBtn, '策略卡行应有编辑按钮')
  editBtn.props.onClick()
  tree = await render()
  all = texts(tree).join('\n')
  assert.ok(all.includes('时序（锚点+偏移）') && all.includes('第1根（锚点，偏移 0）'), '编辑器应展示时序模式的锚点')
  assert.ok(all.includes('锚点后'), '编辑器应展示锚点后的偏移根')
  assert.ok(all.includes('逐条 OR') && all.includes('当日结束（入场当天最后一根强制清仓'),
    '兜底/止损应明确标出逐条 OR，并说明当日结束')
  assert.ok(findNode((n) => n.type === 'div' && String((n.props && n.props.className) || '').includes('pos-scenario-box')),
    '入场情景的大框应有 pos-scenario-box 类（深蓝边框）')
  assert.ok(findNode((n) => n.type === 'div' && String((n.props && n.props.className) || '').includes('pos-scenario-step')),
    '时序每一根的框应有 pos-scenario-step 类（深蓝边框）')
  const modeSel = findNode((n) => n.type === 'select' && n.props && n.props.value === 'seq' &&
    (n.children || []).some((o) => o && o.type === 'option' && texts(o).join('').trim() === '时序（锚点+偏移）'))
  assert.ok(modeSel, '情景模式应为时序')
  const offsetInput = findNode((n) => n.type === 'input' && n.props && n.props.type === 'number' &&
    String(n.props.value) === '3' && String(n.props.title || '').includes('锚点后第几根'))
  assert.ok(offsetInput, '应显示偏移 3 的输入框')
  offsetInput.props.onChange({ target: { value: '5' } })
  tree = await render()
  const fieldLagInput = findNode((n) => n.type === 'input' && n.props && n.props.type === 'number' &&
    String(n.props.value) === '1' && String(n.props.title || '').includes('字段取前'))
  assert.ok(fieldLagInput, '条件行应显示字段取前1根')
  assert.ok(all.includes('字段取前'), '条件行应显示字段取前标签')
  const refLagInput = findNode((n) => n.type === 'input' && n.props && n.props.type === 'number' &&
    String(n.props.value) === '2' && String(n.props.title || '').includes('比较列取前'))
  assert.ok(refLagInput, '条件行应显示比较列取前2根')
  refLagInput.props.onChange({ target: { value: '3' } })
  tree = await render()
  const seqUnitSelect = findNode((n) => n.type === 'select' && String((n.props && n.props.title) || '').includes('固定值单位'))
  assert.ok(seqUnitSelect, '条件行应有固定值单位下拉')
  seqUnitSelect.props.onChange({ target: { value: '元' } })
  tree = await render()
  const modeSelects = []
  walk(tree, (n) => {
    if (n.type === 'select' && n.props && String(n.props.title || '').includes('右边取值方式')) modeSelects.push(n)
  })
  assert.ok(modeSelects.length >= 2, '条件行应有右边取值方式下拉')
  modeSelects[modeSelects.length - 1].props.onChange({ target: { value: 'calc' } })
  tree = await render()
  const calcInputs = []
  walk(tree, (n) => { if (n.type === 'input' && n.props && n.props.placeholder === '入场价 + 0.6') calcInputs.push(n) })
  assert.ok(calcInputs.length >= 1, '切到计算类后应有计算类输入框（占位：入场价 + 0.6）')
  calcInputs[calcInputs.length - 1].props.onChange({ target: { value: '入场价 + 0.6' } })
  tree = await render()
  const saveBtn = findButtonExact('保存')
  assert.ok(saveBtn, '编辑策略卡应有保存按钮')
  await saveBtn.props.onClick()
  tree = await render()
  const saveCalls = calls.filter((c) => String(c.url).includes('/theory/action') && c.opts && c.opts.method === 'POST' &&
    String(c.opts.body || '').includes('"type":"saveCard"'))
  assert.ok(saveCalls.length, '应发出 saveCard')
  const saveBody = JSON.parse(String(saveCalls[saveCalls.length - 1].opts.body))
  const seqGroup = saveBody.payload.card.entryGroups[0]
  assert.strictEqual(seqGroup.steps.length, 2, '保存时应带 2 个时序步骤')
  assert.deepStrictEqual(seqGroup.steps.map((s) => Number(s.offset)), [0, 5], '偏移应随编辑保存')
  assert.strictEqual(seqGroup.conditions.length, 1, 'conditions 应镜像锚点条件')
  const savedAnchorCond = seqGroup.steps[0].conditions[0]
  assert.strictEqual(Number(savedAnchorCond.fieldOffset), 1, '左字段取前N根应保存')
  assert.strictEqual(Number(savedAnchorCond.refOffset), 3, '比较列取前N根应随编辑保存')
  assert.strictEqual(Number(seqGroup.conditions[0].refOffset), 3, 'conditions 镜像的偏移也应更新')
  const savedCalcCond = seqGroup.steps[1].conditions[0]
  assert.strictEqual(savedCalcCond.calcExpr, '入场价 + 0.6', '计算类表达式应随卡片保存')
  assert.strictEqual(savedCalcCond.valueMode, 'calc', '计算类取值方式应随卡片保存')
  assert.strictEqual(savedCalcCond.value, '', '填计算类时应清掉固定值')
  assert.strictEqual(savedCalcCond.refField, '', '填计算类时应清掉比较列')
  console.log('OK 策略卡时序情景：锚点+偏移编辑与保存')
}

// AI 分析页：单股 / 对比切换 + 多选股票 + 周期列 + 关键字格子 + token 提示
{
  const { AiPage } = mod.__test
  assert.ok(AiPage, 'client.js 需要导出 __test.AiPage')
  const aiState = {
    stocks: [{
      id: 'ai-1',
      code: '600000',
      name: '测试浦发',
      quoteId: '1.600000',
      market: '沪A',
      createdAt: '2026-12-08T09:00:00.000Z',
      messages: []
    }],
    prompts: { minute: '', daily: '', weekly: '', monthly: '' },
    outputSections: [],
    board: { selection: { stockIds: [], periods: [] }, cells: {} }
  }
  const previousFetchAi = globalThis.fetch
  globalThis.fetch = async (url, opts) => {
    const body = opts && opts.body ? JSON.parse(opts.body) : {}
    if (String(url).includes('/ai/action')) {
      if (body.type === 'saveBoardSelection') {
        aiState.board.selection = {
          stockIds: (body.payload && body.payload.stockIds) || [],
          periods: (body.payload && body.payload.periods) || []
        }
      }
      if (body.type === 'analyzeBoardCell') {
        const id = body.payload.id
        const period = body.payload.period
        aiState.board.cells[id + '|' + period] = {
          conclusion: '偏多', action: '持有', key: '支撑10.20',
          failed: false, at: '2026-12-08T10:00:00.000Z',
          snapshot: { asOf: '2026-12-08', price: 10.5, changePct: 1.2 }
        }
      }
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, ai: aiState }) }
  }
  const renderAi = async () => {
    hook.cursor = 0
    const first = AiPage({})
    await new Promise((r) => setTimeout(r, 10))
    hook.cursor = 0
    return AiPage({})
  }
  try {
    hook.states = []
    hook.effects = new Set()
    let aiTree = await renderAi()
    let aiText = texts(aiTree).join('\n')
    assert.ok(aiText.includes('单股') && aiText.includes('对比'), 'AI 页应有单股/对比切换')
    assert.ok(aiText.includes('新增一只股票'), '单股模式应有新增按钮')

    const modeBtn = (function find(node, label) {
      let hit = null
      walk(node, (n) => {
        if (hit || n.type !== 'button') return
        if (String((n.props && n.props.className) || '').includes('pos-ai-mode') && texts(n).join('').trim() === label) hit = n
      })
      return hit
    })(aiTree, '对比')
    assert.ok(modeBtn, '找不到对比模式按钮')
    modeBtn.props.onClick()
    aiTree = await renderAi()
    aiText = texts(aiTree).join('\n')
    assert.ok(aiText.includes('对比面板'), '应进入对比面板')
    assert.ok(aiText.includes('约 1~2 千 tokens'), '应提示 token 消耗')

    const stockCard = findNodeIn(aiTree, (n) => String((n.props && n.props.className) || '').includes('pos-ai-item'))
    assert.ok(stockCard, '对比模式左侧应有股票卡片')
    await stockCard.props.onClick()
    aiTree = await renderAi()

    const periodBtn = (function find(node) {
      let hit = null
      walk(node, (n) => {
        if (hit || n.type !== 'button') return
        if (String((n.props && n.props.className) || '').includes('pos-mini') && texts(n).join('').trim() === '日线') hit = n
      })
      return hit
    })(aiTree, '日线')
    assert.ok(periodBtn, '对比面板应有日线周期按钮')
    await periodBtn.props.onClick()
    aiTree = await renderAi()
    aiText = texts(aiTree).join('\n')
    assert.ok(aiText.includes('1 只 × 1 个周期 = 1 格'), '应显示选择的格数：' + aiText.slice(0, 400))
    assert.ok(aiText.includes('股票名称'), '矩阵应有股票名称列')
    assert.ok(aiText.includes('开始生成'), '应有开始生成按钮')

    aiState.board.cells['ai-1|daily'] = {
      conclusion: '偏多', action: '持有', key: '支撑10.20',
      failed: false, at: '2026-12-08T10:00:00.000Z',
      snapshot: { asOf: '2026-12-08', price: 10.5, changePct: 1.2 }
    }
    aiTree = await renderAi()
    aiText = texts(aiTree).join('\n')
    assert.ok(aiText.includes('偏多') && aiText.includes('持有') && aiText.includes('支撑10.20'), '格子应显示关键字')
    assert.ok(aiText.includes('已缓存 1 格'), '应显示缓存数量')
    console.log('OK AI 对比面板：单股/对比切换 + 勾选股票/周期 + 关键字格子 + token 提示')
  } finally {
    globalThis.fetch = previousFetchAi
    hook.states = []
    hook.effects = new Set()
    hook.cursor = 0
  }
}

function findNodeIn(node, pred) {
  let hit = null
  walk(node, (n) => { if (!hit && pred(n)) hit = n })
  return hit
}

// AI 顶部行情图：蜡烛（日/周/月）+ 分时线
{
  const { AiChart } = mod.__test
  assert.ok(AiChart, 'client.js 需要导出 __test.AiChart')
  const bars = []
  for (let i = 0; i < 40; i++) {
    const base = 10 + i * 0.1
    bars.push({ t: '2026-01-' + String((i % 28) + 1).padStart(2, '0'), o: base, h: base + 0.2, l: base - 0.2, c: base + (i % 2 ? 0.1 : -0.1), v: 1000 + i })
  }
  const kTree = AiChart({ chart: { period: 'daily', label: '日线', asOf: '2026-01-28', bars } })
  const kText = texts(kTree).join('')
  assert.ok(kText.includes('MA5') && kText.includes('MA20') && kText.includes('共 40 根'), 'K线应画 MA 和根数说明')
  const kNode = findNodeIn(kTree, (n) => n.type === 'svg')
  assert.ok(kNode, 'K线应渲染 svg')
  const minuteChart = AiChart({
    chart: {
      period: 'minute', label: '分时', asOf: '2026-12-17 15:00', preClose: 10,
      points: [{ t: '2026-12-17 09:30', p: 10, avg: 10, v: 100 }, { t: '2026-12-17 09:31', p: 10.1, avg: 10.05, v: 120 }, { t: '2026-12-17 09:32', p: 10.2, avg: 10.1, v: 80 }]
    }
  })
  assert.ok(texts(minuteChart).join('').includes('蓝线 价格') && texts(minuteChart).join('').includes('黄线 均价'), '分时图应有价格/均价线说明')
  console.log('OK AI K线图：日线蜡烛 + MA5/MA20 + 分时价格/均价线')
}

/* ============================== 大盘页（0.51.0） ============================== */
{
  const MarketPage = mod.__test.MarketPage
  assert.ok(MarketPage, 'client.js 需要导出 __test.MarketPage')
  hook.states = []
  hook.effects = new Set()
  hook.cursor = 0
  let mktTree = MarketPage({})
  await new Promise((r) => setTimeout(r, 10))
  hook.cursor = 0
  mktTree = MarketPage({})
  const renderMkt = async () => { hook.cursor = 0; mktTree = MarketPage({}); return mktTree }
  const mktFind = (pred) => {
    let hit = null
    walk(mktTree, (n) => { if (!hit && pred(n)) hit = n })
    return hit
  }
  const mktTexts = () => texts(mktTree).join('\n')
  const mktButton = (label) => mktFind((n) => n.type === 'button' && texts(n).join('').includes(label))
  const mktClick = async (label) => {
    const btn = mktButton(label)
    assert.ok(btn, '找不到大盘页按钮：' + label)
    await btn.props.onClick()
    await renderMkt()
  }

  // 顶部页签：大盘在策略卡之后、AI分析之前
  const tabButtons = []
  walk(mktTree, (n) => {
    if (n.type === 'button' && String((n.props && n.props.className) || '').includes('pos-tab')) tabButtons.push(texts(n).join('').trim())
  })
  assert.ok(tabButtons.includes('大盘'), '顶部应有「大盘」页签')
  assert.ok(tabButtons.indexOf('策略卡') < tabButtons.indexOf('大盘') && tabButtons.indexOf('大盘') < tabButtons.indexOf('AI分析'), '大盘页签在策略卡之后、AI分析之前')

  let mktText = mktTexts()
  assert.ok(mktText.includes('今日环境') && mktText.includes('L2 正常') && mktText.includes('仓位上限 60%'), '当前档位卡：档位 / 仓位上限')
  assert.ok(mktText.includes('截至 2026-12-31'), '当前档位卡显示 as_of')
  assert.ok(mktText.includes('收盘 > MA20') && mktText.includes('35.71') && mktText.includes('34.82'), '4 项检查带实际数值')
  assert.ok(mktText.includes('过热保护') && mktText.includes('20 日涨幅 +10.8%'), '修正项显示')
  assert.ok(mktText.includes('多头排列') && mktText.includes('缩量'), '标签显示')
  assert.ok(mktText.includes('深证成指') && mktText.includes('沪深300') && mktText.includes('中证1000'), '基准行显示默认 3 个基准')
  assert.ok(mktText.includes('环境历史') && mktText.includes('2026-12-30') && mktText.includes('2026-12-31'), '历史表显示逐日环境')
  assert.ok(mktText.includes('导出 CSV'), '环境历史带导出 CSV 按钮')
  assert.ok(mktText.includes('规则与档位设置') && mktText.includes('全局默认过滤') && mktText.includes('今天各策略卡允许开多'), '规则/全局过滤/策略卡清单')
  assert.ok(mktText.includes('缩量反抽'), '策略卡清单显示卡片名')
  assert.ok(mktText.includes('market-v1') && mktText.includes('abc123def456'), '显示结论版本与配置指纹')
  assert.ok(!mktFind((n) => n.type === 'input' && n.props.type === 'number' && Number(n.props.value) === 20), '规则设置默认收起')

  // 展开规则 → 改均线周期 / 基准名称 → 保存配置 payload
  await mktClick('展开')
  const maInput = mktFind((n) => n.type === 'input' && n.props.type === 'number' && Number(n.props.value) === 20)
  assert.ok(maInput, '展开后能看到短均线输入框')
  maInput.props.onChange({ target: { value: '10' } })
  mktTree = await renderMkt()
  const nameInput = mktFind((n) => n.type === 'input' && n.props.value === '深证成指')
  assert.ok(nameInput, '能看到基准名称输入框')
  nameInput.props.onChange({ target: { value: '深证成指·测试' } })
  mktTree = await renderMkt()
  await mktClick('保存配置')
  let saveCall = marketCalls.filter((c) => c.type === 'saveMarketConfig').slice(-1)[0]
  assert.ok(saveCall, '保存配置应调用 saveMarketConfig')
  assert.strictEqual(Number(saveCall.payload.config.rules.maShort), 10, '保存 payload 的 maShort=10')
  assert.strictEqual(saveCall.payload.config.benchmarks[0].name, '深证成指·测试', '基准名称改动进入 payload')

  // 全局过滤：勾选启用 + 加 L1 → 保存
  const gfLabel = mktFind((n) => n.type === 'label' && texts(n).join('').includes('默认关'))
  assert.ok(gfLabel, '应有全局过滤启用勾选')
  let gfInput = null
  walk(gfLabel, (n) => { if (!gfInput && n.type === 'input') gfInput = n })
  assert.ok(gfInput, '全局过滤启用 checkbox 存在')
  gfInput.props.onChange({ target: { checked: true } })
  mktTree = await renderMkt()
  const l1Btn = mktFind((n) => n.type === 'button' && texts(n).join('').trim() === 'L1 轻仓')
  assert.ok(l1Btn, '允许档位 chips 应有 L1 轻仓')
  l1Btn.props.onClick()
  mktTree = await renderMkt()
  await mktClick('保存全局过滤')
  saveCall = marketCalls.filter((c) => c.type === 'saveMarketConfig').slice(-1)[0]
  assert.strictEqual(saveCall.payload.config.globalFilter.enabled, true, '保存 payload 的全局过滤已启用')
  assert.ok(saveCall.payload.config.globalFilter.levels.includes(1), 'L1 被加入允许档位')

  // 更新数据
  const updBefore = marketCalls.filter((c) => c.type === 'updateMarketBars').length
  await mktClick('更新数据')
  assert.strictEqual(marketCalls.filter((c) => c.type === 'updateMarketBars').length, updBefore + 1, '点更新数据应调 updateMarketBars')
  const updCall = marketCalls.filter((c) => c.type === 'updateMarketBars').slice(-1)[0]
  assert.strictEqual(updCall.payload.benchmarkId, 'sz399001')
  assert.ok(mktTexts().includes('最新 2027-01-05') && mktTexts().includes('120 行'), '更新后基准状态刷新')

  // 添加自定义基准 → 保存 payload 带上
  await mktClick('添加基准')
  const addName = mktFind((n) => n.type === 'input' && n.props.placeholder === '名称（如 汽车零部件）')
  assert.ok(addName, '添加基准表单出现')
  addName.props.onChange({ target: { value: '汽车零部件' } })
  mktTree = await renderMkt()
  const addCode = mktFind((n) => n.type === 'input' && n.props.placeholder === '代码')
  assert.ok(addCode, '添加基准表单有代码输入')
  addCode.props.onChange({ target: { value: 'BK0481' } })
  mktTree = await renderMkt()
  const addSecid = mktFind((n) => n.type === 'input' && n.props.placeholder === 'secid（1.000300）')
  assert.ok(addSecid, '添加基准表单有 secid 输入')
  addSecid.props.onChange({ target: { value: '90.BK0481' } })
  mktTree = await renderMkt()
  await mktClick('确定添加')
  await mktClick('保存配置')
  saveCall = marketCalls.filter((c) => c.type === 'saveMarketConfig').slice(-1)[0]
  const addedBench = saveCall.payload.config.benchmarks.find((b) => b.name === '汽车零部件')
  assert.ok(addedBench, '新增基准进入保存 payload')
  assert.strictEqual(addedBench.secid, '90.BK0481', '自定义 secid 原样保留')
  assert.strictEqual(addedBench.role, 'ref', '新增基准默认角色=参考')

  // 历史行 → 当天详情弹窗 → 关闭
  const histRow = mktFind((n) => n.type === 'tr' && n.props.onClick && texts(n).join('').includes('2026-12-31'))
  assert.ok(histRow, '历史表行可点击')
  histRow.props.onClick()
  mktTree = await renderMkt()
  assert.ok(mktTexts().includes('环境详情 · 2026-12-31'), '点行打开环境详情')
  assert.ok(mktTexts().includes('过热保护命中：20 日涨幅 +10.8%'), '详情显示当天完整理由')
  const closeBtn = mktFind((n) => n.type === 'button' && texts(n).join('').trim() === '关闭')
  assert.ok(closeBtn, '详情弹窗有关闭按钮')
  closeBtn.props.onClick()
  mktTree = await renderMkt()
  assert.ok(!mktTexts().includes('环境详情 · 2026-12-31'), '关闭后详情消失')

  // 恢复默认（二次确认）
  await mktClick('恢复默认')
  assert.ok(marketCalls.some((c) => c.type === 'resetMarketConfig'), '恢复默认调用 resetMarketConfig')
  assert.strictEqual(marketFixture.config.globalFilter.enabled, false, '恢复默认后全局过滤关闭')

  // 联网设置：大盘页允许联网（默认开）+ 页签展示里有大盘
  const gear = mktFind((n) => n.type === 'button' && String((n.props && n.props.className) || '').includes('pos-icon-btn'))
  assert.ok(gear, '应有联网设置齿轮')
  gear.props.onClick()
  mktTree = await renderMkt()
  assert.ok(mktTexts().includes('大盘页允许联网'), '联网设置里应有「大盘页允许联网」')
  assert.ok(mktTexts().includes('页签展示'), '联网设置里应有页签展示')
  const netLabel = mktFind((n) => n.type === 'label' && texts(n).join('').includes('大盘页允许联网'))
  let netInput = null
  walk(netLabel, (n) => { if (!netInput && n.type === 'input') netInput = n })
  assert.ok(netInput && netInput.props.checked === true, '大盘页允许联网默认开')

  console.log('OK 大盘页：页签顺序 / 档位卡 / 基准行 / 历史表 / 规则设置 / 全局过滤 / 更新数据 / 添加基准 / 详情弹窗 / 恢复默认 / 联网设置')
}

console.log('\nCLIENT SMOKE PASS')
