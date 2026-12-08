import http from 'node:http'
import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert'
import { apply } from '../index.js'

const dir = mkdtempSync(join(tmpdir(), 'positions-test-'))
const routes = []
const disposers = []
const ctx = {
  effect: (fn) => {
    const disposer = fn()
    if (typeof disposer === 'function') disposers.push(disposer)
  },
  logger: { info: () => {}, warn: () => {} },
  webServer: { register: (route) => { routes.push(route) } },
  llm: {
    stream: async () => ({
      text: '结论：偏多（短线）。\n依据：MA5 上穿 MA10，量比 1.2，RSI6 58。\n支撑 10.20，压力 11.00。'
    })
  },
  agentDefaultModel: { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) }
}

apply(ctx, { dataDir: dir })
const registered = routes.find((r) => r.path === '/positions')
assert.ok(registered, 'webServer.register 未被调用')
assert.strictEqual(registered.path, '/positions')
assert.strictEqual(registered.kind, 'prefix')
assert.ok(routes.some((r) => r.path === '/theory'), '理论库路由应已注册')
assert.ok(routes.some((r) => r.path === '/ai'), 'AI 分析路由应已注册')

const server = http.createServer((req, res) => {
  const hit = routes.find((r) => String(req.url || '').startsWith(r.path))
  if (!hit) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"ok":false}'); return }
  hit.handler(req, res)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const get = async (path) => {
  const res = await fetch(base + path)
  return { status: res.status, body: await res.json() }
}
const post = async (path, body, headers = {}) => {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' }, headers),
    body: JSON.stringify(body)
  })
  return { status: res.status, body: await res.json() }
}
const getDataset = async (id) => (await post('/theory/action', { type: 'getDataset', payload: { id } })).body.theory.dataset
let aiRealFetch = null

