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
  cards: [{ id: 'card-1', name: '缩量反抽', tag: '均线', action: 'sell', ifText: '缩量且跌破 MA5', thenText: '减仓一半', elseText: '持有观察', conditions: [{ field: 'f1', op: '>', value: 1 }] }],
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

const calls = []
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url, opts })
  if (opts.method === 'POST') {
    const body = JSON.parse(opts.body || '{}')
    if (body.type === 'saveDataset' && body.payload && body.payload.dataset) {
      const ds = body.payload.dataset
      theory.datasets = theory.datasets.filter((d) => d.id !== ds.id).concat([ds])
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
assert.ok(all.includes('⑤ 字段标准'), '处理规则弹窗里应有字段标准区块')
assert.ok(all.includes('① 补分钟时间') && all.includes('分钟号'), '① 补时间后面应有「分钟号」按钮')
assert.ok(all.includes('本机模板') && all.includes('回踩拐头') && all.includes('用这个模板'), '③ 内置模板里应显示本机模板（不随插件发布）')
assert.ok(!all.includes('进阶'), '快速补列不应再有进阶行（已挪到 ①/③）')
assert.ok(!all.includes('分档标准（可执行）'), '默认收起时不该展开标准列表')
await clickExact('展开')
all = texts(tree).join('\n')
assert.ok(all.includes('分档标准（可执行）'), '展开后应显示字段标准列表')
await clickExact('收起')
await clickExact('关闭')

const gear = findNode((n) => n.type === 'button' && n.props && n.props.title === '联网设置')
assert.ok(gear, '应有联网设置按钮')
gear.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('理论页允许联网') && all.includes('持仓页允许联网'), '应有页面级联网设置')
await click('关闭')

// 策略卡：统计口径
await clickTheoryTab('策略卡')
all = texts(tree).join('\n')
assert.ok(all.includes('缩量反抽'), '应显示策略卡名')
// 适用字段/标签已从列表移除（策略直接读数据集字段），不再断言标签展示
assert.ok(all.includes('验证 1 次'), '印证次数应为 1')
assert.ok(all.includes('胜率 100%（1/1）'), '胜率应带分子分母')
assert.ok(all.includes('平均盈亏比 2.50'), '平均盈亏比应来自关联日志')
assert.ok(all.includes('按计划 100%'), '应显示按计划比例')
assert.ok(all.includes('最近 2026-12-01'), '应显示最近验证日期')
assert.ok(!all.includes('(已删除)'), '策略卡视图不应出现孤儿日志')
assert.ok(all.includes('卖出'), '策略卡应显示「卖出」状态标签')
console.log('FILTER DEBUG', all.split('\n').filter((l) => /全部|实盘策略|买入|卖出|空策略|等待/.test(l)).slice(0, 12).join(' || '))
  assert.ok(all.includes('全部 1') && all.includes('实盘策略 0') && all.includes('买入 0') && all.includes('卖出 1') && all.includes('空策略 0'), '应有按类型的筛选与数量')
const cardTab = findTheoryTab('策略卡')
assert.ok(String(cardTab.props.className).includes('pos-theory-tab'), '理论库页签应使用加大样式')
console.log('OK 策略卡统计：验证 1 次 / 胜率 100%（1/1）/ 盈亏比 2.50 / 按计划 100% / 最近日期')
console.log('OK 量化状态：卖出小点标签 + 全部/买入/卖出/等待 筛选')

// 状态筛选：没有买入卡时给出空态，再切回全部
await click('买入 0')
all = texts(tree).join('\n')
assert.ok(all.includes('这个状态下还没有策略卡'), '筛选空态应提示')
await click('买入 0')

// 回测：选规则 + 选数据 + 流式说明
await click('回测')
all = texts(tree).join('\n')
assert.ok(all.includes('开始回测'), '回测页应有开始回测')
assert.ok(all.includes('流式读取'), '回测页应说明不会整表加载')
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

// 字段标准：已从「字段」子页签挪进「处理规则」弹窗（⑤，展开后可见）
const rulesBtn3 = findButton('处理规则')
assert.ok(rulesBtn3, '表行应有「处理规则」按钮')
await rulesBtn3.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('⑤ 字段标准'), '处理规则弹窗里应有字段标准区块')
await clickExact('展开')
all = texts(tree).join('\n')
assert.ok(all.includes('分档标准（可执行）'), '分档标准应显示类型')
assert.ok(all.includes('组合标准（可执行）'), '组合标准应显示类型')
assert.ok(all.includes('量比档') && all.includes('换手档') && all.includes('振幅档'), '应有三个分档标准')
assert.ok(all.includes('27组合评价'), '应有组合标准')
assert.ok(!all.includes('查看/编辑规则'), '不应再有「查看/编辑规则」链接')

