import { readFileSync, writeFileSync } from 'node:fs'

// ---------------- 客户端 ----------------
const cp = 'D:\\PositionsWorkbench\\plugin\\client.js'
let c = readFileSync(cp, 'utf8')

const oldNorm = `    function normSide(value) {
      const v = String(value || '').trim().toLowerCase()
      if (v === '买入' || v === '买' || v === 'b' || v === 'buy') return '买入'
      if (v === '卖出' || v === '卖' || v === 's' || v === 'sell') return '卖出'
      if (v === '分红' || v === '红利' || v === '股息' || v === '派息' || v === 'dividend') return '分红'
      if (v === '红利税' || v === '分红税' || v === '扣税' || v === '税' || v === 'tax') return '红利税'
      return ''
    }`
if (!c.includes(oldNorm)) throw new Error('normSide not found')

const newNorm = `    function normSide(value) {
      const raw = String(value || '').trim()
      const v = raw.toLowerCase()
      if (v === '买入' || v === '买' || v === 'b' || v === 'buy') return '买入'
      if (v === '卖出' || v === '卖' || v === 's' || v === 'sell') return '卖出'
      // 股息红利差异扣税 / 红利税 / 红利补税 / 扣税 → 红利税（增加成本）
      if (/扣税|红利税|分红税|补税|差异税|所得税/.test(raw) || v === '税' || v === 'tax') return '红利税'
      if (raw === '分红' || raw === '红利' || raw === '股息' || raw === '派息' || v === 'dividend' || /^股息红利/.test(raw)) return '分红'
      return ''
    }`
c = c.replace(oldNorm, newNorm)
writeFileSync(cp, c, 'utf8')
console.log('client normSide patched')

// ---------------- 服务端 ----------------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

const oldSide = `  const side = sideRaw === '卖出' || sideRaw === '卖'
    ? '卖出'
    : sideRaw === '买入' || sideRaw === '买'
      ? '买入'
      : ['分红', '红利', '股息', '派息'].includes(sideRaw)
        ? '分红'
        : ['红利税', '分红税', '扣税', '税'].includes(sideRaw)
          ? '红利税'
          : null`
if (!s.includes(oldSide)) throw new Error('server side mapping not found')

const newSide = `  const side = (() => {
    if (sideRaw === '卖出' || sideRaw === '卖') return '卖出'
    if (sideRaw === '买入' || sideRaw === '买') return '买入'
    // 股息红利差异扣税 / 红利税 / 红利补税：都按红利税处理（增加成本）
    if (/扣税|红利税|分红税|补税|差异税|所得税/.test(sideRaw) || sideRaw === '税') return '红利税'
    if (['分红', '红利', '股息', '派息'].includes(sideRaw) || /^股息红利/.test(sideRaw)) return '分红'
    return null
  })()`
s = s.replace(oldSide, newSide)

// 识别提示词补充：这些词都归红利税，金额取「金额」列
s = s.replace(
  "每项字段：date（YYYY-MM-DD）、time（HH:MM:SS，成交时间，没有就空字符串）、side（买入/卖出/分红/红利税）、price（数字）、qty（数字）、amount（数字：分红/红利税时取图片里的「金额」列，买入卖出可省略）、name（股票名称，没有就空字符串）。",
  "每项字段：date（YYYY-MM-DD）、time（HH:MM:SS，成交时间，没有就空字符串）、side（买入/卖出/分红/红利税；图片里的「股息红利差异扣税」「红利税」「红利补税」一律填「红利税」）、price（数字）、qty（数字）、amount（数字：分红/红利税时只取图片里的「金额」列，买入卖出可省略）、name（股票名称，没有就空字符串）。"
)
s = s.replace(
  "每项格式：{\"date\":\"YYYY-MM-DD\",\"time\":\"HH:MM:SS\",\"side\":\"买入/卖出/分红/红利税\",\"price\":数字,\"qty\":数字,\"amount\":数字,\"name\":\"股票名\"}",
  "每项格式：{\"date\":\"YYYY-MM-DD\",\"time\":\"HH:MM:SS\",\"side\":\"买入/卖出/分红/红利税\",\"price\":数字,\"qty\":数字,\"amount\":数字,\"name\":\"股票名\"}；「股息红利差异扣税」「红利税」「红利补税」的 side 填「红利税」，amount 取「金额」列"
)

writeFileSync(sp, s, 'utf8')
console.log('server side mapping + prompts patched')
