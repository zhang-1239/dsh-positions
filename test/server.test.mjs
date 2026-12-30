import http from 'node:http'
import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert'
import { apply, __test } from '../index.js'
import {
  defaultMarketConfig,
  normalizeMarketConfig,
  configHash,
  evaluateMarketEnv,
  buildEnvHistory,
  resolveFilter,
  marketEnvForEntry,
  marketAllowsEntry
} from '../regime.js'

const dir = mkdtempSync(join(tmpdir(), 'positions-test-'))
const routes = []
const disposers = []
const llmState = {
  calls: 0,
  text: '{"conclusion":"偏多","action":"持有","key":"支撑10.20/压力11.00"}',
  fail: ''
}
const ctx = {
  effect: (fn) => {
    const disposer = fn()
    if (typeof disposer === 'function') disposers.push(disposer)
  },
  logger: { info: () => {}, warn: () => {} },
  webServer: { register: (route) => { routes.push(route) } }
}

apply(ctx, { dataDir: dir })
const registered = routes.find((r) => r.path === '/positions')
assert.ok(registered, 'webServer.register 未被调用')
assert.strictEqual(registered.path, '/positions')
assert.strictEqual(registered.kind, 'prefix')
assert.ok(routes.some((r) => r.path === '/theory'), '理论库路由应已注册')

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
  const unitSaved = await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: 'card-unit-test', name: '固定值单位测试卡', action: 'wait',
        entryGroups: [{ logic: 'and', conditions: [{ field: '日内开涨幅', op: '<=', value: '-2' }] }],
        exitGroups: [{ logic: 'and', conditions: [{ field: '现价', op: '>=', value: '10', valueUnit: '元' }] }]
      }
    }
  })
  const unitCard = unitSaved.body.theory.cards.find((c) => c.id === 'card-unit-test')
  assert.strictEqual(unitCard.entryGroups[0].conditions[0].valueUnit, '%', '百分比字段的固定值应默认带 % 单位')
  assert.strictEqual(unitCard.exitGroups[0].conditions[0].valueUnit, '元', '手动选择的固定值单位应保留')
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-unit-test', keepLogs: true } })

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

  // 持仓镜像表：不能删、不能直接改、不能加加工列
  const delPos = await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-positions' } })
  assert.strictEqual(delPos.status, 400, '「持仓」表不允许删除')
  assert.ok(String(delPos.body.error).indexOf('自动生成') >= 0, '应说明是持仓页自动生成的：' + delPos.body.error)
  const savePos = await post('/theory/action', {
    type: 'saveDataset',
    payload: { dataset: { id: 'ds-positions', name: '持仓', fields: [{ key: 'f_x', label: 'x', type: 'text' }], rows: [] } }
  })
  assert.strictEqual(savePos.status, 400, '「持仓」表不允许直接保存')
  const colPos = await post('/theory/action', { type: 'applyColumn', payload: { datasetId: 'ds-positions', op: 'minuteindex', out: '分钟号' } })
  assert.strictEqual(colPos.status, 400, '「持仓」表不允许补加工列（会被同步抹掉）')
  console.log('OK 持仓表只读：删/改/补列都被挡住')

  // 持仓表自定义字段 → 表头管理刷新 → 值回填到镜像表
  const addField = await post('/positions/action', { type: 'addPositionsField', payload: { label: '行业' } })
  assert.strictEqual(addField.body.state.positionsFields.length, 1, '应记下自定义字段')
  const pfKey = addField.body.state.positionsFields[0].key
  assert.ok(addField.body.state.columns.some((c) => c.key === pfKey && !c.builtin), '加字段时应自动加到持仓页表头（否则没地方填值）')
  const afterField = await get('/theory/state')
  const posDs2 = afterField.body.theory.datasets.find((d) => d.id === 'ds-positions')
  assert.ok(posDs2.fields.some((f) => f.label === '行业' && f.key === pfKey), '镜像表应带上新字段：' + JSON.stringify(posDs2.fields.map((f) => f.label)))
  const syncCols = await post('/positions/action', { type: 'syncColumnsFromPositions', payload: {} })
  assert.deepStrictEqual(syncCols.body.state.lastColumnSync.added, [], '加字段时已自动加到表头，再刷新不应重复加')
  assert.ok(syncCols.body.state.columns.some((c) => c.key === pfKey && !c.builtin), '列 key 应与镜像字段一致（值才对得上）')
  // 表头里被删掉后，刷新应能补回来
  await post('/positions/action', { type: 'deleteColumn', payload: { key: pfKey } })
  const syncBack = await post('/positions/action', { type: 'syncColumnsFromPositions', payload: {} })
  assert.deepStrictEqual(syncBack.body.state.lastColumnSync.added, ['行业'], '表头缺列时刷新应补回来')
  const againSync = await post('/positions/action', { type: 'syncColumnsFromPositions', payload: {} })
  assert.deepStrictEqual(againSync.body.state.lastColumnSync.added, [], '重复刷新不应重复加列')
  await post('/positions/action', { type: 'setField', payload: { name: '示例股票A', key: pfKey, value: '半导体' } })
  const withValue = await get('/theory/state')
  const posDs3 = withValue.body.theory.datasets.find((d) => d.id === 'ds-positions')
  const fullRows = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-positions' } })).body.theory.dataset.rows
  assert.ok(fullRows.some((r) => r.values.f_stock === '示例股票A' && r.values[pfKey] === '半导体'), '镜像表应回填每只股票的自定义字段值')
  const refreshed = await post('/positions/action', { type: 'refreshPositionsMirror', payload: {} })
  assert.strictEqual(refreshed.status, 200, '刷新持仓镜像表应成功')
  assert.strictEqual(refreshed.body.refreshed, true, '应真的重建了一次')
  await post('/positions/action', { type: 'deletePositionsField', payload: { key: pfKey } })
  const afterDelete = await get('/theory/state')
  const posDs4 = afterDelete.body.theory.datasets.find((d) => d.id === 'ds-positions')
  assert.ok(!posDs4.fields.some((f) => f.key === pfKey), '删掉自定义字段后镜像表不应再有这列')
  await post('/positions/action', { type: 'deleteColumn', payload: { key: pfKey } })
  console.log('OK 持仓表自定义字段：加字段 → 表头刷新 → 填值 → 镜像回填 → 删除')

  // 自定义字段的规则/释义：可保存、记调整记录；AI 生成在没模型时应报错而不是崩
  const addField2 = await post('/positions/action', { type: 'addPositionsField', payload: { label: '今年至今收益' } })
  const pf2 = addField2.body.state.positionsFields.find((f) => f.label === '今年至今收益')
  const metaSave = await post('/positions/action', {
    type: 'savePositionsFieldMeta',
    payload: { key: pf2.key, desc: '（现价 ÷ 年初收盘 − 1）× 100%', formula: '今年至今收益 = 现价 / 年初收盘 × 100 - 100' }
  })
  assert.strictEqual(metaSave.status, 200, '应能保存字段规则')
  const savedField = metaSave.body.state.positionsFields.find((f) => f.key === pf2.key)
  assert.strictEqual(savedField.desc, '（现价 ÷ 年初收盘 − 1）× 100%')
  assert.strictEqual(savedField.history.length, 1, '保存应记一条调整记录')
  const metaReload = await get('/positions/state')
  assert.strictEqual(metaReload.body.state.positionsFields.find((f) => f.key === pf2.key).desc, '（现价 ÷ 年初收盘 − 1）× 100%', '字段规则应落盘')
  const aiNoModel = await post('/positions/action', { type: 'aiPositionsFieldRule', payload: { key: pf2.key } })
  assert.strictEqual(aiNoModel.status, 400, '没模型时 AI 生成应报错')
  await post('/positions/action', { type: 'deletePositionsField', payload: { key: pf2.key } })
  // 表达式求值：只支持 + - * / 括号 + 变量
  assert.strictEqual(__test.evalStockExpr('(1+2)*3', {}), 9, '四则运算 + 括号')
  assert.strictEqual(__test.evalStockExpr('(现价*累计数量-累计投入)/累计投入*100', { 现价: 10, 累计数量: 200, 累计投入: 1800 }), 11.1111, '带变量')
  assert.strictEqual(__test.evalStockExpr('1/0', {}), null, '除零返回 null')
  assert.strictEqual(__test.evalStockExpr('1+', {}), null, '语法不完整返回 null')
  assert.strictEqual(__test.evalStockExpr('恶意代码(1)', {}), null, '不认识的变量算不出来')
  const vars = __test.stockCalcVars({ price: 10, records: [{ side: '买入', price: 9, qty: 200, fee: 0 }] })
  assert.strictEqual(vars.累计数量, 200)
  assert.strictEqual(vars.累计投入, 1800)
  assert.strictEqual(vars.市值, 2000)
  assert.strictEqual(vars.盈亏, 200)
  // 自定义字段填了计算规则：镜像表里由后台算出值（不再是 —）
  const addExpr = await post('/positions/action', { type: 'addPositionsField', payload: { label: '投入翻倍' } })
  const pfExpr = addExpr.body.state.positionsFields.find((f) => f.label === '投入翻倍')
  await post('/positions/action', {
    type: 'savePositionsFieldMeta',
    payload: { key: pfExpr.key, desc: '累计投入 ×2', formula: '累计投入*2', expr: '累计投入*2' }
  })
  const syncExpr = await post('/positions/action', { type: 'refreshPositionsMirror', payload: {} })
  assert.strictEqual(syncExpr.status, 200, '刷新应成功')
  const stateWithExpr = await get('/theory/state')
  const dsExpr = stateWithExpr.body.theory.datasets.find((d) => d.id === 'ds-positions')
  assert.ok((dsExpr.fields || []).some((f) => f.key === pfExpr.key), '镜像表应带这个字段')
  const rowsExpr = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-positions' } })).body.theory.dataset.rows
  const sample = rowsExpr.find((r) => r.values.f_stock === '示例股票A')
  assert.ok(sample, '应有示例股票A的行')
  const stockA = (await get('/positions/state')).body.state.stocks.find((x) => x.name === '示例股票A')
  const expectVal = __test.stockCalcVars(stockA).累计投入 * 2
  assert.ok(Number.isFinite(Number(sample.values[pfExpr.key])), '计算字段应有数值，实际：' + JSON.stringify(sample.values[pfExpr.key]))
  assert.ok(Math.abs(Number(sample.values[pfExpr.key]) - expectVal) < 1e-4, '值应 = 累计投入×2：' + sample.values[pfExpr.key] + ' vs ' + expectVal)
  const posAfterExpr = (await get('/positions/state')).body.state
  assert.ok(String(posAfterExpr.stocks.find((x) => x.name === '示例股票A').fields[pfExpr.key]) === String(sample.values[pfExpr.key]), '持仓页字段也应写回算出来的值')
  await post('/positions/action', { type: 'deletePositionsField', payload: { key: pfExpr.key } })
  console.log('OK 定制字段计算：表达式求值 + 镜像表由后台算出 + 写回持仓页')
  console.log('OK 持仓字段规则：释义/公式保存 + 调整记录 + 无模型时 AI 报错')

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
  if (!created.body.theory) console.log('IMPORT ERR', JSON.stringify(created.body))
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

  // 2c. 数据库页「选择文件导入」：浏览器选文件 → 落数据文件夹 → 建表
  const pickedCsv = Buffer.from('时间,收盘,最低,总手\n2026-10-08 09:31,1,1,10\n2026-10-08 09:32,2,2,10\n', 'utf8')
  const picked = await post('/theory/action', {
    type: 'importPickedFile',
    payload: { name: '选择导入.csv', data: 'data:text/csv;base64,' + pickedCsv.toString('base64') }
  })
  assert.ok(picked.status === 200 && picked.body.theory, '选择文件导入应成功：' + JSON.stringify(picked.body).slice(0, 200))
  const pickedFolder = (await get('/theory/state')).body.theory.dataFolder
  const pickedInfo = picked.body.theory.lastImport
  assert.ok(pickedInfo && pickedInfo.path.indexOf(pickedFolder) === 0, '原文件应存进数据文件夹')
  assert.ok(existsSync(pickedInfo.path), '原文件应落盘')
  assert.ok(pickedInfo.datasetId, '应返回新建的表 id')
  const pickedDs = (await post('/theory/action', { type: 'getDataset', payload: { id: pickedInfo.datasetId } })).body.theory.dataset
  assert.strictEqual(pickedDs.rows.length, 2, '应导入 2 行')
  assert.strictEqual(pickedDs.rows[0].date, '2026-10-08', '应从时间列解析出日期')
  const picked2 = await post('/theory/action', {
    type: 'importPickedFile',
    payload: { name: '选择导入.csv', data: Buffer.from('时间,收盘,最低,总手\n2026-10-09 09:31,3,3,10\n', 'utf8').toString('base64') }
  })
  const sameName = picked2.body.theory.datasets.filter((d) => d.name === '选择导入.csv')
  assert.strictEqual(sameName.length, 1, '同名文件再导不应多建表')
  assert.strictEqual(sameName[0].id, pickedInfo.datasetId, '应复用同一张表')
  assert.strictEqual(sameName[0].rowCount, 1, '行数应换成最新内容')
  const pickedBad = await post('/theory/action', { type: 'importPickedFile', payload: { name: 'x.exe', data: 'AAAA' } })
  assert.strictEqual(pickedBad.status, 400, '不支持的扩展名应报错')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: pickedInfo.datasetId } })
  console.log('OK 选择文件导入：落数据文件夹 / 建表 / 同名覆盖 / 拒绝非法扩展名')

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
  assert.strictEqual(btRun.sample.length, 0, '列表响应不带 sample（详情再取）')
  // 列表响应里不再带逐笔明细；点「查看详情」时用 getBacktest 单独取
  assert.deepStrictEqual(btRun.trades, [], '列表里的回测不应带逐笔 trades')
  assert.ok(btRun.tradeCount === 0 || typeof btRun.tradeCount === 'number', '应给 tradeCount')
  const detail = await post('/theory/action', { type: 'getBacktest', payload: { id: btRun.id } })
  assert.strictEqual(detail.status, 200, 'getBacktest 应成功')
  assert.strictEqual(detail.body.theory.lastRunDetail.id, btRun.id, '应返回这条回测')
  assert.strictEqual(detail.body.theory.lastRunDetail.sample.length, 3, '详情里应有逐笔明细')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-bt' } })
  console.log('OK 回测：流式逐行 + 汇总 + 样本（列表不带明细，getBacktest 取详情）')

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
    payload: { pairOpenCardId: 'card-open', pairCloseCardId: 'card-close', datasetId: 'ds-bt2', priceField: 'f_price', batchId: 'btg-pair-test' }
  })
  assert.strictEqual(btPair.body.theory.backtests[0].mode, 'pair')
  assert.strictEqual(btPair.body.theory.backtests[0].batchId, 'btg-pair-test', '配对回测应记录回测组')
  assert.ok(btPair.body.theory.backtests[0].summary.trades >= 1, '配对回测应有交易')
  const btPairSameGroup = await post('/theory/action', {
    type: 'runBacktest',
    payload: { pairOpenCardId: 'card-open', pairCloseCardId: 'card-close', datasetId: 'ds-bt2', priceField: 'f_price', holdDays: 2, batchId: 'btg-pair-test' }
  })
  assert.strictEqual(btPairSameGroup.body.theory.backtests.filter((r) => r.batchId === 'btg-pair-test').length, 2, '同组应可包含多条回测')
  const delPairGroup = await post('/theory/action', { type: 'deleteBacktestGroup', payload: { batchId: 'btg-pair-test' } })
  assert.ok(!delPairGroup.body.theory.backtests.some((r) => r.batchId === 'btg-pair-test'), '按组删除应删掉整组回测')
  assert.strictEqual(delPairGroup.body.theory.backtests.filter((r) => r.batchId === 'btg-pair-test').length, 0, '按组删除应删掉整组的所有回测')
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-open', keepLogs: true } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-close', keepLogs: true } })
  console.log('OK 配对回测：开仓卡 → 平仓卡')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-bt2' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-bt', keepLogs: true } })
  console.log('OK 策略卡回测：条件求值 + 未来 N 日收益')

  // 分钟级回测明细：开仓/平仓带时间 + 取一笔的 K 线窗口
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-min', name: '分钟K线',
        fields: [
          { key: 'm_time', label: '时间', type: 'text' },
          { key: 'm_open', label: '开盘', type: 'number' },
          { key: 'm_high', label: '最高', type: 'number' },
          { key: 'm_low', label: '最低', type: 'number' },
          { key: 'm_close', label: '收盘', type: 'number' },
          { key: 'm_vol', label: '总手', type: 'number' },
          { key: 'm_amt', label: '金额', type: 'number' }
        ],
        rows: [
          '2026-10-16 09:31', '2026-10-16 09:32', '2026-10-16 09:33', '2026-10-16 09:34', '2026-10-16 09:35'
        ].map((t, i) => ({
          date: '2026-10-16',
          values: {
            m_time: t, m_open: 1 + i * 0.01, m_high: 1.02 + i * 0.01, m_low: 0.98 + i * 0.01,
            m_close: 1.01 + i * 0.01, m_vol: 10, m_amt: 1000 * (i + 1)
          }
        }))
      }
    }
  })
  await post('/theory/action', {
    type: 'saveCard',
    payload: { card: { id: 'card-min', name: '分钟卡', action: 'buy', conditions: [{ field: 'm_close', op: '>', value: 1 }], exitConditions: [{ field: 'm_close', op: '>', value: 1.02 }], holdDays: 2 } }
  })
  const btMin = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: 'card-min', datasetId: 'ds-min', priceField: 'm_close', holdDays: 2, batchId: 'btg-min-test' }
  })
  const minRun = btMin.body.theory.backtests[0]
  assert.ok(minRun, '分钟回测应产生记录')
  assert.strictEqual(minRun.batchId, 'btg-min-test', '策略卡回测应记录回测组')
  assert.ok(minRun.ruleSnapshot && Array.isArray(minRun.ruleSnapshot.entryGroups) && Array.isArray(minRun.ruleSnapshot.exitGroups) && Array.isArray(minRun.ruleSnapshot.filters) && Array.isArray(minRun.ruleSnapshot.stopConditions),
    '策略卡回测应保存完整的规则快照（过滤/入场/出场/兜底）')
  const btRuleSnap = await post('/theory/action', {
    type: 'runBacktest',
    payload: {
      cardId: 'card-min', datasetId: 'ds-min', priceField: 'm_close', holdDays: 2, batchId: 'btg-rule-snap',
      ruleBaseSnapshot: minRun.ruleSnapshot,
      ruleSnapshot: {
        filters: [], stopConditions: [], noOvernight: false,
        entryGroups: [{ logic: 'and', conditions: [{ field: 'm_close', op: '>', value: 1.015 }] }],
        exitGroups: [{ logic: 'and', conditions: [{ field: 'm_close', op: '>', value: 1.02 }] }]
      }
    }
  })
  const snapRun = btRuleSnap.body && btRuleSnap.body.theory && btRuleSnap.body.theory.backtests[0]
  assert.ok(snapRun, '带规则快照的回测应成功：' + JSON.stringify(btRuleSnap.body && btRuleSnap.body.error))
  assert.strictEqual(String(snapRun.ruleSnapshot.entryGroups[0].conditions[0].value), '1.015', '重算应按传入的规则快照执行')
  assert.ok(snapRun.ruleDiff && Array.isArray(snapRun.ruleDiff.changed) && snapRun.ruleDiff.changed.includes('entry:0:c:0'),
    '重算应按原快照生成改动条件路径：' + JSON.stringify(snapRun.ruleDiff))
  assert.ok(snapRun.ruleBaseSnapshot && Array.isArray(snapRun.ruleBaseSnapshot.entryGroups), '重算记录应保留来源规则快照')
  assert.ok(Number(snapRun.summary.entrySignals) < Number(minRun.summary.entrySignals), '规则快照改变后入场信号应随之变化')
  await post('/theory/action', { type: 'deleteBacktest', payload: { id: snapRun.id } })
  assert.ok(Number(minRun.summary.entrySignals) > Number(minRun.summary.trades), '入场信号次数应多于成交笔数')
  assert.ok(Number.isFinite(Number(minRun.summary.cumulativeReturn)), '回测 summary 应带累计净收益率')
  assert.ok(Number.isFinite(Number(minRun.summary.equityMaxDrawdown)), '回测 summary 应带累计最大回撤')
  assert.ok(Number(minRun.summary.skippedByHolding) > 0, '应统计持仓期间被跳过的入场信号')
  assert.ok(Number(minRun.summary.skippedByHolding) <= Number(minRun.summary.entrySignals) - Number(minRun.summary.trades),
    '持仓跳过不应超过未成交信号数')
  const minDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: minRun.id } })).body.theory.lastRunDetail
  assert.ok(minDetail.trades.length >= 1, '分钟回测应有配对交易')
  assert.ok(Number.isFinite(Number(minDetail.trades[0].maxDrawdown)), '每笔交易应记录持有期最大回撤')
  assert.ok(/09:\d{2}/.test(String(minDetail.trades[0].openAt)), '开仓时间应带时分：' + minDetail.trades[0].openAt)
  assert.ok(/09:\d{2}/.test(String(minDetail.trades[0].closeAt)), '平仓时间应带时分：' + minDetail.trades[0].closeAt)
  const win = await post('/theory/action', { type: 'getTradeWindow', payload: { runId: minRun.id, index: 0, before: 2, after: 2 } })
  assert.ok(win.body.theory.lastWindow, '应返回 K 线窗口：' + JSON.stringify(win.body).slice(0, 200))
  const w = win.body.theory.lastWindow
  assert.ok(w.bars.length >= 3, '窗口里应有多根 K 线')
  assert.ok(w.entry >= 0 && w.entry < w.bars.length, '买入点应落在窗口里')
  assert.ok(w.bars.every((b) => Number.isFinite(b.c) && Number.isFinite(b.h) && Number.isFinite(b.l)), 'K 线应有开高低收')
  assert.ok(w.bars.some((b) => b.hit), '应有条件命中的 K 线')
  assert.ok(/09:\d{2}/.test(String(w.bars[0].t)), 'K 线时间应带时分')
  assert.ok(w.bars.every((b) => Number.isFinite(Number(b.vwap))), '每根 K 线都应有均价线（用 金额/总手 现算）：' + JSON.stringify(w.bars.map((b) => b.vwap)))
  assert.ok(Math.abs(Number(w.bars[0].vwap) - 1) < 0.001, '第 1 根均价线 = 1000/(10×100) = 1')
  assert.ok(Math.abs(Number(w.bars[1].vwap) - 1.5) < 0.001, '第 2 根均价线 = 3000/2000 = 1.5')
  const btFeeModel = await post('/theory/action', {
    type: 'runBacktest',
    payload: {
      cardId: 'card-min', datasetId: 'ds-min', priceField: 'm_close', holdDays: 2, batchId: 'btg-fee-model',
      slip: 0,
      feeModel: { stockType: 'A股', brokerName: '测试券商', commissionPct: 0.025, stampBuyPct: 0, stampSellPct: 0.05, transferPct: 0.001, otherPct: 0 }
    }
  })
  const feeRun = btFeeModel.body && btFeeModel.body.theory && btFeeModel.body.theory.backtests[0]
  assert.ok(feeRun && feeRun.feeModel && feeRun.feeModel.brokerName === '测试券商', '回测应保存券商名称和手续费模型')
  assert.ok(Number(feeRun.summary.avgReturn) < Number(minRun.summary.avgReturn), '加上 A股佣金/印花税/过户费后收益应低于零费用基准')
  await post('/theory/action', { type: 'deleteBacktest', payload: { id: feeRun.id } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-min', keepLogs: true } })
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-min' } })
  console.log('OK 回测明细：开仓/平仓带时间 / 取K线窗口 / 条件命中标记')

  // 每笔交易最大回撤：按所选价格列收盘，从阶段最高点到之后最低点
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-dd', name: '回撤路径',
        fields: [
          { key: 'dd_time', label: '时间', type: 'text' },
          { key: 'dd_open', label: '开盘', type: 'number' },
          { key: 'dd_close', label: '收盘', type: 'number' }
        ],
        rows: [
          ['09:30', 10, 10], ['09:31', 12, 12], ['09:32', 12, 9], ['09:33', 9, 11], ['09:34', 11, 10]
        ].map(([t, o, c]) => ({ date: '2026-10-20', values: { dd_time: '2026-10-20 ' + t, dd_open: o, dd_close: c } }))
      }
    }
  })
  await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: 'card-dd', name: '回撤测试卡', action: 'wait',
        conditions: [{ field: '收盘', op: '>', value: '0' }],
        exitConditions: [{ field: '持有根数', op: '>=', value: '2' }],
        holdDays: 10
      }
    }
  })
  const ddRun = await post('/theory/action', { type: 'runBacktest', payload: { cardId: 'card-dd', datasetId: 'ds-dd', priceField: 'dd_close', holdDays: 10 } })
  const ddRunId = ddRun.body.theory.backtests[0].id
  const ddDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: ddRunId } })).body.theory.lastRunDetail
  assert.ok(ddDetail.trades.length >= 1, '回撤路径应产生交易')
  assert.ok(Math.abs(Number(ddDetail.trades[0].maxDrawdown) - 0.25) < 0.00001, '最大回撤应为（12-9）/12=25%：' + JSON.stringify(ddDetail.trades[0]))
  assert.ok(Math.abs(Number(ddRun.body.theory.backtests[0].summary.maxDrawdown) - 0.25) < 0.00001, '汇总的最大回撤应取所有单笔里最大的那次')
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-dd', keepLogs: true } })
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-dd' } })
  console.log('OK 每笔交易最大回撤：阶段最高→之后最低，按价格列收盘计算')

  // 时间只有「日期,星期」+ 分钟号 的同花顺导出：按交易时段推算 HH:MM
  const tf = { key: 'f1' }
  const mf = { key: 'f2' }
  const at9 = __test.tradeTimeOf({ date: '2026-10-16', values: { f1: '2026-10-16,三', f2: 1 } }, tf, mf)
  assert.strictEqual(at9, '2026-10-16 09:30', '第 1 根应是 09:30：' + at9)
  const atMid = __test.tradeTimeOf({ date: '2026-10-16', values: { f1: '2026-10-16,三', f2: 121 } }, tf, mf)
  assert.strictEqual(atMid, '2026-10-16 13:00', '第 121 根应跳到 13:00：' + atMid)
  const withTime = __test.tradeTimeOf({ date: '2026-10-16', values: { f1: '2026-10-16 10:05' } }, tf, null)
  assert.strictEqual(withTime, '2026-10-16 10:05', '已有分时就直接用')
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-noTime', name: '只有日期的分钟表',
        fields: [
          { key: 't1', label: '时间', type: 'text' },
          { key: 't2', label: '开盘', type: 'number' },
          { key: 't3', label: '最高', type: 'number' },
          { key: 't4', label: '最低', type: 'number' },
          { key: 't5', label: '收盘', type: 'number' },
          { key: 't6', label: '分钟号', type: 'number' }
        ],
        rows: [1, 2, 3, 4, 5].map((n) => ({
          date: '2026-10-16',
          values: { t1: '2026-10-16,三', t2: 1 + n * 0.01, t3: 1.03 + n * 0.01, t4: 0.99 + n * 0.01, t5: 1 + n * 0.01, t6: n }
        }))
      }
    }
  })
  await post('/theory/action', {
    type: 'saveCard',
    payload: { card: { id: 'card-notime', name: '无时分卡', action: 'buy', conditions: [{ field: 't5', op: '>', value: 1 }], exitConditions: [{ field: 't5', op: '>', value: 1.02 }], holdDays: 3 } }
  })
  const btNoTime = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: 'card-notime', datasetId: 'ds-noTime', priceField: 't5', holdDays: 3 }
  })
  const noTimeRun = btNoTime.body.theory.backtests[0]
  const noTimeDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: noTimeRun.id } })).body.theory.lastRunDetail
  assert.ok(noTimeDetail && noTimeDetail.trades.length, '应有配对交易')
  assert.ok(/09:\d{2}/.test(String(noTimeDetail.trades[0].openAt)), '只有日期时也应用分钟号推算出时分：' + noTimeDetail.trades[0].openAt)
  const winNoTime = await post('/theory/action', { type: 'getTradeWindow', payload: { runId: noTimeRun.id, index: 0, before: 1, after: 1 } })
  assert.ok(/09:\d{2}/.test(String(winNoTime.body.theory.lastWindow.bars[0].t)), 'K 线时间也应带时分')
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-notime', keepLogs: true } })
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-noTime' } })
  console.log('OK 无时分导出：按分钟号推算 09:30 起的时间 / K线同样带时分')

  // 老表（有加工列但没有 appliedColumns）：重算时按列名反推并补齐
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-legacy', name: '老表',
        fields: [
          { key: 'l_time', label: '时间', type: 'text' },
          { key: 'l_open', label: '开盘', type: 'number' },
          { key: 'l_close', label: '收盘', type: 'number' },
          { key: 'l_vol', label: '总手', type: 'number' },
          { key: 'l_amt', label: '金额', type: 'number' },
          { key: 'calc-x1', label: '均价线', type: 'number' },
          { key: 'calc-x2', label: '分钟号', type: 'number' },
          { key: 'calc-x3', label: '每日开涨幅', type: 'number' }
        ],
        rows: [1, 2, 3].map((n) => ({
          date: '2026-11-04',
          values: { l_time: '2026-11-04 09:3' + n, l_open: 1 + n * 0.01, l_close: 1 + n * 0.01, l_vol: 10, l_amt: 1000 * n }
        }))
      }
    }
  })
  const legacy = await post('/theory/action', { type: 'recomputeColumns', payload: { datasetId: 'ds-legacy' } })
  assert.ok(legacy.body.theory.lastRule.inferred >= 3, '应按列名反推出 3 条加工参数')
  const legacyRows = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-legacy' } })).body.theory.dataset.rows
  assert.strictEqual(legacyRows[0].values['calc-x2'], 1, '分钟号应重算出来')
  assert.strictEqual(legacyRows[2].values['calc-x2'], 3)
  assert.ok(Number.isFinite(Number(legacyRows[1].values['calc-x1'])), '均价线应重算出来')
  assert.strictEqual(legacyRows[0].values['calc-x3'], 0, '每日开涨幅应重算出来')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-legacy' } })
  console.log('OK 老表重算：按列名反推加工参数并补齐')

  // 当日开盘价 / 日内开涨幅：同一天内保持不变，跨日切换；字段数超过20也能保存
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-dayopen', name: '日内开盘测试',
        fields: [
          { key: 'od_time', label: '时间', type: 'text' },
          { key: 'od_open', label: '开盘', type: 'number' },
          { key: 'od_close', label: '收盘', type: 'number' },
          ...Array.from({ length: 17 }, (_, i) => ({ key: 'od_spare' + i, label: '备用' + i, type: 'number' }))
        ],
        rows: [
          { date: '2026-11-11', values: { od_time: '2026-11-11 09:30', od_open: 10, od_close: 10 } },
          { date: '2026-11-11', values: { od_time: '2026-11-11 09:31', od_open: 10.2, od_close: 9.8 } },
          { date: '2026-11-11', values: { od_time: '2026-11-11 09:32', od_open: 9.7, od_close: 9.9 } },
          { date: '2026-11-12', values: { od_time: '2026-11-12 09:30', od_open: 20, od_close: 20 } },
          { date: '2026-11-12', values: { od_time: '2026-11-12 09:31', od_open: 19.5, od_close: 19.8 } }
        ]
      }
    }
  })
  await post('/theory/action', { type: 'applyColumn', payload: { datasetId: 'ds-dayopen', op: 'dayopen', source: '开盘', out: '当日开盘价' } })
  await post('/theory/action', { type: 'applyColumn', payload: { datasetId: 'ds-dayopen', op: 'openchg', source: '开盘', target: '收盘', out: '日内开涨幅' } })
  const dayOpenDs = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-dayopen' } })).body.theory.dataset
  assert.strictEqual(dayOpenDs.fields.length, 22, '数据集字段上限应允许超过20列')
  const dayOpenKey = dayOpenDs.fields.find((f) => f.label === '当日开盘价').key
  const dayChgKey = dayOpenDs.fields.find((f) => f.label === '日内开涨幅').key
  assert.deepStrictEqual(dayOpenDs.rows.map((r) => Number(r.values[dayOpenKey])), [10, 10, 10, 20, 20], '当日开盘价应在同一天内保持不变、跨日切换')
  assert.deepStrictEqual(dayOpenDs.rows.map((r) => Number(r.values[dayChgKey])), [0, -2, -1, 0, -1], '日内开涨幅应按当日开盘计算')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-dayopen' } })
  console.log('OK 当日开盘价 / 日内开涨幅：按日首根开盘算，字段数可超过20')

  // 回踩拐头（新口径）：前 3 根收盘在均价线上方且依次走低，本根贴近均价线、收阳、收盘高于均价线
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-pull', name: '回踩表',
        fields: [
          { key: 'p_time', label: '时间', type: 'text' },
          { key: 'p_open', label: '开盘', type: 'number' },
          { key: 'p_high', label: '最高', type: 'number' },
          { key: 'p_low', label: '最低', type: 'number' },
          { key: 'p_close', label: '收盘', type: 'number' },
          { key: 'p_vwap', label: '均价线', type: 'number' },
          { key: 'calc-p', label: '回踩拐头', type: 'number' }
        ],
        rows: [
          { date: '2026-11-11', values: { p_time: '09:35', p_open: 1.3, p_high: 1.32, p_low: 1.29, p_close: 1.31, p_vwap: 1.28 } },
          { date: '2026-11-11', values: { p_time: '09:36', p_open: 1.31, p_high: 1.32, p_low: 1.3, p_close: 1.305, p_vwap: 1.285 } },
          { date: '2026-11-11', values: { p_time: '09:37', p_open: 1.3, p_high: 1.31, p_low: 1.295, p_close: 1.3, p_vwap: 1.29 } },
          { date: '2026-11-11', values: { p_time: '09:38', p_open: 1.295, p_high: 1.302, p_low: 1.2905, p_close: 1.301, p_vwap: 1.291 } },
          { date: '2026-11-11', values: { p_time: '09:39', p_open: 1.301, p_high: 1.305, p_low: 1.3005, p_close: 1.302, p_vwap: 1.291 } }
        ]
      }
    }
  })
  const pullApply = await post('/theory/action', {
    type: 'applyColumn',
    payload: { datasetId: 'ds-pull', op: 'pullback', vwap: '均价线', low: '最低', source: '收盘', open: '开盘', band: 0.002, prior: 3, out: '回踩拐头' }
  })
  assert.strictEqual(pullApply.status, 200, '显式 applyColumn 应成功：' + JSON.stringify(pullApply.body && pullApply.body.error))
  const pull = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-pull' } })).body.theory.dataset
  const pullKey = pull.fields.find((f) => f.label === '回踩拐头').key
  assert.strictEqual(Number(pull.rows[3].values[pullKey]), 1, '第 4 根应命中回踩拐头：' + JSON.stringify(pull.rows.map((r) => r.values[pullKey])))
  assert.strictEqual(Number(pull.rows[0].values[pullKey]), 0, '第 1 根没有前 3 根，不应命中')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-pull' } })
  console.log('OK 回踩拐头：前 3 根在均价线上方且走低 + 本根贴近均价线收阳')

  // 改加工参数（走低根数 / 贴近度）后重算
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-param', name: '参数表',
        fields: [
          { key: 'q_time', label: '时间', type: 'text' },
          { key: 'q_open', label: '开盘', type: 'number' },
          { key: 'q_low', label: '最低', type: 'number' },
          { key: 'q_close', label: '收盘', type: 'number' },
          { key: 'q_vwap', label: '均价线', type: 'number' },
          { key: 'calc-q', label: '回踩拐头', type: 'number' }
        ],
        rows: [
          { date: '2026-11-11', values: { q_time: '09:35', q_open: 1.3, q_low: 1.29, q_close: 1.31, q_vwap: 1.28 } },
          { date: '2026-11-11', values: { q_time: '09:36', q_open: 1.3005, q_low: 1.2995, q_close: 1.301, q_vwap: 1.292 } }
        ]
      }
    }
  })
  const paramApply = await post('/theory/action', {
    type: 'applyColumn',
    payload: { datasetId: 'ds-param', op: 'pullback', vwap: '均价线', low: '最低', source: '收盘', open: '开盘', band: 0.002, prior: 3, out: '回踩拐头' }
  })
  assert.strictEqual(paramApply.status, 200, '显式 applyColumn 应成功：' + JSON.stringify(paramApply.body && paramApply.body.error))
  const beforeParam = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-param' } })).body.theory.dataset
  const pq = beforeParam.fields.find((f) => f.label === '回踩拐头').key
  const beforeVal = Number(beforeParam.rows[1].values[pq])
  const upd = await post('/theory/action', {
    type: 'updateCalcParams',
    payload: { datasetId: 'ds-param', out: '回踩拐头', params: { above: 1, band: 0.01 } }
  })
  assert.strictEqual(upd.status, 200, '改参数应成功：' + JSON.stringify(upd.body && upd.body.error))
  const afterParam = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-param' } })).body.theory.dataset
  const afterVal = Number(afterParam.rows[1].values[pq])
  assert.strictEqual(beforeVal, 0, '2 根数据时前 3 根不够，原来不命中')
  assert.strictEqual(afterVal, 1, '走低根数改成 1 后应命中')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-param' } })
  console.log('OK 加工参数：走低根数/贴近度可改并立刻重算')

  // 第二种信号：破线收回（最低跌破均价线，收盘站上，收阳；不需要前 N 根条件）
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-pierce', name: '破线表',
        fields: [
          { key: 'z_time', label: '时间', type: 'text' },
          { key: 'z_open', label: '开盘', type: 'number' },
          { key: 'z_low', label: '最低', type: 'number' },
          { key: 'z_close', label: '收盘', type: 'number' },
          { key: 'z_vwap', label: '均价线', type: 'number' },
          { key: 'calc-z', label: '回踩拐头', type: 'number' }
        ],
        rows: [
          { date: '2026-11-11', values: { z_time: '09:30', z_open: 1.0, z_low: 0.995, z_close: 0.997, z_vwap: 1.0 } },
          { date: '2026-11-11', values: { z_time: '09:31', z_open: 0.998, z_low: 0.99, z_close: 1.0, z_vwap: 0.997 } }
        ]
      }
    }
  })
  await post('/theory/action', {
    type: 'applyColumn',
    payload: { datasetId: 'ds-pierce', op: 'pullback', vwap: '均价线', low: '最低', source: '收盘', open: '开盘', band: 0.002, prior: 2, out: '回踩拐头' }
  })
  const pierceOff = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-pierce' } })).body.theory.dataset
  const pz = pierceOff.fields.find((f) => f.label === '回踩拐头').key
  assert.strictEqual(Number(pierceOff.rows[1].values[pz]), 0, '没开下穿容差时，破线那根不命中')
  await post('/theory/action', {
    type: 'applyColumn',
    payload: { datasetId: 'ds-pierce', op: 'pullback', vwap: '均价线', low: '最低', source: '收盘', open: '开盘', band: 0.002, pierce: 0.01, prior: 2, out: '回踩拐头' }
  })
  const pierceOn = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-pierce' } })).body.theory.dataset
  assert.strictEqual(Number(pierceOn.rows[1].values[pz]), 1, '开启下穿容差后，破线收回应命中')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-pierce' } })
  console.log('OK 回踩第二种信号：破线收回（下穿容差 > 0 才启用）')

  // 连续低于均线根数：收盘 < 均价线×0.997 累加，回到上方归零，跨日重置
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-below', name: '破线表',
        fields: [
          { key: 'b_time', label: '时间', type: 'text' },
          { key: 'b_close', label: '收盘', type: 'number' },
          { key: 'b_vwap', label: '均价线', type: 'number' },
          { key: 'calc-b', label: '低于均线根数', type: 'number' }
        ],
        rows: [
          { date: '2026-11-11', values: { b_time: '09:30', b_close: 1.0, b_vwap: 1.0 } },
          { date: '2026-11-11', values: { b_time: '09:31', b_close: 0.996, b_vwap: 1.0 } },
          { date: '2026-11-11', values: { b_time: '09:32', b_close: 0.995, b_vwap: 1.0 } },
          { date: '2026-11-11', values: { b_time: '09:33', b_close: 1.0, b_vwap: 1.0 } },
          { date: '2026-11-12', values: { b_time: '09:30', b_close: 0.994, b_vwap: 1.0 } }
        ]
      }
    }
  })
  const belowApply = await post('/theory/action', {
    type: 'applyColumn',
    payload: { datasetId: 'ds-below', op: 'belowvwap', vwap: '均价线', source: '收盘', factor: 0.997, out: '低于均线根数' }
  })
  assert.strictEqual(belowApply.status, 200, '显式 applyColumn 应成功：' + JSON.stringify(belowApply.body && belowApply.body.error))
  const below = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-below' } })).body.theory.dataset
  const belowKey = below.fields.find((f) => f.label === '低于均线根数').key
  const streakVals = below.rows.map((r) => Number(r.values[belowKey]))
  assert.deepStrictEqual(streakVals, [0, 1, 2, 0, 1], '连续计数应按日重置：' + JSON.stringify(streakVals))
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-below' } })
  console.log('OK 低于均线根数：连续计数 / 回到线上归零 / 跨日重置')

  // RSI 右侧买点：先跌破，随后连续 N 根站上阈值，且这段时间均价线向上
  const rsiRows = [
    ['2026-11-11 09:30', 20, 1.0], ['2026-11-11 09:31', 35, 1.01], ['2026-11-11 09:32', 40, 1.02],
    ['2026-11-11 09:33', 24, 1.03], ['2026-11-11 09:34', 29, 1.04], ['2026-11-11 09:35', 33, 1.05],
    ['2026-11-12 09:30', 20, 1.0], ['2026-11-12 09:31', 35, 0.995], ['2026-11-12 09:32', 40, 1.005],
    ['2026-11-13 09:30', 20, 1.0], ['2026-11-13 09:31', 35, 0.99], ['2026-11-13 09:32', 40, 1.01]
  ].map(([time, rsi, vwap]) => ({
    date: time.slice(0, 10),
    values: { r_time: time, r_rsi: rsi, r_vwap: vwap }
  }))
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-rsirecover', name: 'RSI收回表',
        fields: [
          { key: 'r_time', label: '时间', type: 'text' },
          { key: 'r_rsi', label: 'RSI6', type: 'number' },
          { key: 'r_vwap', label: '均价线', type: 'number' },
          { key: 'calc-r', label: 'RSI右侧买点', type: 'number' }
        ],
        rows: rsiRows
      }
    }
  })
  const rsiApply = await post('/theory/action', {
    type: 'applyColumn',
    payload: {
      datasetId: 'ds-rsirecover', op: 'rsirecover', rsi: 'RSI6', trend: '均价线',
      lowBound: 25, highBound: 30, confirm: 2, trendMode: 'each', out: 'RSI右侧买点'
    }
  })
  assert.strictEqual(rsiApply.status, 200, 'rsirecover applyColumn 应成功：' + JSON.stringify(rsiApply.body && rsiApply.body.error))
  const rsiData = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-rsirecover' } })).body.theory.dataset
  const rsiKey = rsiData.fields.find((f) => f.label === 'RSI右侧买点').key
  const rsiVals = rsiData.rows.map((r) => Number(r.values[rsiKey]))
  assert.deepStrictEqual(rsiVals, [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0], '逐根抬高模式：只在第三根命中，跨日重置：' + JSON.stringify(rsiVals))
  const rsiNet = await post('/theory/action', {
    type: 'updateCalcParams',
    payload: { datasetId: 'ds-rsirecover', out: 'RSI右侧买点', params: { trendMode: 'net' } }
  })
  assert.strictEqual(rsiNet.status, 200, 'updateCalcParams 应成功：' + JSON.stringify(rsiNet.body && rsiNet.body.error))
  const rsiNetData = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-rsirecover' } })).body.theory.dataset
  const rsiNetVals = rsiNetData.rows.map((r) => Number(r.values[rsiKey]))
  assert.deepStrictEqual(rsiNetVals, [0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1], '只看首尾模式：中间回落但末根高于首根也算向上：' + JSON.stringify(rsiNetVals))
  const rsiStep = (rsiNetData.appliedColumns || []).find((s) => s.out === 'RSI右侧买点')
  assert.ok(rsiStep && rsiStep.trendMode === 'net', '加工参数应随 appliedColumns 往返保留：' + JSON.stringify(rsiNetData.appliedColumns))
  await post('/theory/action', { type: 'recomputeColumns', payload: { datasetId: 'ds-rsirecover' } })
  const rsiAgain = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-rsirecover' } })).body.theory.dataset
  assert.deepStrictEqual(rsiAgain.rows.map((r) => Number(r.values[rsiKey])), [0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1], '重算后应仍用「只看首尾」口径')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-rsirecover' } })
  console.log('OK RSI右侧买点：跌破→连续站上阈值→均价线向上（逐根/首尾两种口径）')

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
    payload: { draft: { id: 'draft-test', cardId: 'card-bt', datasetId: 'ds-bt2', priceField: 'f_price', direction: 'sell', holdDays: 30, holdDaysList: [15, 30], entryMode: 'same', conditions: [{ field: 'f_price', op: '>', value: 10 }],
      slip: 0.002, feeModel: { stockType: 'ETF', brokerName: '测试券商', commissionPct: 0.01, stampBuyPct: 0, stampSellPct: 0, transferPct: 0, otherPct: 0 } } }
  })
  assert.ok(draftSaved.body.theory.drafts.some((d) => d.id === 'draft-test'), '草稿应保存')
  const savedTestDraft = draftSaved.body.theory.drafts.find((d) => d.id === 'draft-test')
  assert.deepStrictEqual(savedTestDraft.holdDaysList, [15, 30], '草稿应保存多选持有周期')
  assert.strictEqual(savedTestDraft.entryMode, 'same', '草稿应保存入场成交方式')
  assert.strictEqual(savedTestDraft.feeModel && savedTestDraft.feeModel.stockType, 'ETF', '草稿应保存股票类型和费率模型')
  assert.strictEqual(savedTestDraft.slip, 0.002, '草稿应保存滑点')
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
          { values: { f_time: '2025-01-03 09:32', f_close: 4, f_low: 4, f_vol: 10, f_amt: 4000 } },
          { values: { f_time: '2025-01-03 09:33', f_close: 5, f_low: 5, f_vol: 10, f_amt: 5000 } }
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
  assert.strictEqual(calcDs.rows[0].values[byLabel('RSI2')], undefined, '分时第一根不出 RSI')
  assert.strictEqual(calcDs.rows[1].values[byLabel('RSI2')], undefined, '分时第二根不出 RSI')
  assert.strictEqual(calcDs.rows[4].values[byLabel('RSI2')], 100, '当天第三根起连续上涨 RSI 应为 100')
  assert.strictEqual(calcDs.rows[2].values[byLabel('量比2')], 1, '量比应为 1')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-calc' } })
  console.log('OK 规则执行器：均价线 / RSI / 前低 / 量比')

  // 加工列：记录在表上 + 同步文件后自动重算 + 删列/依赖 + 释义记录
  const calcDir = join(dir, 'calc')
  mkdirSync(calcDir, { recursive: true })
  const calcPath = join(calcDir, '加工.csv')
  const calcCsv = (rows) => '时间,收盘,最低,开盘,总手,金额\r\n' + rows.join('\r\n')
  writeFileSync(calcPath, calcCsv([
    '2025-02-03 09:31,1,1,1,10,1000',
    '2025-02-03 09:32,2,2,1,10,2000',
    '2025-02-03 09:33,3,3,2,10,3000'
  ]), 'utf8')
  const calcCreated = await post('/theory/action', { type: 'createFileDataset', payload: { path: calcPath, name: '加工同步' } })
  const calcId = calcCreated.body.theory.datasets.find((d) => d.name === '加工同步').id
  const addVwap = await post('/theory/action', {
    type: 'applyColumn',
    payload: { datasetId: calcId, op: 'vwap', amount: '金额', volume: '总手', unit: '手', out: '均价线' }
  })
  assert.deepStrictEqual(addVwap.body.theory.lastRule.added, ['均价线'])
  await post('/theory/action', {
    type: 'applyColumn',
    payload: { datasetId: calcId, op: 'pullback', vwap: '均价线', low: '最低', source: '收盘', open: '开盘', band: 0.002, prior: 0, out: '回踩拐头' }
  })
  let calcFile = (await post('/theory/action', { type: 'getDataset', payload: { id: calcId } })).body.theory.dataset
  assert.deepStrictEqual(calcFile.appliedColumns.map((s) => s.out), ['均价线', '回踩拐头'], '加工项应记在表上')
  assert.strictEqual(calcFile.fields.filter((f) => f.meta && f.meta.desc).length >= 2, true, '加工列应带释义')
  const vwapKey = calcFile.fields.find((f) => f.label === '均价线').key
  assert.strictEqual(calcFile.rows[1].values[vwapKey], 1.5, '重算前均价线应为 1.5')

  // 同步：文件多一行 → 行按文件重建，加工列自动重算
  writeFileSync(calcPath, calcCsv([
    '2025-02-03 09:31,1,1,1,10,1000',
    '2025-02-03 09:32,2,2,1,10,2000',
    '2025-02-03 09:33,3,3,2,10,3000',
    '2025-02-04 09:31,5,5,5,10,5000'
  ]), 'utf8')
  const syncedCalc = await post('/theory/action', { type: 'syncFileDataset', payload: { id: calcId } })
  assert.ok(syncedCalc.status === 200, '有加工列时同步不应报列数变了：' + JSON.stringify(syncedCalc.body).slice(0, 200))
  assert.deepStrictEqual(syncedCalc.body.theory.lastSync.added, ['均价线', '回踩拐头'], '同步后应自动重算加工列')
  calcFile = (await post('/theory/action', { type: 'getDataset', payload: { id: calcId } })).body.theory.dataset
  assert.strictEqual(calcFile.rows.length, 4, '同步后应为 4 行')
  assert.strictEqual(calcFile.rows[1].values[vwapKey], 1.5, '同步后均价线应重算回来')
  assert.strictEqual(calcFile.rows[3].values[vwapKey], 5, '新的一天均价线从当天重置')
  assert.strictEqual(calcFile.rows[0].date, '2025-02-03', '同步后日期不应丢')

  // 删有依赖的列：先报依赖，再级联删
  const delVwap = await post('/theory/action', { type: 'deleteColumn', payload: { datasetId: calcId, label: '均价线' } })
  assert.deepStrictEqual(delVwap.body.theory.lastColumn.deleted, ['均价线'])
  assert.deepStrictEqual(delVwap.body.theory.lastColumn.dependents, ['回踩拐头'], '应提示回踩拐头依赖它')
  calcFile = (await post('/theory/action', { type: 'getDataset', payload: { id: calcId } })).body.theory.dataset
  assert.ok(!calcFile.fields.some((f) => f.label === '均价线'), '均价线应被删掉')
  assert.ok(calcFile.fields.some((f) => f.label === '回踩拐头'), '未级联时回踩拐头还在')
  assert.deepStrictEqual(calcFile.appliedColumns.map((s) => s.out), ['回踩拐头'], '删列后加工项也要去掉')
  await post('/theory/action', { type: 'applyColumn', payload: { datasetId: calcId, op: 'vwap', amount: '金额', volume: '总手', unit: '手', out: '均价线' } })
  const cascade = await post('/theory/action', { type: 'deleteColumn', payload: { datasetId: calcId, label: '均价线', cascade: true } })
  assert.deepStrictEqual(cascade.body.theory.lastColumn.deleted, ['均价线', '回踩拐头'], '级联应把回踩拐头一起删')
  calcFile = (await post('/theory/action', { type: 'getDataset', payload: { id: calcId } })).body.theory.dataset
  assert.strictEqual(calcFile.fields.filter((f) => f.key.startsWith('calc-')).length, 0, '级联后不应剩加工列')

  // 释义/公式可改，并留调整记录
  await post('/theory/action', { type: 'applyColumn', payload: { datasetId: calcId, op: 'vwap', amount: '金额', volume: '总手', unit: '手', out: '均价线' } })
  const metaSaved = await post('/theory/action', {
    type: 'saveFieldMeta',
    payload: { datasetId: calcId, label: '均价线', desc: '我自己写的释义', formula: 'Σ金额/Σ量' }
  })
  const metaField = metaSaved.body.theory.datasets.find((d) => d.id === calcId).fields.find((f) => f.label === '均价线')
  assert.strictEqual(metaField.meta.desc, '我自己写的释义')
  assert.strictEqual(metaField.meta.history.length >= 1, true, '改释义应记调整记录')
  // 删列后重新补列：释义与调整记录应恢复
  await post('/theory/action', { type: 'deleteColumn', payload: { datasetId: calcId, label: '均价线' } })
  await post('/theory/action', { type: 'applyColumn', payload: { datasetId: calcId, op: 'vwap', amount: '金额', volume: '总手', unit: '手', out: '均价线' } })
  const metaBack = (await post('/theory/action', { type: 'getDataset', payload: { id: calcId } })).body.theory.dataset.fields.find((f) => f.label === '均价线')
  assert.strictEqual(metaBack.meta.desc, '我自己写的释义', '删列后重新补列，释义应恢复')
  assert.ok(metaBack.meta.history.length >= 1, '调整记录应保留')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: calcId } })
  console.log('OK 加工列：记录在表上 / 同步自动重算 / 删列与依赖 / 释义记录')

  // AI 输出结构：默认四段 / 可改可排序 / 拼进提示词
  const ai0 = await get('/ai/state')
  assert.deepStrictEqual(ai0.body.ai.outputSections.map((s) => s.title), ['结论', '依据', '操作建议', '风险和失败'], '默认应有四段输出结构')
  const promptDefault = __test.buildAiPrompt(
    { name: '三花智控', code: '002050', market: '深A' },
    { label: '日线', kind: 'day' },
    { snapshot: { asOf: '2026-12-12' }, block: '【数据】…' },
    '看日线',
    '',
    ai0.body.ai.outputSections
  )
  assert.ok(promptDefault.includes('1. 结论：'), '提示词应带结论段')
  assert.ok(promptDefault.includes('4. 风险和失败：'), '提示词应带风险和失败段')
  assert.ok(promptDefault.includes('5. 中文，300~600 字'), '结尾字数要求应排在最后')
  const savedSections = await post('/ai/action', {
    type: 'saveOutputSections',
    payload: {
      sections: [
        { id: 'a', title: '先说判断', hint: '一句话说多空' },
        { id: 'b', title: '操作建议', hint: '持有/未持有怎么办' },
        { id: 'c', title: '', hint: '没标题的应被丢掉' }
      ]
    }
  })
  assert.deepStrictEqual(savedSections.body.ai.outputSections.map((s) => s.title), ['先说判断', '操作建议'], '空标题应被丢掉')
  const promptCustom = __test.buildAiPrompt(
    { name: 'X', code: '000001', market: '深A' },
    { label: '日线', kind: 'day' },
    { snapshot: { asOf: '2026-12-12' }, block: '' },
    '模板',
    '',
    savedSections.body.ai.outputSections
  )
  assert.ok(promptCustom.includes('1. 先说判断：一句话说多空；'), '自定义标题与说明应拼进提示词：' + promptCustom.slice(-200))
  assert.ok(promptCustom.includes('3. 中文，300~600 字'), '两段时字数要求应排第 3')
  const aiReloaded = await get('/ai/state')
  assert.strictEqual(aiReloaded.body.ai.outputSections.length, 2, '输出结构应落盘')
  const resetSections = await post('/ai/action', { type: 'resetOutputSections' })
  assert.strictEqual(resetSections.body.ai.outputSections.length, 4, '恢复默认应回到四段')
  const emptySections = await post('/ai/action', { type: 'saveOutputSections', payload: { sections: [] } })
  assert.strictEqual(emptySections.status, 400, '不允许保存空结构')
  console.log('OK AI 输出结构：默认四段 / 可增删排序 / 拼进提示词')

  // 清理空列：整列没值的列一次删掉
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-empty', name: '空列测试',
        fields: [
          { key: 'f1', label: '时间', type: 'text' },
          { key: 'f2', label: '收盘', type: 'number' },
          { key: 'f3', label: '列12', type: 'text' },
          { key: 'f4', label: '列13', type: 'text' }
        ],
        rows: [
          { values: { f1: '2026-12-01 09:30', f2: 10 } },
          { values: { f1: '2026-12-01 09:31', f2: 11 } }
        ]
      }
    }
  })
  const cleaned = await post('/theory/action', { type: 'dropEmptyColumns', payload: { datasetId: 'ds-empty' } })
  assert.deepStrictEqual(cleaned.body.theory.lastColumn.deleted, ['列12', '列13'], '应删掉两个全空列')
  const cleanDs = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-empty' } })).body.theory.dataset
  assert.deepStrictEqual(cleanDs.fields.map((f) => f.label), ['时间', '收盘'], '应只剩有值的两列')
  assert.strictEqual(cleanDs.rows.length, 2, '行不应受影响')
  const cleanAgain = await post('/theory/action', { type: 'dropEmptyColumns', payload: { datasetId: 'ds-empty' } })
  assert.deepStrictEqual(cleanAgain.body.theory.lastColumn.deleted, [], '没有空列时应返回空数组')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-empty' } })
  console.log('OK 清理空列：整列无值才删 / 行不受影响')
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

  // 股票改名 / 合并 / 挂代码
  const rn = await post('/positions/action', { type: 'renameStock', payload: { from: '示例股票A', to: '示例股票A改' } })
  assert.strictEqual(rn.status, 200, '改名应成功')
  assert.ok(rn.body.state.stocks.some((x) => x.name === '示例股票A改'), '应改成新名字')
  const rnDup = await post('/positions/action', { type: 'renameStock', payload: { from: '示例股票A改', to: '示例股票B' } })
  assert.strictEqual(rnDup.status, 400, '改成已存在的名字应报错并提示用合并')
  const codeSet = await post('/positions/action', { type: 'setStockCode', payload: { name: '示例股票A改', code: '512000' } })
  assert.strictEqual(codeSet.body.state.stocks.find((x) => x.name === '示例股票A改').code, '512000', '应记下股票代码')
  const beforeMerge = (await get('/positions/state')).body.state
  const srcCount = beforeMerge.stocks.find((x) => x.name === '示例股票A改').records.length
  const dstCount = beforeMerge.stocks.find((x) => x.name === '示例股票B').records.length
  const merged = await post('/positions/action', { type: 'mergeStocks', payload: { from: '示例股票A改', to: '示例股票B' } })
  assert.strictEqual(merged.status, 200, '合并应成功')
  assert.ok(!merged.body.state.stocks.some((x) => x.name === '示例股票A改'), '被合并的股票应删掉')
  const dstAfter = merged.body.state.stocks.find((x) => x.name === '示例股票B')
  assert.strictEqual(dstAfter.records.length, srcCount + dstCount, '成交应全部并进目标股票')
  assert.strictEqual(dstAfter.code, '512000', '目标没有代码时应继承来源的代码')
  console.log('OK 股票改名 / 合并 / 代码：重名要报错、合并搬成交并继承代码')

  // 记账时带上选中的东财代码
  await post('/positions/action', {
    type: 'addTrade',
    payload: { name: '带代码的股票', date: '2026-12-01', side: '买入', price: 5, qty: 100, code: '512000' }
  })
  const withCode = (await get('/positions/state')).body.state.stocks.find((x) => x.name === '带代码的股票')
  assert.ok(withCode, '应建出这只股票')
  assert.strictEqual(withCode.code, '512000', '选中代码应写进股票')
  console.log('OK 记账带代码：选中的东财代码写到股票上')

  // 动态字段：现价 / 成本价（AI 生成的卡常用「现价 >= 成本价×1.01」这种写法）
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-dyn', name: '动态字段表',
        fields: [
          { key: 'd_time', label: '时间', type: 'text' },
          { key: 'd_close', label: '收盘', type: 'number' }
        ],
        rows: [1, 1.02, 1.05, 1.08, 1.1].map((v, i) => ({
          date: '2026-11-11',
          values: { d_time: '09:3' + i, d_close: v }
        }))
      }
    }
  })
  await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: 'card-dyn', name: '动态字段卡', action: 'wait',
        conditions: [{ field: '现价', op: '>', value: 1 }],
        exitConditions: [{ field: '现价', op: '>=', value: '', refField: '成本价', refFactor: 1.01 }]
      }
    }
  })
  const dynRun = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: 'card-dyn', datasetId: 'ds-dyn', priceField: 'd_close', holdDays: 10 }
  })
  assert.strictEqual(dynRun.status, 200, '动态字段卡应能回测：' + JSON.stringify(dynRun.body && dynRun.body.error))
  const dynDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: dynRun.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  assert.ok(dynDetail.trades.length >= 1, '用 现价/成本价 写的出场条件应能产生交易')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-dyn' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-dyn', keepLogs: true } })
  console.log('OK 动态字段：现价 / 成本价 可用于入场和出场条件')

  // 持仓计算类：入场价 / 持有根数 / 持仓最高最低 / 最高浮盈 / 最大浮亏 / 回撤
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-dyn2', name: '持仓计算类表',
        fields: [
          { key: 'd2_time', label: '时间', type: 'text' },
          { key: 'd2_close', label: '收盘', type: 'number' }
        ],
        rows: [1, 1.02, 1.05, 1.08, 1.1].map((v, i) => ({
          date: '2026-11-11',
          values: { d2_time: '09:3' + i, d2_close: v }
        }))
      }
    }
  })
  await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: 'card-dyn2', name: '持仓计算类卡', action: 'wait',
        conditions: [{ field: '现价', op: '>=', value: 1 }],
        exitConditions: [
          { field: '持仓最高价', op: '>=', value: '', refField: '入场价', refFactor: 1.05 },
          { field: '最高浮盈', op: '>=', value: 5 },
          { field: '持有根数', op: '>=', value: 2 },
          { field: '持仓最低价', op: '<=', value: '', refField: '入场价', refFactor: 1 },
          { field: '最大浮亏', op: '<=', value: 0 },
          { field: '回撤', op: '>=', value: 0 }
        ]
      }
    }
  })
  const dyn2Run = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: 'card-dyn2', datasetId: 'ds-dyn2', priceField: 'd2_close', holdDays: 10 }
  })
  assert.strictEqual(dyn2Run.status, 200, '持仓计算类字段应能回测：' + JSON.stringify(dyn2Run.body && dyn2Run.body.error))
  const dyn2Detail = (await post('/theory/action', { type: 'getBacktest', payload: { id: dyn2Run.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  assert.strictEqual(dyn2Detail.trades.length, 1, '应产出 1 笔交易')
  assert.strictEqual(Number(dyn2Detail.trades[0].openPrice), 1.02, '入场价 = 下一根开盘/收盘价')
  assert.strictEqual(Number(dyn2Detail.trades[0].closePrice), 1.1, '持有根数>=2 且最高浮盈>=5 后下一根离场')
  const dyn2Summary = dyn2Run.body.theory.backtests[0].summary
  assert.strictEqual(typeof dyn2Summary.expectancy, 'number', '回测 summary 应带期望值')
  assert.strictEqual(dyn2Summary.maxDrawdown, 0, '单笔盈利回测最大回撤应为 0')
  const metrics = __test.metricsFromReturns([0.1, -0.05, -0.02, 0.03])
  assert.ok(Math.abs(metrics.expectancy - 0.015) < 1e-9, '期望值 = 平均每笔净收益')
  assert.ok(Math.abs(metrics.profitFactor - 0.13 / 0.07) < 1e-9, '盈利因子 = 总盈利 / 总亏损')
  assert.ok(Math.abs(metrics.payoff - 0.065 / 0.035) < 1e-9, '盈亏比 = 平均盈利 / 平均亏损')
  assert.ok(Math.abs(metrics.maxDrawdown - (1 - 1.0241 / 1.1)) < 1e-9, '最大回撤按逐笔复利净值计算')
  assert.ok(Math.abs(metrics.cumulativeReturn - (1.1 * 0.95 * 0.98 * 1.03 - 1)) < 1e-9, '累计净收益率按逐笔复利计算')
  assert.ok(Math.abs(metrics.equityMaxDrawdown - (1 - 1.0241 / 1.1)) < 1e-9, '累计最大回撤按逐笔复利净值计算')
  // 条件「计算类」右侧值：入场价 + 0.06（涨 6 分钱；元/毛只是例子）
  assert.strictEqual(__test.evalConditionExpr('入场价 + 0.6', { 入场价: 10 }), 10.6, '计算类：字段 + 数字')
  assert.strictEqual(__test.evalConditionExpr('(最高 + 最低) / 2', { 最高: 11, 最低: 9 }), 10, '计算类：括号与四则运算')
  assert.strictEqual(__test.evalConditionExpr('换手% + 1', { '换手%': 2 }), 3, '计算类：带 % 的字段名')
  assert.strictEqual(__test.evalConditionExpr('入场价 + ', { 入场价: 10 }), null, '计算类：语法不完整返回 null')
  assert.strictEqual(__test.evalConditionExpr('不存在 + 1', { 入场价: 10 }), null, '计算类：未知字段返回 null')
  await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: 'card-calc', name: '计算类卡', action: 'wait',
        conditions: [{ field: '现价', op: '>=', value: 1 }],
        exitConditions: [{ field: '现价', op: '>=', value: '', calcExpr: '入场价 + 0.06' }]
      }
    }
  })
  const calcRun = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: 'card-calc', datasetId: 'ds-dyn2', priceField: 'd2_close', holdDays: 10 }
  })
  assert.strictEqual(calcRun.status, 200, '计算类条件应能回测：' + JSON.stringify(calcRun.body && calcRun.body.error))
  const calcCardStored = calcRun.body.theory.cards.find((c) => c.id === 'card-calc')
  assert.strictEqual(calcCardStored.exitConditions[0].calcExpr, '入场价 + 0.06', '计算类表达式应保存')
  const calcDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: calcRun.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  assert.strictEqual(calcDetail.trades.length, 1, '计算类条件应产出 1 笔交易')
  assert.strictEqual(Number(calcDetail.trades[0].openPrice), 1.02, '计算类卡入场价 = 1.02')
  assert.strictEqual(Number(calcDetail.trades[0].closePrice), 1.1, '现价 >= 入场价 + 0.06 后下一根离场')
  assert.ok(String(calcDetail.trades[0].reasonDetail || '').includes('入场价 + 0.06'), '离场原因应显示计算类表达式')
  await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: 'card-calc-bad', name: '计算类错卡', action: 'wait',
        conditions: [{ field: '现价', op: '>=', value: 1 }],
        exitConditions: [{ field: '现价', op: '>=', calcExpr: '入场价 + ' }]
      }
    }
  })
  const calcBadRun = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: 'card-calc-bad', datasetId: 'ds-dyn2', priceField: 'd2_close', holdDays: 10 }
  })
  assert.strictEqual(calcBadRun.status, 400, '计算类表达式写错应报错')
  assert.ok(String(calcBadRun.body && calcBadRun.body.error || '').includes('计算类'), '错误提示应说明计算类表达式')
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-calc', keepLogs: true } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-calc-bad', keepLogs: true } })
  const dyn2RunId = dyn2Run.body.theory.backtests[0].id
  const renameRes = await post('/theory/action', {
    type: 'updateBacktest', payload: { id: dyn2RunId, stockValue: ' 三花智控 ' }
  })
  assert.strictEqual(renameRes.status, 200, '改股票名称应成功：' + JSON.stringify(renameRes.body && renameRes.body.error))
  assert.strictEqual(renameRes.body.theory.backtests.find((r) => r.id === dyn2RunId).stockValue, '三花智控', '股票名称应保存并去掉首尾空格')
  await post('/theory/action', { type: 'deleteBacktest', payload: { id: dyn2RunId } })
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-dyn2' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-dyn2', keepLogs: true } })
  console.log('OK 持仓计算类 + 回测指标 + 股票改名：期望值 / 盈利因子 / 盈亏比 / 最大回撤 / 历史行股票名称可改')

  // 当日清仓（不留隔夜）：回测在入场当天最后一根强制离场
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-night', name: '两天表',
        fields: [
          { key: 'n_time', label: '时间', type: 'text' },
          { key: 'n_close', label: '收盘', type: 'number' }
        ],
        rows: [
          { date: '2026-11-11', values: { n_time: '2026-11-11 09:30', n_close: 10 } },
          { date: '2026-11-11', values: { n_time: '2026-11-11 09:31', n_close: 10.1 } },
          { date: '2026-11-11', values: { n_time: '2026-11-11 09:32', n_close: 10.2 } },
          { date: '2026-11-12', values: { n_time: '2026-11-12 09:30', n_close: 10.5 } },
          { date: '2026-11-12', values: { n_time: '2026-11-12 09:31', n_close: 10.6 } }
        ]
      }
    }
  })
  const makeCard = async (noOvernight) => {
    const saved = await post('/theory/action', {
      type: 'saveCard',
      payload: {
        card: {
          id: '', name: '隔夜测试卡' + (noOvernight ? '-不留' : '-可留'), action: 'wait',
          noOvernight: noOvernight === true,
          conditions: [{ field: '收盘', op: '>', value: 0 }],
          exitConditions: [{ field: '收盘', op: '>', value: 999 }],
          stopConditions: []
        }
      }
    })
    return saved.body.theory.cards.find((c) => c.name === '隔夜测试卡' + (noOvernight ? '-不留' : '-可留'))
  }
  const cardStay = await makeCard(false)
  const cardDay = await makeCard(true)
  const runStay = await post('/theory/action', { type: 'runBacktest', payload: { cardId: cardStay.id, datasetId: 'ds-night', priceField: 'n_close', holdDays: 0 } })
  const runDay = await post('/theory/action', { type: 'runBacktest', payload: { cardId: cardDay.id, datasetId: 'ds-night', priceField: 'n_close', holdDays: 0 } })
  const stayDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: runStay.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  const dayDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: runDay.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  assert.notStrictEqual(stayDetail.trades[0].closeDate, stayDetail.trades[0].openDate, '不留隔夜关闭时应可以持到第二天')
  assert.strictEqual(dayDetail.trades[0].closeDate, dayDetail.trades[0].openDate, '当日清仓：应在入场当天离场')
  assert.strictEqual(dayDetail.trades[0].reason, 'dayEnd', '当日清仓的离场原因应为 dayEnd')
  assert.strictEqual(runDay.body.theory.backtests[0].noOvernight, true, '回测记录应记下 noOvernight')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-night' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: cardStay.id } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: cardDay.id } })
  console.log('OK 当日清仓（不留隔夜）：入场当天最后一根强制离场')

  // 出场条件 且 / 或
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-exit', name: '出场关系表',
        fields: [
          { key: 'e_time', label: '时间', type: 'text' },
          { key: 'e_close', label: '收盘', type: 'number' }
        ],
        rows: [10, 11, 12, 13, 14].map((v, i) => ({
          date: '2026-11-11',
          values: { e_time: '2026-11-11 09:3' + i, e_close: v }
        }))
      }
    }
  })
  const mkExitCard = async (logic) => {
    const saved = await post('/theory/action', {
      type: 'saveCard',
      payload: {
        card: {
          id: '', name: '出场关系卡-' + logic, action: 'wait', exitLogic: logic,
          conditions: [{ field: '收盘', op: '>', value: 0 }],
          exitConditions: [
            { field: '收盘', op: '>', value: 999 },
            { field: '收盘', op: '>', value: 11 }
          ],
          stopConditions: []
        }
      }
    })
    return saved.body.theory.cards.find((c) => c.name === '出场关系卡-' + logic)
  }
  const cardAnd = await mkExitCard('and')
  const cardOr = await mkExitCard('or')
  const runAnd = await post('/theory/action', { type: 'runBacktest', payload: { cardId: cardAnd.id, datasetId: 'ds-exit', priceField: 'e_close', holdDays: 0 } })
  const runOr = await post('/theory/action', { type: 'runBacktest', payload: { cardId: cardOr.id, datasetId: 'ds-exit', priceField: 'e_close', holdDays: 0 } })
  const andDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: runAnd.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  const orDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: runOr.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  assert.strictEqual(andDetail.trades[0].reason, 'maxHold', '且：一条永远不满足，只能到期离场')
  assert.strictEqual(orDetail.trades[0].reason, 'exit', '或：任一条满足就离场')
  assert.ok(orDetail.trades[0].bars < andDetail.trades[0].bars, '或比且更早离场')
  assert.ok(/收盘/.test(orDetail.trades[0].reasonDetail || ''), '离场应记下触发它的条件：' + orDetail.trades[0].reasonDetail)
  assert.ok(/到期/.test(andDetail.trades[0].reasonDetail || ''), '到期离场应有说明')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-exit' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: cardAnd.id } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: cardOr.id } })
  console.log('OK 出场条件：且 / 或 可选（AND 要全满足，OR 任一满足）')

  // 出场情景：每个情景内部 且/或，任一情景满足就离场
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-scene', name: '情景表',
        fields: [
          { key: 's_time', label: '时间', type: 'text' },
          { key: 's_close', label: '收盘', type: 'number' }
        ],
        rows: [10, 11, 12, 13, 14].map((v, i) => ({
          date: '2026-11-11',
          values: { s_time: '2026-11-11 09:3' + i, s_close: v }
        }))
      }
    }
  })
  const sceneCard = (await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: '', name: '情景测试卡', action: 'wait',
        conditions: [{ field: '收盘', op: '>', value: 0 }],
        exitGroups: [
          { logic: 'and', conditions: [{ field: '收盘', op: '>', value: 999 }, { field: '收盘', op: '>', value: 11 }] },
          { logic: 'or', conditions: [{ field: '收盘', op: '>', value: 999 }, { field: '收盘', op: '>', value: 11 }] }
        ],
        stopConditions: []
      }
    }
  })).body.theory.cards.find((c) => c.name === '情景测试卡')
  assert.strictEqual(sceneCard.exitGroups.length, 2, '应存下两个出场情景')
  const sceneRun = await post('/theory/action', { type: 'runBacktest', payload: { cardId: sceneCard.id, datasetId: 'ds-scene', priceField: 's_close', holdDays: 0 } })
  const sceneDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: sceneRun.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  assert.strictEqual(sceneDetail.trades[0].reason, 'exit', '情景二（或）应触发离场')
  assert.ok(/情景2/.test(sceneDetail.trades[0].reasonDetail || ''), '离场原因应写明情景二：' + sceneDetail.trades[0].reasonDetail)
  assert.strictEqual(sceneDetail.trades[0].exitGroup, 2, '交易应记录出场情景 2')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-scene' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: sceneCard.id } })
  console.log('OK 出场情景：情景内 且/或 + 任一情景满足即离场')

  // 成本：手续费（单边）+ 滑点（每边价格）都从收益里扣
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-cost', name: '成本表',
        fields: [
          { key: 'c_time', label: '时间', type: 'text' },
          { key: 'c_close', label: '收盘', type: 'number' }
        ],
        rows: [10, 11, 12, 13, 14].map((v, i) => ({
          date: '2026-11-11',
          values: { c_time: '2026-11-11 09:3' + i, c_close: v }
        }))
      }
    }
  })
  const costCard = (await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: '', name: '成本测试卡', action: 'wait',
        conditions: [{ field: '收盘', op: '>', value: 0 }],
        exitConditions: [{ field: '收盘', op: '>', value: 999 }],
        stopConditions: []
      }
    }
  })).body.theory.cards.find((c) => c.name === '成本测试卡')
  const costNo = await post('/theory/action', { type: 'runBacktest', payload: { cardId: costCard.id, datasetId: 'ds-cost', priceField: 'c_close', holdDays: 0 } })
  const costYes = await post('/theory/action', { type: 'runBacktest', payload: { cardId: costCard.id, datasetId: 'ds-cost', priceField: 'c_close', holdDays: 0, feeSide: 2.18 / 36300, slip: 0.001 } })
  const noDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: costNo.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  const yesDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: costYes.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  assert.ok(yesDetail.trades[0].ret < noDetail.trades[0].ret, '扣成本后收益应更低')
  assert.ok(Math.abs(yesDetail.trades[0].grossRet - noDetail.trades[0].ret) < 0.0001, 'grossRet 应等于不扣成本的收益')
  assert.strictEqual(costYes.body.theory.backtests[0].feeSide, 2.18 / 36300)
  assert.strictEqual(costYes.body.theory.backtests[0].slip, 0.001)
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-cost' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: costCard.id } })
  console.log('OK 回测成本：单边手续费 + 每边滑点 从收益里扣（并记 grossRet）')

  // 成交价：下一根开盘价（入场和触发离场都用下一根开盘；没有开盘列退回收盘）
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-open', name: '开盘表',
        fields: [
          { key: 'o_time', label: '时间', type: 'text' },
          { key: 'o_open', label: '开盘', type: 'number' },
          { key: 'o_close', label: '收盘', type: 'number' }
        ],
        rows: [
          { date: '2026-11-11', values: { o_time: '2026-11-11 09:30', o_open: 10, o_close: 10 } },
          { date: '2026-11-11', values: { o_time: '2026-11-11 09:31', o_open: 11, o_close: 12 } },
          { date: '2026-11-11', values: { o_time: '2026-11-11 09:32', o_open: 13, o_close: 14 } }
        ]
      }
    }
  })
  const openCardT = (await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: '', name: '开盘成交测试卡', action: 'wait',
        conditions: [{ field: '收盘', op: '>', value: 0 }],
        exitConditions: [{ field: '收盘', op: '>', value: 999 }],
        stopConditions: []
      }
    }
  })).body.theory.cards.find((c) => c.name === '开盘成交测试卡')
  const openRun = await post('/theory/action', { type: 'runBacktest', payload: { cardId: openCardT.id, datasetId: 'ds-open', priceField: 'o_close', holdDays: 0, entryMode: 'next' } })
  assert.strictEqual(openRun.body.theory.backtests[0].entryMode, 'next', '回测记录应保存入场成交方式')
  const openDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: openRun.body.theory.backtests[0].id } })).body.theory.lastRunDetail
  const tOpen = openDetail.trades[0]
  assert.strictEqual(tOpen.openPrice, 11, '入场应按下一根开盘价 11 成交')
  assert.ok(Math.abs(tOpen.grossRet - (14 / 11 - 1)) < 0.0001, '毛收益应按 11 入场、到期收盘 14 离场：' + tOpen.grossRet)
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-open' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: openCardT.id } })
  console.log('OK 成交价：下一根开盘价（入场/离场），信号当根收盘/下一根收盘可选')

    // 本机模板：存在用户数据目录，只在 /theory/state 返回，不写进 theory.json
  writeFileSync(join(dir, 'local-templates.json'), JSON.stringify([
    { name: '回踩拐头', description: '依赖均价线', steps: [{ op: 'pullback', vwap: '均价线', low: '最低', source: '收盘', open: '开盘', band: 0.002, pierce: 0, prior: 3, out: '回踩拐头' }] }
  ]), 'utf8')
  const withTpl = await get('/theory/state')
  assert.ok(Array.isArray(withTpl.body.theory.localTemplates), 'state 应带 localTemplates')
  assert.strictEqual(withTpl.body.theory.localTemplates[0].name, '回踩拐头')
  assert.strictEqual(withTpl.body.theory.localTemplates[0].steps[0].op, 'pullback')
  await post('/theory/action', { type: 'saveCard', payload: { card: { id: 'card-tpl', name: '模板测试卡', conditions: [], exitConditions: [] } } })
  const stored = JSON.parse(readFileSync(join(dir, 'theory.json'), 'utf8'))
  assert.strictEqual(stored.localTemplates, undefined, '本机模板不应写进 theory.json')
  await post('/theory/action', { type: 'deleteCard', payload: { id: 'card-tpl' } })
  // 本机模板保存：维度回写 local-templates.json
  const saveTpl = await post('/theory/action', {
    type: 'saveLocalTemplate',
    payload: { template: {
      name: '回踩拐头', description: '改过的规则摘要', desc: '新一句话', formula: '新公式',
      tag: '本机', version: 2, effectiveFrom: '2026-12-01',
      source: { mode: 'manual', note: '来源备注' }, content: '内容说明', note: '备注',
      steps: [{ op: 'pullback', vwap: '均价线', low: '最低', source: '收盘', open: '开盘', band: 0.002, pierce: 0, prior: 3, out: '回踩拐头' }]
    } }
  })
  assert.strictEqual(saveTpl.status, 200, '保存本机模板应成功：' + JSON.stringify(saveTpl.body && saveTpl.body.error))
  const tplSaved = JSON.parse(readFileSync(join(dir, 'local-templates.json'), 'utf8'))[0]
  assert.strictEqual(tplSaved.tag, '本机', '本机模板标签应落盘')
  assert.strictEqual(tplSaved.version, 2, '本机模板版本应落盘')
  assert.strictEqual(tplSaved.description, '改过的规则摘要')
  assert.ok(tplSaved.source && tplSaved.source.updatedAt, '保存时应更新最近更新时间')
  const afterTplState = await get('/theory/state')
  assert.strictEqual(afterTplState.body.theory.localTemplates[0].tag, '本机', 'state 应返回新的本机模板维度')
  console.log('OK 本机模板：只从用户数据目录读取，不写进 theory.json（不随插件发布）')

  // 字段分享包导入：字段标准 + 本机模板；重复导入记覆盖
  const pkg = {
    format: 'dsh-positions-field-package', version: 1, name: '分享测试',
    standards: [{
      id: 'std-share-test', name: '分享测试', kind: 'band',
      inputs: [{ key: 'amp', label: '振幅', type: 'number' }],
      outputs: [{ key: 'band', label: '分享测试', type: 'enum', options: ['低', '中', '高'] }],
      engine: { mode: 'constant', thresholds: { low: 1, mid: 3 } }
    }],
    localTemplates: [{
      name: '分享模板', description: '来自分享', tag: '分享', version: 2,
      steps: [{ op: 'ma', period: 5, target: '收盘', out: '分享MA5' }]
    }]
  }
  const imp1 = await post('/theory/action', { type: 'importFieldPackage', payload: { package: pkg } })
  assert.strictEqual(imp1.status, 200, '导入字段包应成功：' + JSON.stringify(imp1.body && imp1.body.error))
  assert.deepStrictEqual(imp1.body.theory.lastFieldImport.added, ['分享测试'])
  assert.deepStrictEqual(imp1.body.theory.lastFieldImport.templates, ['分享模板'])
  const sharedStd = imp1.body.theory.standards.find((x) => x.id === 'std-share-test')
  assert.ok(sharedStd && sharedStd.name === '分享测试', '导入后应出现该字段标准')
  assert.ok(imp1.body.theory.localTemplates.some((x) => x.name === '分享模板' && x.tag === '分享'), '导入后应出现该本机模板')
  const imp2 = await post('/theory/action', { type: 'importFieldPackage', payload: { package: pkg } })
  assert.deepStrictEqual(imp2.body.theory.lastFieldImport.updated, ['分享测试'])
  assert.deepStrictEqual(imp2.body.theory.lastFieldImport.added, [], '重复导入不应重复新增')
  const badPkg = await post('/theory/action', { type: 'importFieldPackage', payload: { package: { format: 'other', standards: [] } } })
  assert.strictEqual(badPkg.status, 400, '不是字段分享文档应拒绝')
  await post('/theory/action', { type: 'deleteStandard', payload: { id: 'std-share-test' } })
  console.log('OK 字段分享导入：字段标准 + 本机模板 / 重复覆盖 / 拒绝异格式')

  // 字段标准：点药丸=把输出列算进当前表（再点覆盖重算，不重复加列）
  await post('/theory/action', {
    type: 'saveDataset',
    payload: { dataset: {
      id: 'ds-std-apply', name: '标准算列表',
      fields: [
        { key: 'f_amp', label: '振幅', type: 'number' },
        { key: 'f_ind', label: '行业', type: 'text' }
      ],
      rows: [0.5, 3, 5].map((v) => ({ date: '2026-12-01', values: { f_amp: v, f_ind: '默认' } }))
    } }
  })
  const stdApply = await post('/theory/action', { type: 'applyStandard', payload: { datasetId: 'ds-std-apply', standardId: 'std-band-amp' } })
  assert.strictEqual(stdApply.status, 200, '字段标准算列应成功：' + JSON.stringify(stdApply.body && stdApply.body.error))
  const stdDs = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-std-apply' } })).body.theory.dataset
  const ampField = stdDs.fields.find((f) => f.label === '振幅档')
  assert.ok(ampField, '应生成「振幅档」列：' + JSON.stringify(stdDs.fields.map((f) => f.label)))
  assert.deepStrictEqual(stdDs.rows.map((r) => r.values[ampField.key]), ['低', '中', '高'], '分档应算对')
  assert.ok(stdDs.appliedColumns.some((x) => x.op === 'standard' && x.out === '振幅档'), '应记入加工项（可重算/删除）')
  const stdApply2 = await post('/theory/action', { type: 'applyStandard', payload: { datasetId: 'ds-std-apply', standardId: 'std-band-amp' } })
  assert.strictEqual(stdApply2.status, 200)
  const stdDs2 = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-std-apply' } })).body.theory.dataset
  assert.strictEqual(stdDs2.fields.filter((f) => f.label === '振幅档').length, 1, '重复点击不应重复加列')
  assert.deepStrictEqual(stdDs2.rows.map((r) => r.values[ampField.key]), ['低', '中', '高'], '重复点击应覆盖重算')
  const stdRecalc = await post('/theory/action', { type: 'recomputeColumns', payload: { datasetId: 'ds-std-apply' } })
  assert.strictEqual(stdRecalc.status, 200, '重算加工列应成功')
  const stdDs3 = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-std-apply' } })).body.theory.dataset
  assert.deepStrictEqual(stdDs3.rows.map((r) => r.values[ampField.key]), ['低', '中', '高'], '重算加工列后字段标准列应保持')
  const stdNoInput = await post('/theory/action', { type: 'applyStandard', payload: { datasetId: 'ds-std-apply', standardId: 'std-band-vol' } })
  assert.strictEqual(stdNoInput.status, 400, '缺输入列时应给出明确错误')
  assert.ok(String(stdNoInput.body.error).includes('量比'), '错误应指出缺哪一列：' + stdNoInput.body.error)
  // 字段草稿试算：只读，不写列
  const pv = await post('/theory/action', {
    type: 'previewStandard',
    payload: { datasetId: 'ds-std-apply', standard: {
      name: '振幅测试', kind: 'band',
      inputs: [{ key: 'amp', label: '振幅', type: 'number' }, { key: 'industry', label: '行业', type: 'enum' }],
      outputs: [{ key: 'band', label: '振幅测试', type: 'enum', options: ['低', '中', '高'] }],
      engine: { mode: 'industry', thresholds: { low: 1, mid: 3 }, industries: [{ name: '默认', low: 2, mid: 4 }] }
    } }
  })
  assert.strictEqual(pv.status, 200, '试算应成功：' + JSON.stringify(pv.body && pv.body.error))
  assert.strictEqual(pv.body.theory.lastFieldPreview.ok, true)
  assert.strictEqual(pv.body.theory.lastFieldPreview.computed, 3, '三行都应算出')
  assert.deepStrictEqual(pv.body.theory.lastFieldPreview.counts, { 低: 1, 中: 1, 高: 1 }, '试算分档计数应正确')
  const pvDs = (await post('/theory/action', { type: 'getDataset', payload: { id: 'ds-std-apply' } })).body.theory.dataset
  assert.ok(!pvDs.fields.some((f) => f.label === '振幅测试'), '试算不应把列写进表')
  const pvMiss = await post('/theory/action', {
    type: 'previewStandard',
    payload: { datasetId: 'ds-std-apply', standard: {
      name: '缺列测试', kind: 'band',
      inputs: [{ key: 'vol', label: '量比', type: 'number' }],
      outputs: [{ key: 'band', label: '缺列测试', type: 'enum', options: ['低', '中', '高'] }],
      engine: { mode: 'constant', thresholds: { low: 1, mid: 3 } }
    } }
  })
  assert.strictEqual(pvMiss.body.theory.lastFieldPreview.ok, false, '缺输入列应返回失败说明')
  assert.ok(String(pvMiss.body.theory.lastFieldPreview.message).includes('量比'), '应指出缺哪列')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-std-apply' } })
  console.log('OK 字段标准算列：点名称把输出列算进表 / 覆盖重算 / 缺输入列提示')

  // 入场情景：每个情景内部 且/或，任一情景满足就入场
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-entry', name: '入场情景表',
        fields: [
          { key: 'e2_time', label: '时间', type: 'text' },
          { key: 'e2_close', label: '收盘', type: 'number' }
        ],
        rows: [10, 11, 12, 13, 14].map((v, i) => ({
          date: '2026-11-11',
          values: { e2_time: '2026-11-11 09:3' + i, e2_close: v }
        }))
      }
    }
  })
  const entryCard = (await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: '', name: '入场情景测试卡', action: 'wait',
        entryGroups: [
          { logic: 'and', conditions: [{ field: '收盘', op: '>', value: 999 }, { field: '收盘', op: '>', value: 0 }] },
          { logic: 'or', conditions: [{ field: '收盘', op: '>', value: 999 }, { field: '收盘', op: '>', value: 11 }] }
        ],
        exitConditions: [{ field: '收盘', op: '>', value: 999 }],
        stopConditions: []
      }
    }
  })).body.theory.cards.find((c) => c.name === '入场情景测试卡')
  assert.strictEqual(entryCard.entryGroups.length, 2, '应存下两个入场情景')
  assert.strictEqual(entryCard.conditions.length, 2, 'conditions 同步为第一个情景')
  const entryRun = await post('/theory/action', { type: 'runBacktest', payload: { cardId: entryCard.id, datasetId: 'ds-entry', priceField: 'e2_close', holdDays: 0 } })
  assert.strictEqual(entryRun.status, 200, '入场情景卡应能回测：' + JSON.stringify(entryRun.body && entryRun.body.error))
  const entryRunRec = entryRun.body.theory.backtests[0]
  assert.strictEqual(entryRunRec.entryGroups.length, 2, '回测记录应记下入场情景')
  const entryDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: entryRunRec.id } })).body.theory.lastRunDetail
  assert.ok(entryDetail.trades.length >= 1, '第二情景（或）应触发入场')
  assert.strictEqual(entryDetail.trades[0].entryGroup, 2, '交易应记录入场情景 2')
  assert.ok(/入场情景 2/.test(entryDetail.trades[0].entryDetail || ''), 'entryDetail 应写明入场情景：' + entryDetail.trades[0].entryDetail)
  assert.strictEqual(entryDetail.trades[0].exitGroup, 0, '强制离场没有出场情景')
  const offCard = (await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: '', name: '不应用条件测试卡', action: 'wait',
        entryGroups: [{
          logic: 'and',
          conditions: [
            { field: '收盘', op: '>', value: 0 },
            { field: '收盘', op: '>', value: 999, enabled: false }
          ]
        }],
        exitConditions: [{ field: '收盘', op: '>', value: 999 }],
        stopConditions: []
      }
    }
  })).body.theory.cards.find((c) => c.name === '不应用条件测试卡')
  assert.strictEqual(offCard.entryGroups[0].conditions[1].enabled, false, '取消应用的条件应保存 enabled=false')
  const offRun = await post('/theory/action', { type: 'runBacktest', payload: { cardId: offCard.id, datasetId: 'ds-entry', priceField: 'e2_close', holdDays: 0 } })
  assert.strictEqual(offRun.status, 200, '不应用的条件应被跳过，回测不应被 false 条件挡住：' + JSON.stringify(offRun.body && offRun.body.error))
  const offRunRec = offRun.body.theory.backtests[0]
  assert.ok(offRunRec.summary.trades >= 1, '跳过不应用条件后应能产生交易')
  assert.strictEqual(offRunRec.ruleSnapshot.entryGroups[0].conditions[1].enabled, false, '回测记录应保留不应用标记')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-entry' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: entryCard.id } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: offCard.id } })
  console.log('OK 入场情景：情景内 且/或 + 任一情景满足即入场')

  // 时序情景：锚点（偏移0）之后第 N 根核对，最大偏移那根触发
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-seq-entry', name: '时序入场表',
        fields: [
          { key: 'se_time', label: '时间', type: 'text' },
          { key: 'se_open', label: '开盘', type: 'number' },
          { key: 'se_close', label: '收盘', type: 'number' },
          { key: 'se_rsi', label: 'RSI6', type: 'number' }
        ],
        rows: [
          ['09:30', 10.0, 10.1, 20], ['09:31', 11.0, 11.1, 35], ['09:32', 12.0, 12.1, 40],
          ['09:33', 13.0, 13.1, 15], ['09:34', 14.0, 14.1, 50], ['09:35', 15.0, 15.1, 33],
          ['09:36', 16.0, 16.1, 34], ['09:37', 17.0, 17.1, 35]
        ].map(([time, open, close, rsi]) => ({
          date: '2026-11-11',
          values: { se_time: '2026-11-11 ' + time, se_open: open, se_close: close, se_rsi: rsi }
        }))
      }
    }
  })
  const seqCard = (await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: '', name: '时序入场测试卡', action: 'wait',
        entryGroups: [{
          logic: 'and',
          conditions: [{ field: 'RSI6', op: '<', value: 25 }],
          steps: [
            { offset: 0, logic: 'and', conditions: [{ field: 'RSI6', op: '<', value: 25 }] },
            { offset: 2, logic: 'and', conditions: [{ field: 'RSI6', op: '>', value: 30 }] }
          ]
        }],
        exitConditions: [{ field: '收盘', op: '>', value: 999 }]
      }
    }
  })).body.theory.cards.find((c) => c.name === '时序入场测试卡')
  assert.strictEqual(seqCard.entryGroups[0].steps.length, 2, '应存下时序步骤')
  assert.deepStrictEqual(seqCard.entryGroups[0].steps.map((s) => s.offset), [0, 2], '锚点0 + 后续偏移2')
  assert.strictEqual(seqCard.entryGroups[0].conditions.length, 1, 'conditions 应镜像锚点条件')
  const seqRun = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: seqCard.id, datasetId: 'ds-seq-entry', priceField: 'se_close', holdDays: 0 }
  })
  assert.strictEqual(seqRun.status, 200, '时序卡应能回测：' + JSON.stringify(seqRun.body && seqRun.body.error))
  const seqRunRec = seqRun.body.theory.backtests[0]
  assert.strictEqual(seqRunRec.entryGroups[0].steps.length, 2, '回测记录应保留时序步骤')
  const seqDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: seqRunRec.id } })).body.theory.lastRunDetail
  assert.strictEqual(seqDetail.trades.length, 1, '只应产生一笔交易')
  assert.strictEqual(seqDetail.trades[0].openAt, '2026-11-11 09:33', '偏移 +2 应在第3根确认，信号下一根开盘入场')
  assert.strictEqual(seqDetail.trades[0].openPrice, 13, '入场价应是下一根（09:33）开盘价')
  assert.ok(/时序/.test(seqDetail.trades[0].entryDetail || '') && /锚点后\+2根/.test(seqDetail.trades[0].entryDetail || ''),
    'entryDetail 应写明时序与偏移：' + seqDetail.trades[0].entryDetail)
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-seq-entry' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: seqCard.id } })

  // 时序出场：锚点不能早于入场；两个偏移都满足后才离场
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-seq-exit', name: '时序出场表',
        fields: [
          { key: 'sx_time', label: '时间', type: 'text' },
          { key: 'sx_open', label: '开盘', type: 'number' },
          { key: 'sx_close', label: '收盘', type: 'number' }
        ],
        rows: [5, 2, 7, 3, 8, 4, 9].map((v, i) => ({
          date: '2026-11-12',
          values: { sx_time: '2026-11-12 09:3' + i, sx_open: v, sx_close: v }
        }))
      }
    }
  })
  const seqExitCard = (await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: '', name: '时序出场测试卡', action: 'wait',
        conditions: [{ field: '收盘', op: '>', value: 0 }],
        exitGroups: [{
          logic: 'and',
          conditions: [{ field: '收盘', op: '>=', value: 5 }],
          steps: [
            { offset: 0, logic: 'and', conditions: [{ field: '收盘', op: '>=', value: 5 }] },
            { offset: 2, logic: 'and', conditions: [{ field: '收盘', op: '>=', value: 7 }] }
          ]
        }]
      }
    }
  })).body.theory.cards.find((c) => c.name === '时序出场测试卡')
  assert.strictEqual(seqExitCard.exitGroups[0].steps.length, 2, '应存下时序出场步骤')
  const seqExitRun = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: seqExitCard.id, datasetId: 'ds-seq-exit', priceField: 'sx_close', holdDays: 0 }
  })
  assert.strictEqual(seqExitRun.status, 200, '时序出场卡应能回测：' + JSON.stringify(seqExitRun.body && seqExitRun.body.error))
  const seqExitRec = seqExitRun.body.theory.backtests[0]
  const seqExitDetail = (await post('/theory/action', { type: 'getBacktest', payload: { id: seqExitRec.id } })).body.theory.lastRunDetail
  assert.strictEqual(seqExitDetail.trades.length, 1, '时序出场应只有一笔交易')
  assert.strictEqual(seqExitDetail.trades[0].openAt, '2026-11-12 09:31', '第一根满足入场，下一根开盘入场')
  assert.strictEqual(seqExitDetail.trades[0].exitGroup, 1, '时序出场应记出场情景 1')
  assert.strictEqual(seqExitDetail.trades[0].closeAt, '2026-11-12 09:35', '锚点+2 应在 09:34 触发，下一根 09:35 离场')
  assert.strictEqual(seqExitDetail.trades[0].closePrice, 4, '离场价应是下一根开盘价')
  assert.ok(/时序/.test(seqExitDetail.trades[0].reasonDetail || '') && /锚点后\+2根/.test(seqExitDetail.trades[0].reasonDetail || ''),
    'reasonDetail 应写明时序出场：' + seqExitDetail.trades[0].reasonDetail)
  const badSeq = await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        name: '缺锚点时序卡',
        entryGroups: [{ steps: [{ offset: 2, conditions: [{ field: '收盘', op: '>', value: 1 }] }] }]
      }
    }
  })
  assert.strictEqual(badSeq.status, 400, '时序情景缺锚点应保存失败')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-seq-exit' } })
  await post('/theory/action', { type: 'deleteCard', payload: { id: seqExitCard.id } })
  console.log('OK 时序情景：锚点+偏移触发 / 时序出场不早于入场 / 缺锚点拒绝')

  // 同周期条件内的前N根引用（字段/比较列取前N根）
  await post('/theory/action', {
    type: 'saveDataset',
    payload: {
      dataset: {
        id: 'ds-lag', name: '前N根引用表',
        fields: [
          { key: 'lg_time', label: '时间', type: 'text' },
          { key: 'lg_close', label: '收盘', type: 'number' }
        ],
        rows: [1, 2, 1, 3, 2, 4].map((v, i) => ({
          date: '2026-11-13',
          values: { lg_time: '2026-11-13 09:3' + i, lg_close: v }
        }))
      }
    }
  })
  const lagCard = (await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: '', name: '前N根引用测试卡', action: 'wait',
        conditions: [{ field: '收盘', op: '>', refField: '收盘', refFactor: 1, refOffset: 1 }]
      }
    }
  })).body.theory.cards.find((c) => c.name === '前N根引用测试卡')
  assert.strictEqual(lagCard.conditions[0].refOffset, 1, '比较列取前1根应保存')
  const lagRun = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: lagCard.id, datasetId: 'ds-lag', priceField: 'lg_close', holdDays: 1 }
  })
  assert.strictEqual(lagRun.status, 200, '前N根条件应能回测：' + JSON.stringify(lagRun.body && lagRun.body.error))
  const lagRec = lagRun.body.theory.backtests[0]
  assert.strictEqual(lagRec.summary.signals, 2, '收盘 > 前1根收盘 应命中 2 次（i=1、i=3），实际 ' + lagRec.summary.signals)
  assert.strictEqual(lagRec.conditions[0].refOffset, 1, '回测记录应保留 refOffset')
  const lagFilterCard = (await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: '', name: '前N根过滤测试卡', action: 'wait',
        conditions: [{ field: '收盘', op: '>', value: 0 }],
        filters: [{ field: '收盘', op: '>', value: 2, fieldOffset: 1 }]
      }
    }
  })).body.theory.cards.find((c) => c.name === '前N根过滤测试卡')
  assert.strictEqual(lagFilterCard.filters[0].fieldOffset, 1, '左字段取前1根应保存')
  const lagFilterRun = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: lagFilterCard.id, datasetId: 'ds-lag', priceField: 'lg_close', holdDays: 1 }
  })
  assert.strictEqual(lagFilterRun.status, 200, '前N根过滤应能回测：' + JSON.stringify(lagFilterRun.body && lagFilterRun.body.error))
  assert.strictEqual(lagFilterRun.body.theory.backtests[0].summary.signals, 1, '过滤取前1根 >2 应只在 i=4 命中一次')
  const lagSeqCard = (await post('/theory/action', {
    type: 'saveCard',
    payload: {
      card: {
        id: '', name: '时序前N根测试卡', action: 'wait',
        entryGroups: [{
          logic: 'and',
          conditions: [{ field: '收盘', op: '>', value: 0 }],
          steps: [
            { offset: 0, logic: 'and', conditions: [{ field: '收盘', op: '>', value: 0 }] },
            { offset: 2, logic: 'and', conditions: [{ field: '收盘', op: '>', refField: '收盘', refFactor: 1, refOffset: 1 }] }
          ]
        }]
      }
    }
  })).body.theory.cards.find((c) => c.name === '时序前N根测试卡')
  assert.strictEqual(lagSeqCard.entryGroups[0].steps[1].conditions[0].refOffset, 1, '时序步里的前N根应保存')
  const lagSeqRun = await post('/theory/action', {
    type: 'runBacktest',
    payload: { cardId: lagSeqCard.id, datasetId: 'ds-lag', priceField: 'lg_close', holdDays: 1 }
  })
  assert.strictEqual(lagSeqRun.status, 200, '时序步内前N根应能回测：' + JSON.stringify(lagSeqRun.body && lagSeqRun.body.error))
  assert.strictEqual(lagSeqRun.body.theory.backtests[0].summary.signals, 1, '时序步内 收盘 > 前1根收盘 应只在 i=3 命中一次')
  await post('/theory/action', { type: 'deleteDataset', payload: { id: 'ds-lag' } })
  for (const c of [lagCard, lagFilterCard, lagSeqCard]) await post('/theory/action', { type: 'deleteCard', payload: { id: c.id } })
  console.log('OK 同周期前N根引用：条件取前N根 / 过滤取前N根 / 时序步内取前N根')

  // ===== AI 对比面板：多股票 × 多周期关键字 / 缓存 / 失败保留旧结果 =====
  try {
    ctx.llm = {
      stream: async () => {
        llmState.calls++
        if (llmState.fail) throw new Error(llmState.fail)
        return { text: llmState.text }
      }
    }
    ctx.agentDefaultModel = { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) }
    const bars = []
    for (let i = 0; i < 70; i++) {
      const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)
      const close = 10 + i * 0.1
      bars.push([date, (close - 0.05).toFixed(2), close.toFixed(2), (close + 0.1).toFixed(2),
        (close - 0.1).toFixed(2), String(1000 + i), '0', '1.5', '1.0', '0.1', '0.5'].join(','))
    }
    const trends = Array.from({ length: 30 }, (_, i) => {
      const price = (10 + Math.sin(i / 4) * 0.05).toFixed(2)
      return ['2026-12-08 09:' + String(30 + i).padStart(2, '0'), price, price, price, price, '100', '100000', '10.02'].join(',')
    })
    let lastKlineUrl = ''
    __test.setAiFetch(async (url) => {
      const target = String(url)
      if (target.includes('/kline/get')) {
        lastKlineUrl = target
        return { data: { name: '测试股', klines: bars } }
      }
      if (target.includes('/trends2/get')) return { data: { name: '测试股', preClose: 10, decimal: 2, trends } }
      if (target.includes('searchapi.eastmoney.com')) {
        return {
          QuotationCodeTable: {
            Data: [{ Code: '600000', Name: '测试浦发', QuoteID: '1.600000', SecurityTypeName: '沪A', Classify: 'AStock' }]
          }
        }
      }
      throw new Error('测试没有 stub 这个地址：' + target)
    })

    // 解析器容错：纯 JSON / 代码块 / 标题格式
    assert.strictEqual(__test.parseAiBoardCell('{"conclusion":"偏空","action":"减仓","key":"压力11"}').action, '减仓')
    assert.strictEqual(__test.parseAiBoardCell('```json\n{"conclusion":"震荡","action":"观望","key":"RSI6 50"}\n```').conclusion, '震荡')
    assert.ok(__test.parseAiBoardCell('结论：偏多\n操作：持有\n关键数字：支撑10').conclusion.includes('偏多'))
    assert.ok(__test.buildAiBoardPrompt(
      { name: '测试', code: '600000', market: '沪A' },
      { label: '日线', kind: 'day' },
      { snapshot: { asOf: '2026-12-08' }, block: '【数据】' }
    ).includes('只输出一个 JSON 对象'))

    const boardAdded = await post('/ai/action', { type: 'addStock', payload: { code: '600000', name: '测试浦发', quoteId: '1.600000', market: '沪A' } })
    assert.strictEqual(boardAdded.status, 200)
    const boardStockId = boardAdded.body.ai.stocks[0].id
    assert.ok(boardAdded.body.ai.board && Array.isArray(boardAdded.body.ai.board.selection.stockIds), 'ai 应带 board 结构')
    const boardSel = await post('/ai/action', {
      type: 'saveBoardSelection',
      payload: { stockIds: [boardStockId, '不存在'], periods: ['daily', 'minute', 'bad'] }
    })
    assert.deepStrictEqual(boardSel.body.ai.board.selection.stockIds, [boardStockId], '无效股票 id 应过滤')
    assert.deepStrictEqual(boardSel.body.ai.board.selection.periods, ['daily', 'minute'], '无效周期应过滤')

    llmState.calls = 0
    llmState.text = '{"conclusion":"偏多","action":"持有","key":"支撑10.20/压力11.00"}'
    const boardDaily = await post('/ai/action', { type: 'analyzeBoardCell', payload: { id: boardStockId, period: 'daily' } })
    const dailyCell = boardDaily.body.ai.board.cells[boardStockId + '|daily']
    assert.ok(dailyCell && !dailyCell.failed, '应存下日线关键字')
    assert.strictEqual(dailyCell.conclusion, '偏多')
    assert.strictEqual(dailyCell.action, '持有')
    assert.ok(dailyCell.key.includes('支撑'))
    assert.ok(dailyCell.at, '应记录生成时间')
    assert.strictEqual(llmState.calls, 1, '逐格调用一次模型')
    assert.strictEqual(boardDaily.body.ai.stocks[0].messages.length, 0, '对比面板不写入单股对话记录')

    const boardCached = await post('/ai/action', { type: 'analyzeBoardCell', payload: { id: boardStockId, period: 'daily' } })
    assert.strictEqual(llmState.calls, 1, '已缓存的格子默认不重复调用模型')
    assert.ok(boardCached.body.ai.board.cells[boardStockId + '|daily'])

    const boardForced = await post('/ai/action', { type: 'analyzeBoardCell', payload: { id: boardStockId, period: 'daily', force: true } })
    assert.strictEqual(llmState.calls, 2, '全部重算才再次调用模型')
    assert.strictEqual(boardForced.status, 200)

    const boardMinute = await post('/ai/action', { type: 'analyzeBoardCell', payload: { id: boardStockId, period: 'minute' } })
    const minuteCell = boardMinute.body.ai.board.cells[boardStockId + '|minute']
    assert.ok(minuteCell && !minuteCell.failed, '分时格子应生成')
    assert.strictEqual(minuteCell.snapshot.asOf, '2026-12-08 09:59')

    // 模型失败：已有格子保留旧关键字 + lastError；没有旧格子则存 failed
    llmState.calls = 0
    llmState.fail = '模型超时'
    const overwritten = await post('/ai/action', { type: 'analyzeBoardCell', payload: { id: boardStockId, period: 'daily', force: true } })
    const keptCell = overwritten.body.ai.board.cells[boardStockId + '|daily']
    assert.strictEqual(keptCell.conclusion, '偏多', '重算失败应保留旧结论')
    assert.ok(keptCell.lastError, '应记录上次失败原因')

    const failedCell = await post('/ai/action', { type: 'analyzeBoardCell', payload: { id: boardStockId, period: 'weekly' } })
    const weeklyCell = failedCell.body.ai.board.cells[boardStockId + '|weekly']
    assert.strictEqual(weeklyCell.failed, true, '新格子失败应标 failed')
    assert.ok(weeklyCell.error.includes('模型超时'))
    llmState.fail = ''
    llmState.text = '{"conclusion":"偏多","action":"持有","key":"支撑10.20"}'

    const boardLoaded = await get('/ai/state')
    assert.ok(boardLoaded.body.ai.board.cells[boardStockId + '|daily'], 'board 应随 ai.json 落盘')

    // K线图接口：日线多取历史、分时给点；不写 ai 状态
    const chartDaily = await get('/ai/chart?id=' + boardStockId + '&period=daily')
    assert.strictEqual(chartDaily.status, 200)
    assert.ok(chartDaily.body.ok, 'K线接口应返回 ok')
    assert.strictEqual(chartDaily.body.chart.period, 'daily')
    assert.strictEqual(chartDaily.body.chart.bars.length, 70)
    assert.ok(lastKlineUrl.includes('lmt=250'), '图表日线应请求 250 根（比 AI 提示词的 120 多）')
    assert.ok(chartDaily.body.chart.bars[0].o !== undefined && chartDaily.body.chart.bars[0].c !== undefined, 'K线应有 OHLC')
    const chartMinute = await get('/ai/chart?id=' + boardStockId + '&period=minute')
    assert.ok(chartMinute.body.ok && chartMinute.body.chart.points.length === 30, '分时图应返回分钟点')
    assert.strictEqual(chartMinute.body.chart.points[0].avg, 10.02, '分时点应带均价')
    const chartMissing = await get('/ai/chart?id=没有这个id&period=daily')
    assert.strictEqual(chartMissing.status, 404, '不存在的股票应 404')

    const boardRemoved = await post('/ai/action', { type: 'removeStock', payload: { id: boardStockId } })
    assert.ok(!boardRemoved.body.ai.board.selection.stockIds.includes(boardStockId), '删股票应清理选择')
    assert.ok(!boardRemoved.body.ai.board.cells[boardStockId + '|daily'], '删股票应清理格子')
    console.log('OK AI 对比面板：多选/筛选/逐格关键字/缓存/全部重算/失败保留旧值/删股清理')
  } finally {
    __test.setAiFetch(null)
    delete ctx.llm
    delete ctx.agentDefaultModel
  }

  // ================= 大盘环境引擎（0.51.0） =================
  {
    const day = (i) => new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10)
    const mkBars = (closes) => closes.map((c, i) => ({ date: day(i), open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1000 }))
    const defCfg = defaultMarketConfig()
    const upSlowCloses = Array.from({ length: 100 }, (_, i) => 12 + i * 0.03)
    const upSlow = mkBars(upSlowCloses)

    // ---- 纯函数：档位映射 ----
    const envUp = evaluateMarketEnv({ main: upSlow, aux: [] }, '', defCfg)
    assert.strictEqual(envUp.level, 3, '慢涨多头排列 → L3')
    assert.strictEqual(envUp.levelCode, 'L3')
    assert.strictEqual(envUp.score, 4)
    assert.strictEqual(envUp.baseLevel, 3)
    assert.ok(envUp.checks.every((c) => c.pass), '4 项检查全通过')
    assert.ok(envUp.tags.includes('多头排列'))
    assert.strictEqual(envUp.version, 'market-v1')
    assert.strictEqual(envUp.asOf, upSlow[upSlow.length - 1].date, 'asOf = 最后一根日线日期')
    assert.ok(envUp.positionCap === 1 && envUp.configHash, '输出带仓位上限与 configHash')

    const pullbackBars = upSlow.concat([Object.assign({}, upSlow[upSlow.length - 1], { date: day(100), close: upSlowCloses[99] - 0.3 })])
    const envPull = evaluateMarketEnv({ main: pullbackBars, aux: [] }, '', defCfg)
    assert.strictEqual(envPull.score, 3)
    assert.strictEqual(envPull.level, 2, '上升回调（A✗）→ L2')

    const reboundCloses = []
    for (let i = 0; i < 90; i++) reboundCloses.push(30 - i * 0.05)
    const bounceLow = reboundCloses[reboundCloses.length - 1]
    for (let j = 1; j <= 10; j++) reboundCloses.push(bounceLow + j * 0.1)
    const envReb = evaluateMarketEnv({ main: mkBars(reboundCloses), aux: [] }, '', defCfg)
    assert.strictEqual(envReb.score, 2)
    assert.strictEqual(envReb.level, 1, '下跌反弹（A✓D✓）→ L1')
    assert.ok(envReb.tags.includes('下跌反弹'))

    const bearBars = mkBars(Array.from({ length: 100 }, (_, i) => 30 - i * 0.1))
    const envBear = evaluateMarketEnv({ main: bearBars, aux: [] }, '', defCfg)
    assert.strictEqual(envBear.score, 0)
    assert.strictEqual(envBear.level, 0, '空头排列 → L0')
    assert.ok(envBear.tags.includes('空头排列'))

    const envShort = evaluateMarketEnv({ main: upSlow.slice(0, 40), aux: [] }, '', defCfg)
    assert.strictEqual(envShort.level, null, '不足 maLong 根 → level:null')
    assert.strictEqual(envShort.levelName, '数据不足')
    assert.ok(envShort.tags.includes('数据不足'))

    // ---- 纯函数：修正项（只降不升） ----
    const crashBars = upSlow.concat([Object.assign({}, upSlow[upSlow.length - 1], { date: day(100), close: upSlowCloses[99] * 0.96 })])
    const envCrash = evaluateMarketEnv({ main: crashBars, aux: [] }, '', defCfg)
    assert.strictEqual(envCrash.baseLevel, 2, '急跌当根收盘跌破 MA20，基础档为 L2')
    assert.strictEqual(envCrash.level, 0, '急跌保护 → 直接 L0')
    assert.strictEqual(envCrash.modifiers.find((m) => m.key === 'crashGuard').hit, true)

    const fastUp = mkBars(Array.from({ length: 100 }, (_, i) => 10 * 1.01 ** i))
    const envHot = evaluateMarketEnv({ main: fastUp, aux: [] }, '', defCfg)
    assert.strictEqual(envHot.baseLevel, 3)
    assert.strictEqual(envHot.level, 2, '过热保护降 1 档')
    assert.strictEqual(envHot.modifiers.find((m) => m.key === 'overheat').hit, true)
    assert.ok(envHot.modifiers.every((m) => m.delta <= 0), '修正项只降不升')

    const auxWeakBars = mkBars(Array.from({ length: 100 }, (_, i) => 30 - i * 0.12))
    const envAux = evaluateMarketEnv({ main: upSlow, aux: auxWeakBars }, '', defCfg)
    assert.strictEqual(envAux.baseLevel, 3)
    assert.strictEqual(envAux.level, 2, '辅基准走弱降 1 档')
    assert.strictEqual(envAux.modifiers.find((m) => m.key === 'auxWeak').hit, true)

    // 只降不升：已在 L0 再命中修正仍为 L0
    const bearCrash = bearBars.concat([Object.assign({}, bearBars[bearBars.length - 1], { date: day(100), close: bearBars[bearBars.length - 1].close * 0.95 })])
    assert.strictEqual(evaluateMarketEnv({ main: bearCrash, aux: auxWeakBars }, '', defCfg).level, 0, 'L0 再降仍为 L0')

    // ---- 配置归一化：非法值回退 + warning；主基准唯一 ----
    const cfgWarnings = []
    const fixed = normalizeMarketConfig({
      benchmarks: [
        { name: 'A', code: '399001', role: 'main' },
        { name: 'B', code: '000300', role: 'main' }
      ],
      rules: { maShort: 20, maLong: 5, crash: { dayDropPct: -999 } },
      levels: { 3: { positionCap: 9 } },
      globalFilter: { enabled: true, levels: [3, 3, 9] }
    }, cfgWarnings)
    assert.strictEqual(fixed.rules.maLong, 60, 'maLong 不大于 maShort → 回退默认 20/60')
    assert.strictEqual(fixed.rules.crash.dayDropPct, -2.5, '越界阈值 → 回退默认')
    assert.strictEqual(fixed.levels[3].positionCap, 1, '仓位上限越界 → 回退默认')
    assert.deepStrictEqual(fixed.globalFilter.levels, [3], '档位去重 + 过滤非法值')
    assert.strictEqual(fixed.benchmarks.filter((b) => b.role === 'main').length, 1, '主基准唯一')
    assert.ok(cfgWarnings.length >= 4, '非法值应返回 warning')
    assert.strictEqual(configHash(Object.assign({}, defCfg, { updatedAt: 'a' })), configHash(Object.assign({}, defCfg, { updatedAt: 'b' })), 'configHash 忽略 updatedAt')
    assert.notStrictEqual(configHash(Object.assign({}, defCfg, { rules: Object.assign({}, defCfg.rules, { maShort: 21 }) })), configHash(defCfg), '改规则后指纹变化')

    // ---- 日期映射：严格早于入场日 ----
    const envMap = new Map([
      ['2026-12-29', { level: 1, asOf: '2026-12-29' }],
      ['2026-12-30', { level: 3, asOf: '2026-12-30' }],
      ['2026-12-31', { level: 0, asOf: '2026-12-31' }]
    ])
    assert.strictEqual(marketEnvForEntry(envMap, '2026-12-31 10:00').level, 3, '分钟入场 D → 用 D−1')
    assert.strictEqual(marketEnvForEntry(envMap, '2026-12-31 15:00').level, 3, 'same 当根收盘成交 → 用 D−1')
    assert.strictEqual(marketEnvForEntry(envMap, '2027-01-01 09:30').level, 0, '日线 D 收盘信号、D+1 开盘入场 → 用 D')
    assert.strictEqual(marketEnvForEntry(envMap, '2026-12-29'), null, '入场日之前没有环境 → null')
    assert.strictEqual(marketAllowsEntry(null, { active: true, levels: [3, 2] }), false, '启用过滤但环境缺失 → 不放行')
    assert.strictEqual(marketAllowsEntry(null, { active: false, levels: [3, 2] }), true, '未启用过滤 → 放行')
    assert.strictEqual(marketAllowsEntry({ level: 1 }, { active: true, levels: [3, 2] }), false)
    assert.strictEqual(marketAllowsEntry({ level: 2 }, { active: true, levels: [3, 2] }), true)

    // ---- resolveFilter 全组合 ----
    assert.deepStrictEqual(resolveFilter({ mode: 'off' }, { enabled: true, levels: [3] }), { active: false, levels: [3, 2, 1, 0], mode: 'off', source: 'off' })
    assert.strictEqual(resolveFilter({ mode: 'only', levels: [2] }, { enabled: false, levels: [3] }).active, true)
    assert.deepStrictEqual(resolveFilter({ mode: 'only', levels: [2] }, { enabled: false, levels: [3] }).levels, [2])
    assert.deepStrictEqual(resolveFilter({ mode: 'only', levels: [2] }, { enabled: true, levels: [3] }).source, 'card')
    assert.deepStrictEqual(resolveFilter({ mode: 'inherit' }, { enabled: true, levels: [3] }), { active: true, levels: [3], mode: 'inherit', source: 'global' })
    assert.strictEqual(resolveFilter({ mode: 'inherit' }, { enabled: false, levels: [3] }).active, false)
    assert.deepStrictEqual(resolveFilter({ mode: 'inherit' }, { enabled: false, levels: [3] }).levels, [3, 2, 1, 0])

    const hist = buildEnvHistory({ main: upSlow, aux: [] }, defCfg)
    assert.ok(hist.length > 10, '历史逐日应有数据')
    assert.strictEqual(hist[hist.length - 1].asOf, upSlow[upSlow.length - 1].date)
    assert.ok(hist.every((h) => h.asOf <= upSlow[upSlow.length - 1].date), '历史只用当天及以前的数据')
    console.log('OK 大盘环境纯函数：L3/L2/L1/L0 / 急跌·过热·辅基准走弱 / 数据不足 / 归一化 / 过滤 / 日期映射')

    // ---- 接口：默认状态 ----
    assert.ok(routes.some((r) => r.path === '/market'), '/market 路由应已注册')
    const m0 = await get('/market/state')
    assert.strictEqual(m0.status, 200)
    assert.ok(m0.body.ok && m0.body.market)
    assert.strictEqual(m0.body.market.config.globalFilter.enabled, false, '全局过滤默认关闭')
    assert.strictEqual(m0.body.market.benchmarks.filter((b) => b.enabled).length, 3, '默认启用 3 个基准')
    assert.strictEqual(m0.body.market.benchmarks.find((b) => b.role === 'main').code, '399001')
    assert.strictEqual(m0.body.market.benchmarks.find((b) => b.code === '399001').secid, '0.399001')
    assert.strictEqual(m0.body.market.benchmarks.find((b) => b.code === '000300').secid, '1.000300', '000300 不能猜成 0.000300')
    assert.strictEqual(m0.body.market.benchmarks.find((b) => b.code === '000852').secid, '1.000852')
    assert.strictEqual(m0.body.market.current, null, '无数据时 current 为空（不硬算）')
    assert.ok(Array.isArray(m0.body.market.cards))
    assert.ok(Array.isArray(m0.body.market.datasets))

    // ---- 接口：更新日线（mock 东财返回）+ 幂等 ----
    const dayMarket = (i) => day(i)
    const marketKlines = []
    for (let i = 0; i < 100; i++) {
      const c = 12 + i * 0.03
      marketKlines.push([dayMarket(i), (c - 0.01).toFixed(2), c.toFixed(2), (c + 0.05).toFixed(2), (c - 0.05).toFixed(2), String(1000 + i), '100000', '1', '0.3', '0.02', '0.1'].join(','))
    }
    let marketKlineCalls = 0
    let marketKlineUrl = ''
    __test.setAiFetch(async (url) => {
      if (String(url).includes('/kline/get')) {
        marketKlineCalls += 1
        marketKlineUrl = String(url)
        return { data: { name: '深证成指', klines: marketKlines } }
      }
      throw new Error('测试没有 stub 这个地址：' + url)
    })
    const upd1 = await post('/market/action', { type: 'updateMarketBars', payload: { benchmarkId: 'sz399001' } })
    assert.strictEqual(upd1.status, 200, 'updateMarketBars 应成功：' + JSON.stringify(upd1.body.error || ''))
    assert.ok(upd1.body.update && upd1.body.update.added === 100, '首次更新写入 100 行')
    assert.strictEqual(upd1.body.update.rows, 100)
    assert.strictEqual(upd1.body.update.source, '东方财富')
    assert.strictEqual(upd1.body.update.latestDate, day(99))
    assert.ok(marketKlineCalls >= 1)
    assert.ok(marketKlineUrl.includes('secid=0.399001'), '请求用显式 secid=0.399001')
    const m1 = await get('/market/state')
    assert.ok(m1.body.market.current, '有数据后应算出当前环境')
    assert.strictEqual(m1.body.market.current.level, 3, '慢涨日线 → L3')
    assert.strictEqual(m1.body.market.current.asOf, day(99))
    assert.ok(m1.body.market.history.length > 10, '返回历史逐日环境')
    const mainAfter = m1.body.market.benchmarks.find((b) => b.role === 'main')
    assert.strictEqual(mainAfter.status.rows, 100)
    assert.strictEqual(mainAfter.status.latestDate, day(99))
    assert.ok(mainAfter.status.datasetName.includes('深证成指'))
    const upd2 = await post('/market/action', { type: 'updateMarketBars', payload: { benchmarkId: 'sz399001' } })
    assert.strictEqual(upd2.body.update.added, 0, '重复更新不重复新增')
    assert.strictEqual(upd2.body.update.updated, 100, '同日期覆盖')
    assert.strictEqual(upd2.body.update.rows, 100, '同一日期只保留一行')
    const updDsId = upd1.body.update.datasetId
    const dsRead = await post('/theory/action', { type: 'getDataset', payload: { id: updDsId } })
    assert.strictEqual(dsRead.body.theory.dataset.rows.length, 100, '日线写入数据集')
    assert.ok(dsRead.body.theory.dataset.fields.some((f) => f.label === '收盘' && f.type === 'number'), '数据集含数值收盘列')
    const updBad = await post('/market/action', { type: 'updateMarketBars', payload: { benchmarkId: 'nope' } })
    assert.strictEqual(updBad.status, 400, '未知基准应拒绝')
    console.log('OK 大盘接口：默认配置 / 更新日线（显式 secid、幂等）/ 当前与历史环境')

    // ---- 接口：指定已导入的数据集作为数据源 ----
    const customDs = {
      id: 'ds-mkt-custom',
      name: '自定义大盘日线',
      note: '测试导入',
      fields: [
        { key: 'c1', label: '日期', type: 'text' },
        { key: 'c2', label: '开盘', type: 'number' },
        { key: 'c3', label: '最高', type: 'number' },
        { key: 'c4', label: '最低', type: 'number' },
        { key: 'c5', label: '收盘', type: 'number' },
        { key: 'c6', label: '成交量', type: 'number' }
      ],
      rows: marketKlines.map((line, i) => {
        const p = String(line).split(',')
        return { id: 'mkt-c-' + i, date: p[0], values: { c1: p[0], c2: Number(p[1]), c3: Number(p[3]), c4: Number(p[4]), c5: Number(p[2]), c6: Number(p[5]) }, tags: [] }
      })
    }
    const savedCustom = await post('/theory/action', { type: 'saveDataset', payload: { dataset: customDs } })
    assert.strictEqual(savedCustom.status, 200)
    const setDs = await post('/market/action', { type: 'setBenchmarkDataset', payload: { benchmarkId: 'sz399001', datasetId: 'ds-mkt-custom' } })
    assert.strictEqual(setDs.status, 200)
    assert.strictEqual(setDs.body.market.benchmarks.find((b) => b.id === 'sz399001').datasetId, 'ds-mkt-custom')
    assert.strictEqual(setDs.body.market.current.level, 3, '指定自定义数据集后仍能算出环境')
    assert.strictEqual(setDs.body.market.current.asOf, day(99))
    const setBadDs = await post('/market/action', { type: 'setBenchmarkDataset', payload: { benchmarkId: 'sz399001', datasetId: '不存在' } })
    assert.strictEqual(setBadDs.status, 400, '不存在的数据集应拒绝')
    console.log('OK 大盘接口：指定已导入 CSV 数据集作为基准数据源')

    // ---- 接口：保存配置 / 持久化 / warning / 过滤生效（仅状态，不改回测） ----
    const cfgBase = JSON.parse(JSON.stringify(m1.body.market.config))
    cfgBase.rules.maShort = 10
    cfgBase.rules.maLong = 30
    cfgBase.rules.slopeLookback = 4
    cfgBase.globalFilter = { enabled: true, levels: [3, 2] }
    cfgBase.benchmarks = cfgBase.benchmarks.concat([{ id: 'custom-index', name: '汽车零部件', code: 'BK0481', market: 'SZ', secid: '90.BK0481', tencent: 'szBK0481', role: 'ref', enabled: true, datasetId: 'ds-market-BK0481' }])
    const saveCfg = await post('/market/action', { type: 'saveMarketConfig', payload: { config: cfgBase } })
    assert.strictEqual(saveCfg.status, 200, 'saveMarketConfig 应成功：' + JSON.stringify(saveCfg.body.error || ''))
    assert.strictEqual(saveCfg.body.market.config.rules.maShort, 10)
    assert.strictEqual(saveCfg.body.market.config.globalFilter.enabled, true)
    assert.ok(saveCfg.body.market.benchmarks.some((b) => b.id === 'custom-index' && b.secid === '90.BK0481'), '自定义基准已保存')
    assert.ok(existsSync(join(dir, 'market.json')), 'market.json 应落盘')
    assert.ok(saveCfg.body.market.current.configHash !== envUp.configHash, '改配置后指纹变化')
    const m2 = await get('/market/state')
    assert.strictEqual(m2.body.market.config.rules.maShort, 10, '刷新后配置仍在')
    const inheritCard = m2.body.market.cards[0]
    if (inheritCard) assert.strictEqual(inheritCard.effective.source, 'global', '全局启用后继承卡 source=global')
    const saveCfg2 = await post('/market/action', {
      type: 'saveMarketConfig',
      payload: { config: Object.assign({}, m2.body.market.config, { globalFilter: { enabled: true, levels: [1] } }) }
    })
    assert.deepStrictEqual(saveCfg2.body.market.config.globalFilter.levels, [1])
    assert.ok(saveCfg2.body.market.cards.every((c) => c.allowedToday === false), '当前 L3 但只放行 L1 → 继承卡今日暂停')
    const saveBadCfg = await post('/market/action', {
      type: 'saveMarketConfig',
      payload: { config: { rules: { maShort: 50, maLong: 10, slopeLookback: 999 }, benchmarks: [{ name: '甲', code: '399001', role: 'main' }, { name: '乙', code: '000300', role: 'main' }] } }
    })
    assert.strictEqual(saveBadCfg.status, 200, '非法配置不崩')
    assert.ok(saveBadCfg.body.warnings.length > 0, '非法值应返回 warning')
    assert.strictEqual(saveBadCfg.body.market.config.rules.maLong, 60, '非法值回退默认')
    assert.strictEqual(saveBadCfg.body.market.benchmarks.filter((b) => b.role === 'main').length, 1, '主基准唯一')
    console.log('OK 大盘接口：保存配置 / 持久化 / 非法值回退 warning / 过滤状态')

    // ---- 接口：重置默认 ----
    const reset = await post('/market/action', { type: 'resetMarketConfig', payload: {} })
    assert.strictEqual(reset.status, 200)
    assert.strictEqual(reset.body.market.config.globalFilter.enabled, false, '重置后全局过滤关闭')
    assert.strictEqual(reset.body.market.benchmarks.length, 7, '重置回 7 个预置基准')
    assert.strictEqual(reset.body.market.benchmarks.filter((b) => b.enabled).length, 3)
    const badAct = await post('/market/action', { type: 'nope', payload: {} })
    assert.strictEqual(badAct.status, 400, '未知操作 → 400')
    __test.setAiFetch(null)
    console.log('OK 大盘接口：重置默认配置 / 未知操作拒绝')
  }

console.log('\nALL PASS')
} finally {
  server.close()
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch { /* ignore */ }
  }
  rmSync(dir, { recursive: true, force: true })
}