const stdRow = findNode((n) => n.type === 'div' && typeof n.props.onClick === 'function' &&
  texts(n).join('').includes('27组合评价') && texts(n).join('').includes('输出：'))
assert.ok(stdRow, '应能点到字段行')
stdRow.props.onClick()
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('输入字段'), '详情应写清「输入字段」')
assert.ok(all.includes('输出字段'), '详情应写清「输出字段」')
assert.ok(all.includes('规则摘要'), '详情应写清「规则摘要」')
assert.ok(all.includes('规则来源'), '详情应显示规则来源')
assert.ok(all.includes('版本'), '详情应显示字段版本')
assert.ok(all.includes('被引用'), '详情应显示引用关系')
assert.ok(all.includes('规则明细'), '查看态应显示只读规则明细')
assert.ok(all.includes('缩量横盘，方向不明'), '只读规则里应有 27 组合含义')
console.log('OK 字段标准：点行展开详情（输入/输出/规则都有标题，规则只读可见）')

// 字段可编辑：27 组合的含义直接在字段里改
const stdCard = findNode((n) => n.type === 'div' && String(n.props.className || '') === 'pos-card' &&
  texts(n).join('').includes('27组合评价') && texts(n).join('').includes('组合标准（可执行）'))
assert.ok(stdCard, '应找到 27 组合字段卡片')
const stdEditBtn = findButtonIn(stdCard, '编辑')
assert.ok(stdEditBtn, '行右侧应有「编辑」')
stdEditBtn.props.onClick({ stopPropagation() {} })
tree = await render()
all = texts(tree).join('\n')
assert.ok(all.includes('规则（直接改）'), '编辑态应显示可编辑规则')
assert.ok(all.includes('AI 生成'), '规则区应有 AI 生成')
assert.ok(all.includes('检索提示词'), '应有生成检索提示词的入口')
assert.ok(!all.includes('联网获取（未开启）'), '联网获取按钮应移除')
assert.ok(all.includes('类型（只读）'), '类型/版本/被引用应标只读')
assert.ok(all.includes('+ 输入') && all.includes('+ 输出'), '输入/输出字段应可增删')
assert.ok(all.includes('编辑中'), '编辑态按钮应显示「编辑中」')
assert.ok(!all.includes('规则明细（只读'), '编辑态不应再重复一份只读规则')
assert.ok(all.includes('规则来源'), '编辑态应保留规则来源')
assert.ok(all.includes('市场含义'), '27 组合表应有市场含义列')
assert.ok(all.includes('色阶'), '应有 27 组合矩阵')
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
console.log('OK 字段可编辑：27 组合含义在字段里改，saveStandards 保存')

// 规则导入：粘贴 JSON → 校验提示 → 应用 → 保存
const stdCard2 = findNode((n) => n.type === 'div' && String(n.props.className || '') === 'pos-card' &&
  texts(n).join('').includes('27组合评价') && texts(n).join('').includes('组合标准（可执行）'))
const editBtn2 = findButtonIn(stdCard2, '编辑')
editBtn2.props.onClick({ stopPropagation() {} })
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

await clickExact('关闭')
await clickTheoryTab('策略卡')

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
await clickTheoryTab('策略卡')
all = texts(tree).join('\n')
assert.ok(all.includes('缩量反抽'), '表格应显示策略卡名')
assert.ok(all.includes('信号测试-卖出'), '卖出卡应标「信号测试-卖出」')
assert.ok(all.includes('编辑'), '表格每行应有编辑')
assert.ok(all.includes('删除'), '表格每行应有删除')
console.log('OK 策略卡表格：名称/标签/操作')

console.log('\nCLIENT SMOKE PASS')