try {
  // 1. 首次启动自举示例数据
  const first = await get('/positions/state')
  assert.strictEqual(first.status, 200)
  assert.ok(first.body.ok)
  assert.strictEqual(first.body.state.stocks.length, 5, '示例数据应有 5 只')
  assert.strictEqual(first.body.state.feeRate, 0.0003)
  assert.ok(existsSync(join(dir, 'state.json')), 'state.json 应已落盘')
  console.log('OK 首次启动自举：5 只示例，state.json 已写入')

  // 2. 记一笔（已有股票）
  const before = first.body.state.stocks.find((s) => s.name === '示例股票A').records.length
  const add = await post('/positions/action', {
    type: 'addTrade',
    payload: { name: '示例股票A', date: '2027-04-20', side: '买入', price: 10.5, qty: 200, feeOverride: 0.63 }
  })
  assert.strictEqual(add.status, 200)
  const after = add.body.state.stocks.find((s) => s.name === '示例股票A').records.length
  assert.strictEqual(after, before + 1)
  console.log('OK 记一笔：示例股票A 成交', before, '→', after)

  // 2b. 新记录按 日期+时间 插入（不是一律追加到末尾）
  const early = await post('/positions/action', {
    type: 'addTrade',
    payload: { name: '示例股票A', date: '2027-01-01', side: '买入', price: 9, qty: 100 }
  })
  const earlyRecords = early.body.state.stocks.find((s) => s.name === '示例股票A').records
  assert.strictEqual(earlyRecords[0].date, '2027-01-01', '早于现有记录的新记录应插到最前')

  await post('/positions/action', {
    type: 'addTrade',
    payload: { name: '示例股票A', date: '2027-04-20', time: '14:00:00', side: '买入', price: 10, qty: 100 }
  })
  const sameDay = (await get('/positions/state')).body.state.stocks
    .find((s) => s.name === '示例股票A').records
    .filter((r) => r.date === '2027-04-20')
  assert.strictEqual(sameDay.length, 2)
  assert.strictEqual(sameDay[1].time, '14:00:00', '同一天按时间升序：14:00 应排在无时间记录之后')
  console.log('OK 排序：补录旧日期插到最前，同日按时间升序')

  // 2c. 批量补时间后重排
  await post('/positions/action', { type: 'addTrade', payload: { name: '排序测试股', date: '2027-05-01', side: '买入', price: 10, qty: 100 } })
  await post('/positions/action', { type: 'addTrade', payload: { name: '排序测试股', date: '2027-05-01', side: '卖出', price: 11, qty: 100 } })
  const timed = await post('/positions/action', {
    type: 'setRecordsTime',
    payload: { name: '排序测试股', items: [{ index: 0, time: '14:00' }, { index: 1, time: '09:30' }] }
  })
  const timedRecords = timed.body.state.stocks.find((s) => s.name === '排序测试股').records
  assert.strictEqual(timedRecords[0].time, '09:30:00', '补时间后 09:30 应排到最前')
  assert.strictEqual(timedRecords[1].time, '14:00:00')
  await post('/positions/action', { type: 'deleteStock', payload: { name: '排序测试股' } })
  console.log('OK 补时间：批量赋值后按时间重排')

  // 3. 新股票 + 分组 + 现价
  await post('/positions/action', { type: 'addTrade', payload: { name: '测试股票Z', date: '2027-04-20', side: '买入', price: 8, qty: 100 } })
  await post('/positions/action', { type: 'setGroup', payload: { name: '测试股票Z', group: '观察' } })
  const priced = await post('/positions/action', { type: 'setPrice', payload: { name: '测试股票Z', price: 9.2 } })
  const z = priced.body.state.stocks.find((s) => s.name === '测试股票Z')
  assert.strictEqual(z.group, '观察')
  assert.strictEqual(z.price, 9.2)
  console.log('OK 新股票/分组/现价：', z.name, z.group, z.price)

  // 4. 测算保存
  const saved = await post('/positions/action', {
    type: 'saveCalc',
    payload: { name: '示例股票A', rows: [{ side: '买入', price: 10.5, qty: 200 }, { side: '卖出', price: '', qty: '' }] }
  })
  assert.strictEqual(saved.body.state.calc['示例股票A'].length, 2)
  console.log('OK 测算保存：2 组')

  // 5. 筛选标签
  await post('/positions/action', { type: 'addTag', payload: { label: '自定义维度' } })
  const toggled = await post('/positions/action', { type: 'toggleTag', payload: { label: '自定义维度' } })
  assert.ok(toggled.body.state.activeTags.includes('自定义维度'))
  console.log('OK 标签：新增并激活')

  // 6. 落盘内容可读回
  const disk = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'))
  assert.ok(disk.stocks.some((s) => s.name === '测试股票Z'))
  assert.strictEqual(disk.calc['示例股票A'].length, 2)
  console.log('OK 落盘：磁盘上有', disk.stocks.length, '只股票')

  // 7. 错误处理
  const badAction = await post('/positions/action', { type: 'nope' })
  assert.strictEqual(badAction.status, 400)
  const badTrade = await post('/positions/action', { type: 'addTrade', payload: { name: 'X', date: 'bad', side: '买入', price: 1, qty: 1 } })
  assert.strictEqual(badTrade.status, 400)
  const badJson = await fetch(base + '/positions/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' })
  assert.strictEqual(badJson.status, 400)
  const crossSite = await post('/positions/action', { type: 'setFeeRate', payload: { feeRate: 0.001 } }, { origin: 'https://evil.example' })
  assert.strictEqual(crossSite.status, 403)
  const notFound = await get('/positions/nope')
  assert.strictEqual(notFound.status, 404)
  console.log('OK 错误处理：未知操作 400 / 非法成交 400 / 坏 JSON 400 / 跨站 403 / 404')

  // 8. 重启后数据还在
  const reloaded = await get('/positions/state')
  assert.ok(reloaded.body.state.stocks.some((s) => s.name === '测试股票Z'))
  console.log('OK 重新读取：数据仍在', reloaded.body.state.stocks.length, '只')

  // 9. 归档 / 恢复
  const archived = await post('/positions/action', { type: 'archiveStock', payload: { name: '示例股票E' } })
  assert.strictEqual(archived.status, 200)
  assert.strictEqual(archived.body.state.stocks.find((s) => s.name === '示例股票E').archived, true)
  const restored = await post('/positions/action', { type: 'unarchiveStock', payload: { name: '示例股票E' } })
  assert.strictEqual(restored.body.state.stocks.find((s) => s.name === '示例股票E').archived, false)
  console.log('OK 归档 / 恢复')

  // 10. 费率规则
  const feeState = await post('/positions/action', {
    type: 'saveFeeRule',
    payload: { rule: { id: 'test-broker', name: '测试券商', commissionRate: 0.0001, minCommission: 1, stampDutyRate: 0.0005, transferFeeRate: 0.00001, otherFixed: 0, note: 'x', image: '' } }
  })
  assert.strictEqual(feeState.status, 200)
  assert.strictEqual(feeState.body.state.feeRules.length, 2)
  const activated = await post('/positions/action', { type: 'setActiveFeeRule', payload: { id: 'test-broker' } })
  assert.strictEqual(activated.body.state.activeFeeRule, 'test-broker')
  const removed = await post('/positions/action', { type: 'deleteFeeRule', payload: { id: 'test-broker' } })
  assert.strictEqual(removed.body.state.feeRules.length, 1)
  assert.strictEqual(removed.body.state.activeFeeRule, 'eastmoney')
  console.log('OK 费率规则：新增 / 切换 / 删除 / 至少保留一条')

  // 11. 分红记录
  const dividend = await post('/positions/action', {
    type: 'addTrade',
    payload: { name: '示例股票A', date: '2027-06-01', side: '分红', price: 0.25, qty: 1200 }
  })
  assert.strictEqual(dividend.status, 200)
  const lastRecord = dividend.body.state.stocks.find((s) => s.name === '示例股票A').records.slice(-1)[0]
  assert.strictEqual(lastRecord.side, '分红')
  console.log('OK 分红记录：每股 0.25 × 1200 股')

  // 12. 理论库：策略卡 ↔ 交易日志联动
  const t0 = await get('/theory/state')
  assert.strictEqual(t0.status, 200)
  assert.strictEqual(t0.body.theory.cards.length, 0)
  assert.ok(t0.body.theory.dataFolder && existsSync(t0.body.theory.dataFolder), '应自动创建数据文件夹')
  assert.ok(t0.body.theory.standards.some((s) => s.id === 'std-27'), '应自动生成 27 组合标准')
  assert.ok(t0.body.theory.standards.some((s) => s.id === 'std-band-vol'), '应自动生成量比档标准')
  assert.strictEqual(
    t0.body.theory.standards.find((s) => s.id === 'std-27').inputs.filter((i) => i.type === 'standard').length,
    3,
    '组合标准应引用三个分档标准'
  )

  await post('/theory/action', { type: 'addInbox', payload: { text: '缩量反抽先减仓', tag: 'idea' } })
  const inbox1 = (await get('/theory/state')).body.theory.inbox
  assert.strictEqual(inbox1.length, 1)
  const converted = await post('/theory/action', { type: 'convertInbox', payload: { id: inbox1[0].id, to: 'card' } })
  const cardId = converted.body.theory.cards[0].id
  assert.strictEqual(converted.body.theory.inbox[0].convertedTo, 'card')

  // 自定义标签（来自字段标准）不能被白名单吞成默认值
  await post('/theory/action', {
    type: 'saveStandard',
    payload: { standard: { name: '均线多头', tag: '均线', logic: 'MA5>MA20', output: '均线多头' } }
  })
  const tagSaved = await post('/theory/action', {
    type: 'saveCard',
    payload: { card: { id: cardId, name: '缩量反抽', tag: '均线', ifText: '缩量', thenText: '减仓', elseText: '持有' } }
  })
  assert.strictEqual(tagSaved.body.theory.cards[0].tag, '均线', '策略卡标签应保留原值')

  // 规则来源：默认 manual，可标 ai / import / web
  const builtin = t0.body.theory.standards.find((s) => s.id === 'std-27')
  assert.strictEqual(builtin.source.mode, 'manual', '内置字段默认来源为手动')
  const srcSaved = await post('/theory/action', {
    type: 'saveStandard',
    payload: { standard: { id: 'std-src', name: '来源测试', source: { mode: 'ai', note: '截图识别' } } }
  })
  const srcStd = srcSaved.body.theory.standards.find((s) => s.id === 'std-src')
  assert.strictEqual(srcStd.source.mode, 'ai')
  assert.strictEqual(srcStd.source.note, '截图识别')
  await post('/theory/action', { type: 'deleteStandard', payload: { id: 'std-src' } })

  // 字段版本：内容变了才升版本，没变保持
  const before27 = (await get('/theory/state')).body.theory.standards.find((s) => s.id === 'std-27')
  const baseVersion = before27.version
  const changed27 = await post('/theory/action', {
    type: 'saveStandard',
    payload: {
      standard: {
        id: 'std-27',
        name: '27组合评价',
        kind: 'combo',
        inputs: before27.inputs,
        outputs: before27.outputs,
        engine: { combos: before27.engine.combos.map((c, i) => (i === 0 ? Object.assign({}, c, { meaning: '版本测试' }) : c)) }
      }
    }
  })
  const after27 = changed27.body.theory.standards.find((s) => s.id === 'std-27')
  assert.strictEqual(after27.version, baseVersion + 1, '规则变化应升版本')
  assert.ok(after27.effectiveFrom, '升版本应带生效日期')
  const same27 = await post('/theory/action', {
    type: 'saveStandard',
    payload: { standard: after27 }
  })
  assert.strictEqual(same27.body.theory.standards.find((s) => s.id === 'std-27').version, after27.version, '内容没变不应升版本')

  // 量化状态：买入 / 卖出 / 等待；非法值回落为等待
  const actionSaved = await post('/theory/action', { type: 'saveCard', payload: { card: { id: cardId, name: '缩量反抽', tag: '均线', action: 'sell' } } })
  assert.strictEqual(actionSaved.body.theory.cards[0].action, 'sell')
  const actionBad = await post('/theory/action', { type: 'saveCard', payload: { card: { id: cardId, name: '缩量反抽', action: '暴涨' } } })
  assert.strictEqual(actionBad.body.theory.cards[0].action, 'wait', '非法状态应回落为等待')

  // 灵感新增「避雷」分类
  await post('/theory/action', { type: 'addInbox', payload: { text: '别在涨停板上追高', tag: 'avoid' } })
  const avoidItem = (await get('/theory/state')).body.theory.inbox.find((i) => i.tag === 'avoid')
  assert.ok(avoidItem, '灵感应支持避雷分类')

  // 日志带阶段字段 + 必填校验
  const logRes = await post('/theory/action', {
    type: 'saveLog',
    payload: { log: { date: '2026-12-01', symbol: '示例股票A', stage: '回踩期', cardId, planned: true, pnl: 120, pnlRatio: 2.5 } }
  })
  assert.strictEqual(logRes.status, 200)
  assert.strictEqual(logRes.body.theory.logs[0].stage, '回踩期')
  const badLog = await post('/theory/action', { type: 'saveLog', payload: { log: { date: '2026-12-01', symbol: '', cardId } } })
  assert.strictEqual(badLog.status, 400)

  // 只删卡保留日志：日志不再被静默丢弃，重读后仍在
  const kept = await post('/theory/action', { type: 'deleteCard', payload: { id: cardId, keepLogs: true } })
  assert.strictEqual(kept.body.theory.cards.length, 0)
  assert.strictEqual(kept.body.theory.logs.length, 1)
  const reloadTheory = await get('/theory/state')
  assert.strictEqual(reloadTheory.body.theory.logs.length, 1, '孤儿日志不应在加载时被丢弃')

  // 孤儿日志仍可编辑保存，但不能新建挂到已删除的卡上
  const orphanLog = reloadTheory.body.theory.logs[0]
  const editedOrphan = await post('/theory/action', {
    type: 'saveLog',
    payload: { log: Object.assign({}, orphanLog, { pnl: 200, review: '补记' }) }
  })
  assert.strictEqual(editedOrphan.status, 200)
  assert.strictEqual(editedOrphan.body.theory.logs[0].pnl, 200)
  const deadCardNewLog = await post('/theory/action', {
    type: 'saveLog',
    payload: { log: { date: '2026-12-05', symbol: '示例股票C', cardId } }
  })
  assert.strictEqual(deadCardNewLog.status, 400)

  // 数据库：数据集 / 字段 / 行 / 标签
  const dsSaved = await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-test',
        name: '板块强度',
        note: '测试',
        kind: 'eval27',
        fields: [
          { key: 'f1', label: '市值', type: 'number', unit: '亿' },
          { key: 'f2', label: '强弱', type: 'enum', options: ['大', '中', '小'] },
          { key: 'f3', label: '备注', type: 'text' }
        ],
        rows: [
          { id: 'r1', date: '2026-12-01', values: { f1: '1200', f2: '大', f3: '主力流入' }, tags: ['机构', '白酒'] },
          { id: 'r2', date: '2026/1/1', values: { f1: 'abc' }, tags: [] }
        ],
        derived: [
          {
            key: 'd1',
            label: '强弱判断',
            rules: [
              { when: [{ key: 'f1', op: '>', value: '1000' }], output: '强' },
              { when: [{ key: 'zzz', op: '>', value: 1 }], output: '错' }
            ],
            otherwise: '弱'
          }
        ]
      }
    }
  })
  assert.strictEqual(dsSaved.status, 200)
  const dsMeta = dsSaved.body.theory.datasets.find((d) => d.id === 'ds-test')
  assert.strictEqual(dsMeta.fields.length, 3)
  assert.strictEqual(dsMeta.rowCount, 2, '列表只给行数，不带行数据')
  const ds = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-test' } })).body.theory.dataset
  assert.strictEqual(ds.rows[0].values.f1, 1200, '数值字段应转成数字')
  assert.deepStrictEqual(ds.rows[0].tags, ['机构', '白酒'])
  assert.strictEqual(ds.rows[0].date, '2026-12-01', 'as-of 日期应保留')
  assert.strictEqual(ds.rows[1].date, '', '非法日期应清空而不是存脏值')
  assert.strictEqual(ds.rows[1].values.f1, undefined, '非数字不落脏值')
  assert.strictEqual(ds.derived.length, 1)
  assert.strictEqual(ds.derived[0].rules.length, 1, '引用不存在字段的规则应剔除')
  assert.strictEqual(ds.derived[0].otherwise, '弱')
  assert.strictEqual(ds.kind, 'eval27', '数据集类型应保留')

  // 27 组合评价规则：默认齐全、可改阈值、缺默认行业自动补
  const ev0 = (await get('/theory/state')).body.theory.eval27
  assert.strictEqual(ev0.combos.length, 27, '默认应有 27 条组合')
  assert.ok(ev0.industries.some((i) => i.name === '银行'), '默认应含银行阈值')
  const rulesSaved = await post('/theory/action', {
    type: 'saveEval27',
    payload: { rules: { volume: { low: 0.5, mid: 2 }, industries: [{ name: '测试行业', turnLow: 2, turnMid: 5, ampLow: 1, ampMid: 2 }], combos: [] } }
  })
  assert.strictEqual(rulesSaved.status, 200)
  const ev1 = rulesSaved.body.theory.eval27
  assert.strictEqual(ev1.volume.low, 0.5)
  assert.ok(ev1.industries.some((i) => i.name === '测试行业'))
  assert.ok(ev1.industries.some((i) => i.name === '默认'), '缺少默认行业时应自动补')
  assert.strictEqual(ev1.combos.length, 27, '组合为空时回落到内置 27 条')
  console.log('OK 27 组合评价：默认 27 条 / 阈值可改 / 默认行业兜底')
  const dsBad = await post('/theory/action', { type: 'saveDataset', payload: { dataset: { name: '   ' } } })
  assert.strictEqual(dsBad.status, 400)
  const dsDel = await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-test' } })
  assert.ok(!dsDel.body.theory.datasets.some((d) => d.id === 'ds-test'), '删除后不应再有 ds-test')
  assert.ok(dsDel.body.theory.datasets.some((d) => d.id === 'ds-positions'), '应自动生成「持仓」表')
  console.log('OK 数据库：数据集 / 字段类型 / 数值转换 / 标签 / 删除')

  // 持仓表：由持仓页自动生成，最后一列归档
  const posTable = (await get('/theory/state')).body.theory.datasets.find((d) => d.id === 'ds-positions')
  assert.ok(posTable, '应自动生成「持仓」表')
  assert.ok(posTable.fields.some((f) => f.label === '归档'), '持仓表应有归档列')
  const posState = (await get('/positions/state')).body.state
  const posFull = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-positions' } })).body.theory.dataset
  const ledgerCount = (posState.stocks || []).reduce((n, s) => n + ((s.records || []).length), 0)
  assert.strictEqual(posFull.rows.length, ledgerCount, '持仓表行数应与成交记录一致')
  console.log('OK 持仓表：自动生成 / 含归档列')

  // 1b. 库结构 + 只读 SQL
  const inspected = await post('/theory/action', { type: 'inspectDb' })
  const tableNames = inspected.body.theory.dbInfo.tables.map((t) => t.name)
  assert.ok(tableNames.includes('datasets') && tableNames.includes('dataset_rows'), '应能列出 SQLite 表')
  assert.ok(inspected.body.theory.dbInfo.path.endsWith('.sqlite'), '应返回库文件路径')
  const queried = await post('/theory/action', { type: 'queryDb', payload: { sql: 'SELECT name FROM datasets' } })
  assert.ok(Array.isArray(queried.body.theory.lastQuery.rows), 'SELECT 应返回行')
  const writeQuery = await post('/theory/action', { type: 'queryDb', payload: { sql: 'DELETE FROM datasets' } })
  assert.strictEqual(writeQuery.status, 400, '写操作应被拒绝')
  console.log('OK 库结构：列出表 / 只读 SELECT / 拒绝写 SQL')

  // 2. 文件源：扫描目录 → 建数据集 → 改文件 → 同步
  const filesDir = join(dir, 'csv')
  mkdirSync(filesDir, { recursive: true })
  const csvPath = join(filesDir, 'test.csv')
  writeFileSync(csvPath, '股票,量比,换手率\nA,1.2,3.4\nB,0.5,1.1\n', 'utf8')
  const scan = await post('/theory/action', { type: 'scanDir', payload: { dir: filesDir } })
  assert.ok(scan.body.theory.lastScan.files.some((f) => f.name === 'test.csv'), '扫描应找到 csv')
  const created = await post('/theory/action', { type: 'createFileDataset', payload: { path: csvPath, name: '文件测试' } })
  const fileDs = created.body.theory.datasets.find((d) => d.name === '文件测试')
  assert.ok(fileDs, '应建出文件源数据集')
  assert.strictEqual(fileDs.fields.length, 3)
  assert.strictEqual(fileDs.rowCount, 2, '列表应有行数')
  assert.strictEqual((await getDataset(fileDs.id)).rows.length, 2, 'getDataset 应返回 2 行')
  assert.strictEqual(fileDs.fields[1].type, 'number', '数值列应识别为 number')
  assert.strictEqual(fileDs.fileSource.path, csvPath, '应记录文件路径')
  writeFileSync(csvPath, '股票,量比,换手率\nA,1.2,3.4\nB,0.5,1.1\nC,2,2\n', 'utf8')
  const synced = await post('/theory/action', { type: 'syncFileDataset', payload: { id: fileDs.id } })
  assert.strictEqual((await getDataset(fileDs.id)).rows.length, 3, '同步后应读入新增行')
  const againFile = await post('/theory/action', { type: 'createFileDataset', payload: { path: csvPath, name: '文件测试' } })
  assert.strictEqual(againFile.body.theory.datasets.filter((d) => d.fileSource && d.fileSource.path === csvPath).length, 1, '同一文件重复点不应多建表')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: fileDs.id } })
  const minCsv = join(filesDir, 'min.csv')
  writeFileSync(minCsv, '时间,收盘,最低,总手,金额\n2025-01-02 09:31,1,1,10,1000\n2025-01-02 09:32,2,2,10,2000\n', 'utf8')
  await post('/theory/action', { type: 'createFileDataset', payload: { path: minCsv, name: '分钟测试' } })
  const minDs = (await get('/theory/state')).body.theory.datasets.find((d) => d.name === '分钟测试')
  const minFull = (await post('/theory/action', { type: 'getDataset', payload: { id: minDs.id } })).body.theory.dataset
  assert.strictEqual(minFull.rows[0].date, '2025-01-02', '应从「时间」列解析出日期')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: minDs.id } })

  // GBK 导出（同花顺）：字节恰好也能被 UTF-8 解成怪字符，应该按 GBK 解
  const gbkCsv = join(filesDir, 'gbk.csv')
  // "时间,收盘\n2026-10-08,四,1" —— 时间列带引号与逗号
  writeFileSync(gbkCsv, Buffer.concat([
    Buffer.from('cab1bce42ccad5c5cc0d0a', 'hex'),
    Buffer.from('22323032362d31302d30382ccbc4222c310d0a', 'hex')
  ]))
  await post('/theory/action', { type: 'createFileDataset', payload: { path: gbkCsv, name: 'GBK测试' } })
  const gbkDs = (await get('/theory/state')).body.theory.datasets.find((d) => d.name === 'GBK测试')
  const gbkFull = (await post('/theory/action', { type: 'getDataset', payload: { id: gbkDs.id } })).body.theory.dataset
  assert.strictEqual(gbkFull.fields[0].label, '时间', 'GBK 表头应正确解码')
  assert.strictEqual(gbkFull.fields[1].label, '收盘')
  assert.strictEqual(gbkFull.rows[0].date, '2026-10-08', '带逗号的引号时间列也应解析日期')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: gbkDs.id } })

  // 千分位逗号数字列应转成数字
  const commaCsv = join(filesDir, 'comma.csv')
  writeFileSync(commaCsv, 'time,price\n2025-01-02 09:31,"1,862"\n2025-01-02 09:32,"2,000"\n', 'utf8')
  await post('/theory/action', { type: 'createFileDataset', payload: { path: commaCsv, name: '逗号数字' } })
  const commaDs = (await get('/theory/state')).body.theory.datasets.find((d) => d.name === '逗号数字')
  const commaFull = (await post('/theory/action', { type: 'getDataset', payload: { id: commaDs.id } })).body.theory.dataset
  assert.strictEqual(commaFull.fields[1].type, 'number', '带千分位的列应识别为数值')
  assert.strictEqual(commaFull.rows[0].values[commaFull.fields[1].key], 1862, '千分位逗号应转成数字')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: commaDs.id } })
  await post('/theory/action', {
    type: 'saveDataset',
    payload: { dataset: { id: 'dup-a', name: '重复A', fields: [{ key: 'f_x', label: 'x', type: 'text' }], rows: [{ values: { f_x: '1' } }], fileSource: { path: csvPath, name: 'test.csv', syncedAt: '' } } }
  })
  await post('/theory/action', {
    type: 'saveDataset',
    payload: { dataset: { id: 'dup-b', name: '重复B', fields: [{ key: 'f_x', label: 'x', type: 'text' }], rows: [{ values: { f_x: '1' } }, { values: { f_x: '2' } }], fileSource: { path: csvPath, name: 'test.csv', syncedAt: '' } } }
  })
  const deduped = await get('/theory/state')
  const dupList = deduped.body.theory.datasets.filter((d) => d.fileSource && d.fileSource.path === csvPath)
  assert.strictEqual(dupList.length, 1, '同路径多张表应自动合并成一张')
  assert.strictEqual(dupList[0].rowCount, 2, '应保留行数最多的那张')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: dupList[0].id } })
  console.log('OK 去重：同路径多张表合并为一张')
  console.log('OK 文件源：扫描 / 建表 / 改文件后同步')

  // 2b. 字段输出 → 数据库 → 持仓表头
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-out', kind: 'standard', standardId: 'std-band-amp',
        inputMap: { amp: 'in_amp', industry: 'in_industry' },
        name: '振幅输出测试',
        fields: [
          { key: 'f_stock', label: '股票', type: 'text' },
          { key: 'in_industry', label: '行业', type: 'enum' },
          { key: 'in_amp', label: '振幅', type: 'number' }
        ],
        rows: [{ id: 'r1', date: '2026-12-01', values: { f_stock: '示例股票A', in_industry: '银行', in_amp: 1 } }]
      }
    }
  })
  const addCol = await post('/positions/action', {
    type: 'addColumn',
    payload: { label: '振幅档位', source: { kind: 'standard', standardId: 'std-band-amp', output: 'band' } }
  })
  const pubCol = addCol.body.state.columns.find((c) => c.label === '振幅档位')
  assert.ok(pubCol && pubCol.source, '应建出引用列')
  const publishedState = await get('/positions/state')
  const pubStock = publishedState.body.state.stocks.find((s) => s.name === '示例股票A')
  assert.strictEqual(pubStock.published[pubCol.key], '低', '1% 振幅应落在低档')
  const hidden = await post('/positions/action', {
    type: 'updateColumn',
    payload: { key: pubCol.key, patch: { visible: false, desc: '引用字段说明' } }
  })
  const hiddenCol = hidden.body.state.columns.find((c) => c.key === pubCol.key)
  assert.strictEqual(hiddenCol.visible, false, '列应可隐藏')
  assert.strictEqual(hiddenCol.desc, '引用字段说明', '列说明应可改')
  await post('/positions/action', { type: 'deleteColumn', payload: { key: pubCol.key } })
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-out' } })
  const bigRows = Array.from({ length: 400 }, () => ({ date: '2026-12-01', values: { f_x: 1 } }))
  const big = await post('/theory/action', {
    type: 'saveDataset',
    payload: { dataset: { id: 'ds-big', name: '大表', fields: [{ key: 'f_x', label: 'x', type: 'number' }], rows: bigRows } }
  })
  assert.strictEqual((await getDataset('ds-big')).rows.length, 400, '400 行不应因行 id 冲突失败')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-big' } })
  console.log('OK 大数据集：400 行 id 唯一，不再 UNIQUE 冲突')

  // 回测：逐行流式读取，返回汇总 + 前 50 行样本
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-bt', kind: 'standard', standardId: 'std-band-amp',
        inputMap: { amp: 'in_amp', industry: 'in_industry' },
        name: '回测数据',
        fields: [
          { key: 'in_industry', label: '行业', type: 'enum', options: ['银行'] },
          { key: 'in_amp', label: '振幅', type: 'number' }
        ],
        rows: [
          { values: { in_industry: '银行', in_amp: 1 } },
          { values: { in_industry: '银行', in_amp: 5 } },
          { values: { in_industry: '银行', in_amp: 10 } }
        ]
      }
    }
  })
  const bt = await post('/theory/action', { type: 'runBacktest', payload: { standardId: 'std-band-amp', datasetId: 'ds-bt' } })
  const btRun = bt.body.theory.backtests[0]
  assert.strictEqual(btRun.summary.rows, 3, '应逐行读 3 行')
  assert.strictEqual(btRun.summary.computed, 3, '3 行都应有输出')
  assert.strictEqual(btRun.summary.band.low, 1, '1% 应落低档')
  assert.strictEqual(btRun.summary.band.high, 2, '5%/10% 应落高档')
  assert.strictEqual(btRun.sample.length, 3, '样本应保留逐行输入输出')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-bt' } })
  console.log('OK 回测：流式逐行 + 汇总 + 样本')

  // 策略卡回测：条件 + 未来 N 日收益
  await post('/theory/action', {
    type: 'saveCard',
    payload: { card: { id: 'card-bt', name: '回测用卡', action: 'buy', ifText: '价格 > 10', conditions: [{ field: 'f_price', op: '>', value: 10 }] } }
  })
  const cardId2 = 'card-bt'
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-bt2', name: '卡回测数据',
        fields: [{ key: 'f_price', label: '收盘价', type: 'number' }],
        rows: [{ values: { f_price: 10 } }, { values: { f_price: 11 } }, { values: { f_price: 12 } }]
      }
    }
  })
  const btCard = await post('/theory/action', {
    type: 'runBacktest',
    payload: {
      cardId: cardId2, datasetId: 'ds-bt2', priceField: 'f_price', direction: 'buy', holdDays: 1
    }
  })
  const cardRun = btCard.body.theory.backtests[0]
  assert.strictEqual(cardRun.mode, 'card')
  assert.strictEqual(cardRun.summary.signals, 1, '只有 11→12 这一笔有未来 1 日')
  assert.ok(Math.abs(cardRun.summary.avgReturn - (12 / 11 - 1)) < 1e-9, '收益应为 12/11-1')
  await post('/theory/action', {
    type: 'saveCard',
    payload: { card: { id: 'card-sell', name: '卖出信号卡', action: 'sell', conditions: [{ field: 'f_price', op: '>', value: 10 }] } }
  })
  const btSell = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: 'card-sell', datasetId: 'ds-bt2', priceField: 'f_price', holdDays: 1 }
  })
  const sellRun = btSell.body.theory.backtests[0]
  assert.strictEqual(sellRun.direction, 'sell')
  assert.ok(Math.abs(sellRun.summary.avgReturn + (12 / 11 - 1)) < 1e-9, '卖出信号测试：涨了算错')
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-sell', keepLogs: true } })
  await post('/theory/action', {
    type: 'saveCard',
    payload: { card: { id: 'card-open', name: '开仓卡', action: 'buy', conditions: [{ field: 'f_price', op: '>=', value: 10 }] } }
  })
  await post('/theory/action', {
    type: 'saveCard',
    payload: { card: { id: 'card-close', name: '平仓卡', action: '卖出', conditions: [{ field: 'f_price', op: '<', value: 11 }] } }
  })
  const btPair = await post('/theory/action', {
    type: 'runBacktest',
    payload: { pairOpenCardId: 'card-open', pairCloseCardId: 'card-close', datasetId: 'ds-bt2', priceField: 'f_price' }
  })
  assert.strictEqual(btPair.body.theory.backtests[0].mode, 'pair')
  assert.ok(btPair.body.theory.backtests[0].summary.trades >= 1, '配对回测应有交易')
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-open', keepLogs: true } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-close', keepLogs: true } })
  console.log('OK 配对回测：开仓卡 → 平仓卡')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-bt2' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-bt', keepLogs: true } })
  console.log('OK 策略卡回测：条件求值 + 未来 N 日收益')

  // 策略卡多组标签：先选字段再选值
  const cardTags = await post('/theory/action', {
    type: 'saveCard',
    payload: { card: { id: 'card-tags', name: '标签卡', action: 'wait', tags: [{ standardId: 'std-band-amp', value: '游资' }, { standardId: '', value: '机构' }] } }
  })
  assert.strictEqual(cardTags.body.theory.cards.find((c) => c.id === 'card-tags').tags.length, 2, '多组标签应保存')
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-tags', keepLogs: true } })
  console.log('OK 策略卡：多组字段标签')

  // 回测草稿：保存 / 删除（回测页的条目，不动策略卡）
  const draftSaved = await post('/theory/action', {
    type: 'saveDraft',
    payload: { draft: { id: 'draft-test', cardId: 'card-bt', datasetId: 'ds-bt2', priceField: 'f_price', direction: 'sell', holdDays: 30, conditions: [{ field: 'f_price', op: '>', value: 10 }] } }
  })
  assert.ok(draftSaved.body.theory.drafts.some((d) => d.id === 'draft-test'), '草稿应保存')
  const draftDeleted = await post('/theory/action', { type: 'deleteDraft', payload: { id: 'draft-test' } })
  assert.ok(!draftDeleted.body.theory.drafts.some((d) => d.id === 'draft-test'), '草稿应删除')
  console.log('OK 回测草稿：保存 / 删除')

  // 处理规则：存在表上，可复用
  await post('/theory/action', {
    type: 'saveDataset',
    payload: { dataset: { id: 'ds-rule', name: '规则测试', fields: [{ key: 'f_x', label: 'x', type: 'number' }], rows: [{ values: { f_x: 1 } }] } }
  })
  await post('/theory/action', {
    type: 'saveRule',
    payload: { datasetId: 'ds-rule', rule: { id: 'rule-1', name: '算均价线', description: '成交额除以成交量', logic: '{"steps":[]}' } }
  })
  // 重复保存同名同逻辑（无 id）不应产生第二条
  await post('/theory/action', {
    type: 'saveRule',
    payload: { datasetId: 'ds-rule', rule: { name: '算均价线', description: '成交额除以成交量', logic: '{"steps":[]}' } }
  })
  const ruleState = await get('/theory/state')
  const ruleDs = ruleState.body.theory.datasets.find((d) => d.id === 'ds-rule')
  assert.strictEqual(ruleDs.rules.length, 1, '规则应存在表上')
  assert.strictEqual(ruleDs.rules[0].name, '算均价线')
  await post('/theory/action', { type: 'deleteRule', payload: { datasetId: 'ds-rule', id: 'rule-1' } })
  const ruleState2 = await get('/theory/state')
  assert.strictEqual(ruleState2.body.theory.datasets.find((d) => d.id === 'ds-rule').rules.length, 0, '规则应可删除')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-rule' } })
  console.log('OK 处理规则：存表上 / 可删 / 待执行器')

  // 规则执行器：均价线 / RSI / 前低 / 量比
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-calc', name: '加工测试',
        fields: [
          { key: 'f_time', label: '时间', type: 'text' },
          { key: 'f_close', label: '收盘', type: 'number' },
          { key: 'f_low', label: '最低', type: 'number' },
          { key: 'f_vol', label: '总手', type: 'number' },
          { key: 'f_amt', label: '金额', type: 'number' }
        ],
        rows: [
          { values: { f_time: '2025-01-02 09:31', f_close: 1, f_low: 1, f_vol: 10, f_amt: 1000 } },
          { values: { f_time: '2025-01-02 09:32', f_close: 2, f_low: 2, f_vol: 10, f_amt: 2000 } },
          { values: { f_time: '2025-01-03 09:31', f_close: 3, f_low: 3, f_vol: 10, f_amt: 3000 } },
          { values: { f_time: '2025-01-03 09:32', f_close: 4, f_low: 4, f_vol: 10, f_amt: 4000 } }
        ]
      }
    }
  })
  await post('/theory/action', {
    type: 'saveRule',
    payload: {
      datasetId: 'ds-calc',
      rule: {
        id: 'rule-calc', name: '日内四件套', description: '算均价线、RSI、前低、量比',
        logic: JSON.stringify({
          steps: [
            { op: 'vwap', amount: '金额', volume: '总手', unit: '手', out: '均价线' },
            { op: 'rsi', source: '收盘', period: 2, out: 'RSI2' },
            { op: 'lowest', source: '最低', mode: 'today', out: '前低' },
            { op: 'volratio', source: '总手', period: 2, out: '量比2' }
          ]
        })
      }
    }
  })
  const calcApplied = await post('/theory/action', { type: 'applyRule', payload: { datasetId: 'ds-calc', id: 'rule-calc' } })
  assert.deepStrictEqual(calcApplied.body.theory.lastRule.added, ['均价线', 'RSI2', '前低', '量比2'])
  const calcDs = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-calc' } })).body.theory.dataset
  const byLabel = (label) => calcDs.fields.find((f) => f.label === label).key
  assert.strictEqual(calcDs.rows[1].values[byLabel('均价线')], 1.5, '第 2 分钟累计均价应为 1.5')
  assert.strictEqual(calcDs.rows[3].values[byLabel('均价线')], 3.5, '次日累计均价应为 3.5')
  assert.strictEqual(calcDs.rows[2].values[byLabel('RSI2')], 100, '连续上涨 RSI 应为 100')
  assert.strictEqual(calcDs.rows[2].values[byLabel('量比2')], 1, '量比应为 1')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-calc' } })
  console.log('OK 规则执行器：均价线 / RSI / 前低 / 量比')
  console.log('OK 字段输出：按股票名取最新行，持仓引用列算出「低」')

  // 默认删卡：连关联日志一起删
  await post('/theory/action', { type: 'addInbox', payload: { text: '再建一张', tag: 'idea' } })
  const inbox2 = (await get('/theory/state')).body.theory.inbox
  const again = await post('/theory/action', { type: 'convertInbox', payload: { id: inbox2[0].id, to: 'card' } })
  const card2 = again.body.theory.cards[0].id
  await post('/theory/action', {
    type: 'saveLog',
    payload: { log: { date: '2026-12-02', symbol: '示例股票B', cardId: card2, planned: false, deviation: '追高', pnl: -80 } }
  })
  const wiped = await post('/theory/action', { type: 'deleteCard', payload: { id: card2 } })
  assert.strictEqual(wiped.body.theory.cards.length, 0)
  assert.strictEqual(wiped.body.theory.logs.length, 1)
  console.log('OK 理论库联动：转化草稿 / 自定义标签保留 / 阶段字段 / 删卡可保留日志 / 孤儿日志不再被丢')

  // ===== AI 分析：搜索 / 添加 / 拉行情 / 模型分析 / 追问 / 提示词 =====
  aiRealFetch = globalThis.fetch
  const testBars = []
  for (let i = 0; i < 70; i++) {
    const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)
    const close = 10 + i * 0.1
    testBars.push([date, (close - 0.05).toFixed(2), close.toFixed(2), (close + 0.1).toFixed(2),
      (close - 0.1).toFixed(2), String(1000 + i), '0', '1.5', '1.0', '0.1', '0.5'].join(','))
  }
  const testTrends = Array.from({ length: 30 }, (_, i) => {
    const minutes = 30 + i
    const hh = String(9 + Math.floor(minutes / 60)).padStart(2, '0')
    const mm = String(minutes % 60).padStart(2, '0')
    const price = (10 + Math.sin(i / 4) * 0.05).toFixed(2)
    return ['2026-12-08 ' + hh + ':' + mm, price, price, price, price, '100', '100000', '10.02'].join(',')
  })
  globalThis.fetch = async (url, opts) => {
    const target = String(url)
    if (target.includes('searchapi.eastmoney.com')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          QuotationCodeTable: {
            Data: [
              { Code: '600000', Name: '浦发银行', QuoteID: '1.600000', SecurityTypeName: '沪A', Classify: 'AStock' },
              { Code: '600000', Name: '浦发银行', QuoteID: '1.600000', SecurityTypeName: '沪A', Classify: 'AStock' }
            ]
          }
        })
      }
    }
    if (target.includes('/kline/get')) {
      return { ok: true, status: 200, json: async () => ({ data: { name: '浦发银行', klines: testBars } }) }
    }
    if (target.includes('/trends2/get')) {
      return {
        ok: true, status: 200,
        json: async () => ({ data: { name: '浦发银行', preClose: 10, decimal: 2, trends: testTrends } })
      }
    }
    return aiRealFetch(url, opts)
  }

  const aiFirst = await get('/ai/state')
  assert.ok(aiFirst.body.ok, 'AI 状态应可读')
  assert.strictEqual(aiFirst.body.ai.stocks.length, 0)
  assert.ok(aiFirst.body.ai.prompts.daily.includes('日线'), '日线提示词应有默认值')

  const aiSearch = await post('/ai/action', { type: 'searchStock', payload: { q: '浦发' } })
  assert.strictEqual(aiSearch.status, 200)
  assert.strictEqual(aiSearch.body.ai.search.results.length, 1, '搜索结果应按 quoteId 去重')
  assert.strictEqual(aiSearch.body.ai.search.results[0].quoteId, '1.600000')

  const aiAdded = await post('/ai/action', {
    type: 'addStock',
    payload: { code: '600000', name: '浦发银行', quoteId: '1.600000', market: '沪A' }
  })
  assert.strictEqual(aiAdded.body.ai.stocks.length, 1)
  const aiId = aiAdded.body.ai.stocks[0].id
  assert.ok(existsSync(join(dir, 'ai.json')), 'ai.json 应落盘')

  const aiDaily = await post('/ai/action', { type: 'analyze', payload: { id: aiId, period: 'daily' } })
  const dailyMessages = aiDaily.body.ai.stocks[0].messages
  assert.strictEqual(dailyMessages.length, 1, '不带文字时只新增一条 AI 回复')
  assert.strictEqual(dailyMessages[0].role, 'assistant')
  assert.ok(dailyMessages[0].text.includes('偏多'), '应保存模型结论')
  assert.ok(dailyMessages[0].snapshot, '应保存行情快照')
  assert.ok(dailyMessages[0].snapshot.indicators.ma60 !== null, '70 根日线应能算 MA60')
  assert.ok(dailyMessages[0].snapshot.indicators.rsi6 !== null, '应算 RSI6')

  const aiMinute = await post('/ai/action', { type: 'analyze', payload: { id: aiId, period: 'minute', text: '重点看 RSI' } })
  const minuteMessages = aiMinute.body.ai.stocks[0].messages
  assert.strictEqual(minuteMessages.length, 3, '带文字时应先记用户消息')
  assert.strictEqual(minuteMessages[1].role, 'user')
  assert.strictEqual(minuteMessages[1].text, '重点看 RSI')
  assert.strictEqual(minuteMessages[2].snapshot.period, 'minute')
  assert.strictEqual(minuteMessages[2].snapshot.asOf, '2026-12-08 09:59', '分时 asOf 应是最新分钟，不是开盘时间')
  assert.ok(minuteMessages[2].snapshot.indicators.rsi6 !== null, '分时应算分钟 RSI')

  const aiPrompts = await post('/ai/action', { type: 'savePrompts', payload: { prompts: { minute: '只关注 RSI' } } })
  assert.strictEqual(aiPrompts.body.ai.prompts.minute, '只关注 RSI')
  assert.strictEqual(aiPrompts.body.ai.prompts.daily, aiFirst.body.ai.prompts.daily, '没改的周期保持原样')
  const aiPromptReset = await post('/ai/action', { type: 'resetPrompts' })
  assert.ok(aiPromptReset.body.ai.prompts.minute.includes('RSI'), '恢复默认应回到内置提示词')

  const aiAsk = await post('/ai/action', { type: 'ask', payload: { id: aiId, text: '那支撑位呢' } })
  const askedMessages = aiAsk.body.ai.stocks[0].messages
  assert.ok(askedMessages.length >= 5, '追问应追加用户和助手消息')
  assert.strictEqual(askedMessages[askedMessages.length - 1].role, 'assistant')

  // 模型失败时不留白：错误写进对话
  const workingLlm = ctx.llm
  ctx.llm = { stream: async () => { throw new Error('模型超时') } }
  const aiFailed = await post('/ai/action', { type: 'analyze', payload: { id: aiId, period: 'daily' } })
  ctx.llm = workingLlm
  const failedLast = aiFailed.body.ai.stocks[0].messages.slice(-1)[0]
  assert.strictEqual(failedLast.failed, true)
  assert.ok(failedLast.text.includes('模型超时'))

  const aiRemoved = await post('/ai/action', { type: 'removeStock', payload: { id: aiId } })
  assert.strictEqual(aiRemoved.body.ai.stocks.length, 0)
  console.log('OK AI 分析：搜索 / 添加 / 日线+分时行情 / 模型分析 / 追问 / 提示词 / 失败落提示')

  console.log('\nALL PASS')
} finally {
  server.close()
  if (aiRealFetch) globalThis.fetch = aiRealFetch
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch { /* ignore */ }
  }
  rmSync(dir, { recursive: true, force: true })
}
