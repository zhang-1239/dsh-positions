import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 路由常量
s = s.replace("const ROUTE = '/positions'", "const ROUTE = '/positions'\nconst ROUTE_THEORY = '/theory'")

// 理论库规范化 + 存储（独立文件，独立状态）
const anchor = "/* -------------------------------------------------------------------- HTTP */"
const theory = `/* -------------------------------------------------------------------- 理论库 */

const THEORY_TYPES = ['term', 'idea', 'strategy']
const RULE_OPS = ['>', '>=', '<', '<=', '==', '!=']

function normalizeTheoryItem(raw) {
  if (!isObject(raw)) return null
  const title = str(raw.title).trim()
  if (!title) return null
  const type = THEORY_TYPES.includes(raw.type) ? raw.type : 'term'
  const inputs = Array.isArray(raw.inputs)
    ? raw.inputs.map((i) => ({
        key: str(i?.key).trim().slice(0, 40),
        label: str(i?.label).trim().slice(0, 40),
        kind: ['number', 'text'].includes(i?.kind) ? i.kind : 'number',
        unit: str(i?.unit).slice(0, 20)
      })).filter((i) => i.key && i.label).slice(0, 20)
    : []
  const rules = Array.isArray(raw.rules)
    ? raw.rules.map((r) => ({
        when: Array.isArray(r?.when)
          ? r.when.map((c) => ({
              key: str(c?.key).trim().slice(0, 40),
              op: RULE_OPS.includes(c?.op) ? c.op : '>',
              value: isNaN(Number(c?.value)) ? str(c?.value).slice(0, 40) : Number(c.value)
            })).filter((c) => c.key).slice(0, 6)
          : [],
        output: str(r?.output).slice(0, 40)
      })).filter((r) => r.output).slice(0, 30)
    : []
  return {
    id: str(raw.id).trim() || 'th-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    type,
    title: title.slice(0, 80),
    body: str(raw.body).slice(0, 20000),
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => str(t).trim()).filter(Boolean).slice(0, 12) : [],
    inputs,
    rules,
    otherwise: str(raw.otherwise).slice(0, 40),
    createdAt: str(raw.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

function normalizeTheoryStore(raw) {
  const data = isObject(raw) ? raw : {}
  const items = Array.isArray(data.items) ? data.items.map(normalizeTheoryItem).filter(Boolean) : []
  const values = {}
  if (isObject(data.values)) {
    for (const sid of Object.keys(data.values)) {
      const byStock = data.values[sid]
      if (!isObject(byStock)) continue
      values[sid] = {}
      for (const stock of Object.keys(byStock)) {
        const vals = byStock[stock]
        if (!isObject(vals)) continue
        values[sid][stock] = {}
        for (const key of Object.keys(vals)) {
          const v = vals[key]
          if (typeof v === 'number' || typeof v === 'string') values[sid][stock][key] = v
        }
      }
    }
  }
  return { version: 1, items, values }
}

` + anchor

if (!s.includes(anchor)) throw new Error('HTTP anchor missing')
s = s.replace(anchor, theory)

// apply 内：注册理论库路由
const applyAnchor = "  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE, handler }))"
if (!s.includes(applyAnchor)) throw new Error('register anchor missing')

const theoryRoutes = `  const theoryFile = join(dataDir, 'theory.json')
  function loadTheory() {
    try {
      return normalizeTheoryStore(JSON.parse(readFileSync(theoryFile, 'utf8')))
    } catch {
      return normalizeTheoryStore({})
    }
  }
  function persistTheory(data) {
    const tmp = theoryFile + '.tmp'
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    renameSync(tmp, theoryFile)
  }
  let theory = loadTheory()

  const theoryActions = {
    saveTheory(state, payload) {
      const item = normalizeTheoryItem(payload?.item)
      if (!item) throw bad('标题不能为空')
      const index = state.items.findIndex((t) => t.id === item.id)
      if (index >= 0) state.items[index] = item
      else state.items.push(item)
      return state
    },
    deleteTheory(state, payload) {
      const id = str(payload?.id).trim()
      state.items = state.items.filter((t) => t.id !== id)
      delete state.values[id]
      return state
    },
    setValue(state, payload) {
      const strategyId = str(payload?.strategyId).trim()
      const stock = str(payload?.stock).trim()
      const key = str(payload?.key).trim()
      if (!strategyId || !stock || !key) throw bad('参数不完整')
      if (!state.values[strategyId]) state.values[strategyId] = {}
      if (!state.values[strategyId][stock]) state.values[strategyId][stock] = {}
      const raw = payload?.value
      if (raw === '' || raw === null || raw === undefined) delete state.values[strategyId][stock][key]
      else state.values[strategyId][stock][key] = typeof raw === 'number' ? raw : String(raw).slice(0, 200)
      return state
    }
  }

  async function theoryHandler(req, res) {
    if (!sameOrigin(req)) { send(res, 403, { ok: false, error: '跨站请求被拒绝' }); return }
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const suffix = url.pathname.slice(ROUTE_THEORY.length) || '/'
    try {
      if (req.method === 'GET' && (suffix === '/state' || suffix === '/')) {
        send(res, 200, { ok: true, dataDir, theory })
        return
      }
      if (req.method === 'POST' && suffix === '/action') {
        const body = await readJson(req)
        const action = theoryActions[str(body?.type)]
        if (!action) { send(res, 400, { ok: false, error: '未知操作' }); return }
        theory = action(theory, isObject(body.payload) ? body.payload : {})
        persistTheory(theory)
        send(res, 200, { ok: true, theory })
        return
      }
      send(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500
      send(res, status, { ok: false, error: error?.message ?? 'internal error' })
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE_THEORY, handler: theoryHandler }))

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE, handler }))`

s = s.replace(applyAnchor, theoryRoutes)

writeFileSync(p, s, 'utf8')
console.log('theory store + routes patched')
