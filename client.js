/**
 * 持仓成本台 · 浏览器端
 *
 * v0.3：表头可管理（自定义列/排序/删除）、归档持仓查看、费率规则、分红。
 */
window.__ModuleLoader__.load({
  id: '@zhangxij/dsh-positions',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState } = React

    const API = '/positions'
    const PANEL_ID = 'positions'
    const STATE_EVENT = 'dsh-positions-state'
    const broadcastState = (state) => {
      if (!state || typeof window === 'undefined') return
      try {
        if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent(STATE_EVENT, { detail: state }))
        }
      } catch { /* ignore */ }
    }

    // 联网设置（页面级）：理论页/大盘页默认开、持仓页默认关；存在本地 localStorage
    const NET_KEY = 'dsh-positions-net'
    const readNet = () => {
      try {
        const raw = JSON.parse(localStorage.getItem(NET_KEY) || 'null')
        return {
          theory: !(raw && raw.theory === false),
          positions: Boolean(raw && raw.positions === true),
          market: !(raw && raw.market === false)
        }
      } catch {
        return { theory: true, positions: false, market: true }
      }
    }
    const writeNet = (next) => {
      try { localStorage.setItem(NET_KEY, JSON.stringify(next)) } catch { /* ignore */ }
    }
    // 顶部页签展示（本机设置）：持仓/策略/大盘/AI 默认展示，分红账本默认不展示
    const TABS_KEY = 'dsh-positions-tabs'
    const TABS_EVENT = 'dsh-positions-tabs'
    const SETTINGS_CLOSE_EVENT = 'dsh-positions-settings-close'
    const TAB_ITEMS = [
      { key: 'positions', label: '持仓成本台', fallback: true },
      { key: 'dividend', label: '分红账本', fallback: false },
      { key: 'theory', label: '策略卡', fallback: true },
      { key: 'market', label: '大盘', fallback: true },
      { key: 'ai', label: 'AI分析', fallback: true }
    ]
    const normalizeTabs = (raw) => {
      const obj = raw && typeof raw === 'object' ? raw : {}
      const next = {}
      for (const item of TAB_ITEMS) {
        next[item.key] = typeof obj[item.key] === 'boolean' ? obj[item.key] : item.fallback
      }
      if (!TAB_ITEMS.some((item) => next[item.key])) next.positions = true
      return next
    }
    const readTabs = () => {
      try { return normalizeTabs(JSON.parse(localStorage.getItem(TABS_KEY) || 'null')) } catch { return normalizeTabs(null) }
    }
    const writeTabs = (next) => {
      try { localStorage.setItem(TABS_KEY, JSON.stringify(next)) } catch { /* ignore */ }
    }
    function useTabs() {
      const [visible, setVisible] = useState(readTabs)
      useEffect(() => {
        const onTabs = (event) => setVisible(normalizeTabs(event && event.detail))
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener(TABS_EVENT, onTabs)
        return () => {
          if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener(TABS_EVENT, onTabs)
        }
      }, [])
      const update = (next) => {
        const normalized = normalizeTabs(next)
        writeTabs(normalized)
        setVisible(normalized)
        try {
          if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            window.dispatchEvent(new CustomEvent(TABS_EVENT, { detail: normalized }))
          }
        } catch { /* ignore */ }
      }
      return [visible, update]
    }
    const DEFAULT_RULE = {
      commissionRate: 0.00025,
      minCommission: 5,
      stampDutyRate: 0.0005,
      transferFeeRate: 0.00001,
      otherFixed: 0
    }
    const FEE_STOCK_TYPES = ['A股', 'ETF', '港股']
    const FEE_MODEL_DEFAULTS = {
      'A股': { commissionPct: 0.025, stampBuyPct: 0, stampSellPct: 0.05, transferPct: 0.001, otherPct: 0 },
      'ETF': { commissionPct: 0.00601, stampBuyPct: 0, stampSellPct: 0, transferPct: 0, otherPct: 0 },
      '港股': { commissionPct: 0.03, stampBuyPct: 0.1, stampSellPct: 0.1, transferPct: 0, otherPct: 0.0105 }
    }
    const defaultFeeModel = (stockType) => {
      const type = FEE_STOCK_TYPES.includes(stockType) ? stockType : 'A股'
      return Object.assign({ stockType: type, brokerName: '' }, FEE_MODEL_DEFAULTS[type])
    }
    const normalizeFeeModelUi = (raw) => {
      if (!raw || typeof raw !== 'object') return null
      const type = FEE_STOCK_TYPES.includes(String(raw.stockType || '')) ? String(raw.stockType) : 'A股'
      const base = FEE_MODEL_DEFAULTS[type]
      const pct = (value, fallback) => {
        if (value === undefined || value === null || value === '') return fallback
        const n = Number(value)
        return Number.isFinite(n) ? Math.max(0, Math.min(20, n)) : fallback
      }
      return {
        stockType: type,
        brokerName: String(raw.brokerName || '').trim().slice(0, 40),
        commissionPct: pct(raw.commissionPct, base.commissionPct),
        stampBuyPct: pct(raw.stampBuyPct, base.stampBuyPct),
        stampSellPct: pct(raw.stampSellPct, base.stampSellPct),
        transferPct: pct(raw.transferPct, base.transferPct),
        otherPct: pct(raw.otherPct, base.otherPct)
      }
    }
    const costLabelOfRun = (run) => {
      const m = run && run.feeModel
      if (m) {
        const rate = (v) => String(Number(v) || 0)
        return '已扣成本：' + m.stockType + (m.brokerName ? '·' + m.brokerName : '') +
          ' 佣金' + rate(m.commissionPct) + '% 印花税买' + rate(m.stampBuyPct) + '%/卖' + rate(m.stampSellPct) +
          '% 过户' + rate(m.transferPct) + '% 其他' + rate(m.otherPct) + '% + 滑点' + rate(run.slip) + '元/股'
      }
      if (run && (run.feeSide || run.slip)) {
        return '已扣成本：单边手续费 ' + ((run.feeSide || 0) * 100).toFixed(4) + '% + 滑点 ' + (run.slip || 0) + ' 元/股'
      }
      return ''
    }

    /* ------------------------------------------------------------ 计算 */

    function feeOf(rule, side, turnover) {
      const r = rule || DEFAULT_RULE

      const commission = Math.max(turnover * r.commissionRate, r.minCommission)
      const stamp = side === '卖出' ? turnover * r.stampDutyRate : 0
      const transfer = turnover * r.transferFeeRate
      return commission + stamp + transfer + (r.otherFixed || 0)
    }

    function dividendTaxRate(records, date) {
      const buys = (records || [])
        .filter((r) => r.side === '买入' && String(r.date) <= String(date))
        .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      if (!buys.length) return 0.2
      const days = Math.floor((new Date(date).getTime() - new Date(buys[0].date).getTime()) / 86400000)
      if (days <= 30) return 0.2
      if (days <= 365) return 0.1
      return 0
    }

    function resolveCategory(rule, stock) {
      const categories = rule && Array.isArray(rule.categories) ? rule.categories : []
      if (!categories.length) return DEFAULT_RULE
      if (stock && stock.variant) {
        const hit = categories.find((c) => c.id === stock.variant)
        if (hit) return hit
      }
      return categories[0]
    }

    function calcRecords(records, category) {
      let cumQty = 0
      let cumInvest = 0
      const source = records || []
      return source
        .slice()
        .map((r) => {
          const turnover = Number(r.price) * Number(r.qty)
          if (r.side === '分红' || r.side === '红利税') {
            const amount = Number(r.amount != null ? r.amount : turnover) || 0
            if (r.side === '分红') cumInvest -= amount
            else cumInvest += amount
            return {
              date: r.date, side: r.side, price: 0, qty: 0,
              fee: amount, net: r.side === '分红' ? -amount : amount,
              cumQty, cumInvest,
              cost: cumQty > 0 ? cumInvest / cumQty : null,
              time: r.time || '', amount, excluded: r.excluded === true, color: r.color || '', groupId: r.groupId || '', groupLabel: r.groupLabel || '', feeFromImport: true
            }
          }
          const fee = r.feeOverride !== undefined && r.feeOverride !== null ? Number(r.feeOverride) : feeOf(category, r.side, turnover)
          const net = r.side === '买入' ? turnover + fee : turnover - fee
          if (r.side === '买入') { cumQty += Number(r.qty); cumInvest += net }
          else { cumQty -= Number(r.qty); cumInvest -= net }
          return {
            date: r.date, time: r.time || '', side: r.side, price: Number(r.price), qty: Number(r.qty),
            fee, net, cumQty, cumInvest,
            cost: cumQty > 0 ? cumInvest / cumQty : null,
            excluded: r.excluded === true,
            color: r.color || '',
            groupId: r.groupId || '',
            groupLabel: r.groupLabel || '',
            feeFromImport: r.feeOverride !== undefined
          }
        })
    }

    function previewCalc(base, row, category) {
      const price = Number(row.price)
      const qty = Number(row.qty)
      if (!(price > 0) || !(qty > 0)) return { fee: '—', net: '—', cumQty: '—', cumInvest: '—', cost: '—', error: '' }
      const turnover = price * qty
      const fee = feeOf(category, row.side, turnover)
      const net = row.side === '卖出' ? turnover - fee : turnover + fee
      if (row.side === '卖出' && qty > base.cumQty) return { fee: '—', net: '—', cumQty: '—', cumInvest: '—', cost: '超量', error: '超量' }
      const q = row.side === '买入' ? base.cumQty + qty : base.cumQty - qty
      const invest = row.side === '买入' ? base.cumInvest + net : base.cumInvest - net
      return {
        fee: fee.toFixed(2), net: net.toFixed(2), cumQty: q, cumInvest: invest.toFixed(2),
        cost: q > 0 ? (invest / q).toFixed(3) : '—', error: ''
      }
    }

    /* ------------------------------------------------------------ 分红账本计算 */

    const dividendStamp = (r) => String(r.date || '') + ' ' + String(r.time || '')

    const dividendTradesOf = (stock) => (stock.records || [])
      .filter((r) => r.side === '买入' || r.side === '卖出')
      .slice()
      .sort((a, b) => dividendStamp(a).localeCompare(dividendStamp(b)))

    // 一轮的结果：期初结转 + 本轮买入 - 本轮卖出。
    // 剩余股数里已经由卖出回款覆盖掉本金的部分，就是「浮盈数量」。
    function computeWaves(stock, rule) {
      const category = resolveCategory(rule, stock)
      const rawWaves = stock.dividend && Array.isArray(stock.dividend.waves) ? stock.dividend.waves : []
      // 轮次按创建顺序结转，避免补一个更早的轮次把已结束轮次的期初/浮盈重算。
      const waves = rawWaves.slice()
      const trades = dividendTradesOf(stock)
      let openingQty = 0
      let openingBalance = 0
      return waves.map((wave) => {
        const records = trades.filter((r) => r.waveId === wave.id)
        let buyQty = 0
        let buyCost = 0
        let sellQty = 0
        let sellProceeds = 0
        const rows = records.map((r) => {
          const qty = Number(r.qty) || 0
          const price = Number(r.price) || 0
          const turnover = price * qty
          const fee = r.feeOverride !== undefined && r.feeOverride !== null
            ? Number(r.feeOverride)
            : feeOf(category, r.side, turnover)
          const net = r.side === '买入' ? turnover + fee : turnover - fee
          if (r.side === '买入') { buyQty += qty; buyCost += net }
          else { sellQty += qty; sellProceeds += net }
          return Object.assign({}, r, { fee, turnover, net, _index: (stock.records || []).indexOf(r) })
        })
        const openingCost = Math.max(0, -openingBalance)
        const openingProfit = Math.max(0, openingBalance)
        const totalBuyQty = openingQty + buyQty
        const totalBuyCost = openingCost + buyCost
        const remainingQty = totalBuyQty - sellQty
        const oversold = remainingQty < -1e-9
        const offsetOpening = wave.offsetOpening !== false
        const currentNet = sellProceeds - buyCost
        const endingBalance = openingBalance + currentNet
        // 期初结转的现金盈亏（正数盈利、负数未回本）都继续参与后面的轮次。
        const cashProfit = offsetOpening ? Math.max(0, endingBalance) : Math.max(0, currentNet)
        const unrecovered = offsetOpening
          ? Math.max(0, -endingBalance)
          : openingCost + Math.max(0, -currentNet)
        const avgCost = totalBuyQty > 0 ? totalBuyCost / totalBuyQty : 0
        const floatQty = remainingQty > 0 ? remainingQty : 0
        const closed = wave.status === 'closed'
        const lastDate = records.length ? records[records.length - 1].date : ''
        const endDate = closed ? (wave.endDate || lastDate || wave.startDate || '') : ''
        const year = /^\d{4}/.test(String(endDate || '')) ? Number(String(endDate).slice(0, 4)) : null
        const result = Object.assign({}, wave, {
          records: rows, openingQty, openingCost, openingBalance, openingProfit, buyQty, buyCost, sellQty, sellProceeds,
          totalBuyQty, totalBuyCost, remainingQty, unrecovered, avgCost, floatQty, cashProfit,
          netInvest: totalBuyCost - sellProceeds, oversold, closed, endDate, year
        })
        const carryQty = Math.max(0, remainingQty)
        openingQty = carryQty
        // 还有剩股才结转；整轮清掉后，盈亏都留在本轮，不带到下一轮。
        openingBalance = carryQty > 1e-9 ? endingBalance : 0
        return result
      })
    }

    function waveYearMap(stock, rule) {
      const out = {}
      for (const wave of computeWaves(stock, rule)) {
        if (!wave.closed || !wave.year) continue
        out[wave.year] = (out[wave.year] || 0) + wave.floatQty
      }
      return out
    }

    function yearEndQty(stock, year) {
      const end = String(year) + '-12-31'
      let qty = 0
      for (const r of stock.records || []) {
        if (r.side !== '买入' && r.side !== '卖出') continue
        if (!r.date || r.date > end) continue
        qty += (r.side === '买入' ? 1 : -1) * (Number(r.qty) || 0)
      }
      return Math.max(0, qty)
    }

    function heldQtyOn(stock, date) {
      const end = String(date || '')
      if (!end) return 0
      let qty = 0
      for (const r of stock.records || []) {
        if (r.side !== '买入' && r.side !== '卖出') continue
        if (!r.date || r.date > end) continue
        qty += (r.side === '买入' ? 1 : -1) * (Number(r.qty) || 0)
      }
      return qty
    }

    // 卖出时按持股期估红利税（先进先出）：≤30 天 20%，≤365 天 10%，超过 1 年 0。
    function dividendTaxByYear(stock, perShare) {
      const out = {}
      const per = Number(perShare) || 0
      if (!(per > 0)) return out
      const lots = []
      for (const r of dividendTradesOf(stock)) {
        const qty = Number(r.qty) || 0
        if (!(qty > 0)) continue
        if (r.side === '买入') {
          lots.push({ date: String(r.date || ''), qty })
          continue
        }
        let left = qty
        const year = String(r.date || '').slice(0, 4)
        while (left > 0 && lots.length) {
          const lot = lots[0]
          const take = Math.min(lot.qty, left)
          const buyAt = Date.parse(lot.date)
          const sellAt = Date.parse(r.date)
          const days = Number.isFinite(buyAt) && Number.isFinite(sellAt)
            ? Math.max(0, Math.floor((sellAt - buyAt) / 86400000))
            : Infinity
          const rate = days <= 30 ? 0.2 : days <= 365 ? 0.1 : 0
          out[year] = (out[year] || 0) + take * per * rate
          lot.qty -= take
          left -= take
          if (lot.qty <= 1e-9) lots.shift()
        }
      }
      return out
    }

    // 年度汇总表直接按成交记录里的分红、红利税收款金额按年合计。
    function dividendYearTotals(stock) {
      const out = {}
      for (const r of stock.records || []) {
        if (r.side !== '分红' && r.side !== '红利税') continue
        const year = String(r.date || '').slice(0, 4)
        if (!/^\d{4}$/.test(year)) continue
        const amount = Math.abs(Number(r.amount != null
          ? r.amount
          : (Number(r.price) || 0) * (Number(r.qty) || 0))) || 0
        if (!(amount > 0)) continue
        if (!out[year]) out[year] = { dividend: 0, tax: 0 }
        if (r.side === '分红') out[year].dividend += amount
        else out[year].tax += amount
      }
      return out
    }

    const fmtQty = (value) => {
      const n = Number(value) || 0
      if (Math.abs(n - Math.round(n)) < 1e-6) return String(Math.round(n))
      return n.toFixed(2).replace(/\.?0+$/, '')
    }
    const fmtAmount = (value) => Number(value || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const fmtTax = (value) => {
      const n = Number(value || 0)
      return (n > 0 ? '-' : '') + fmtAmount(Math.abs(n))
    }
    const fmtInputAmount = (value) => (Number(value) || 0).toFixed(2)
    const fmtInputTax = (value) => {
      const n = Math.abs(Number(value) || 0)
      return (n > 0 ? '-' : '') + n.toFixed(2)
    }
    const fmtPctValue = (value) => (Number.isFinite(Number(value)) ? Number(value).toFixed(1) + '%' : '—')

    const fmtPrice = (v) => (Number(v) < 10 ? Number(v).toFixed(3) : Number(v).toFixed(2))
    const money = (v) => '¥' + Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const signed = (v) => {
      const n = Number(v || 0)
      return (n >= 0 ? '+' : '-') + Math.abs(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    }
    const today = () => new Date().toISOString().slice(0, 10)
    const localToday = () => {
      const d = new Date()
      const p = (n) => String(n).padStart(2, '0')
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
    }
    const rawIndexOf = (state, name, row) => {
      const stock = state.stocks.find((s) => s.name === name)
      if (!stock) return -1
      return stock.records.findIndex(
        (r) => r.date === row.date && r.side === row.side && Number(r.price) === Number(row.price) && Number(r.qty) === Number(row.qty)
      )
    }

    function isDarkColor(hex) {
      const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''))
      if (!m) return false
      const r = parseInt(m[1], 16)
      const g = parseInt(m[2], 16)
      const b = parseInt(m[3], 16)
      return (0.299 * r + 0.587 * g + 0.114 * b) < 130
    }

    function cellValue(s, key) {
      switch (key) {
        case 'stock': return s.name
        case 'date': return s.last ? s.last.date : '—'
        case 'side': return s.last ? s.last.side : '—'
        case 'price': return s.last ? fmtPrice(s.last.price) : '—'
        case 'qty': return s.last ? s.last.qty : '—'
        case 'fee': return s.last ? s.last.fee.toFixed(2) : '—'
        case 'net': return s.last ? s.last.net.toFixed(2) : '—'
        case 'cumQty': return s.cumQty
        case 'cumInvest': return s.cumInvest.toFixed(2)
        case 'cost': return s.last && s.last.cost !== null ? s.last.cost.toFixed(3) : '—'
        case 'note': return s.note || ''
        default: return (s.fields && s.fields[key]) || '—'
      }
    }

    /* -------------------------------------------------------------- CSS */

    const CSS = `
.pos-root { display:flex; flex-direction:column; height:100%; min-height:0; overflow:auto; scrollbar-gutter:stable;
  background:#f5f7fb; color:#1f2937; font-size:13px; line-height:1.55; }
.pos-root * { box-sizing:border-box; }
.pos-wrap { max-width:1320px; width:100%; margin:0 auto; padding:18px 24px 48px; }
.pos-theory-bt-root { overflow:auto; }
.pos-theory-bt-wrap { display:flex; flex-direction:column; flex:1 1 auto; min-height:100%; overflow:visible; padding-bottom:14px; }
.pos-bt-page { display:flex; flex-direction:column; flex:1 1 auto; min-height:0; }
.pos-bt-cards { flex:1 1 auto; min-height:160px; overflow:auto; padding-right:2px; }
.pos-bt-main { flex:0 0 auto; overflow:visible; margin-top:10px; padding-right:2px; }
.pos-title { margin:0; font-size:20px; font-weight:600; color:#1f2937; }
.pos-sub { margin:4px 0 0; font-size:12px; color:#667085; }
.pos-head { display:flex; align-items:flex-start; gap:16px; margin-bottom:12px; }
.pos-head-actions { margin-left:auto; display:flex; gap:8px; }
.pos-btn { height:32px; padding:0 12px; border-radius:8px; font-size:12px; cursor:pointer;
  border:1px solid #dde3ee; background:#fff; color:#1f2937; }
.pos-btn:hover { border-color:#2457d6; color:#2457d6; }
.pos-btn.primary { background:#2457d6; border-color:#2457d6; color:#fff; }
.pos-btn.primary:hover { background:#1d4ac0; color:#fff; }
.pos-btn:disabled { opacity:.5; cursor:default; }
.pos-card { background:#fff; border:1px solid #dde3ee; border-radius:12px; }
.pos-form { display:flex; gap:8px; align-items:center; flex-wrap:nowrap; overflow-x:auto; padding:10px 12px; margin-bottom:12px; }
  .pos-input, .pos-select { height:30px; border-radius:8px; border:1px solid #dde3ee; background:#fff; color:#1f2937; padding:0 8px; font-size:12px; }
  .pos-scenario-box { border:2px solid #4f6ea9; border-radius:8px; padding:8px; margin-bottom:8px; background:#fff; }
  .pos-scenario-step { border:1.5px solid #6a86ba; border-radius:8px; padding:8px; margin-bottom:6px; background:#fff; }
  .pos-cond-row { display:flex; gap:6px; align-items:center; margin-bottom:6px; flex-wrap:wrap; }
  .pos-cond-side { display:flex; align-items:center; gap:6px; flex-wrap:wrap; padding:4px 6px; border:1px solid #b9c8e0; border-radius:8px; background:#f8fafc; }
  .pos-cond-row.off .pos-cond-side, .pos-cond-row.off > select { opacity:.5; }
  .pos-cond-side-label { font-size:11px; color:#475467; font-weight:600; white-space:nowrap; }
.pos-input.num { width:84px; text-align:right; }
.pos-tabs { display:flex; gap:8px; align-items:center; }
.pos-tab { border:none; background:none; font-size:20px; font-weight:600; color:#98a2b3; cursor:pointer; padding:0 2px 4px; }
.pos-tab:hover { color:#2457d6; }
.pos-tab.active { color:#1f2937; border-bottom:2px solid #2457d6; }
.pos-theory-layout { display:flex; gap:12px; align-items:flex-start; }
.pos-theory-list { width:260px; flex:none; background:#fff; border:1px solid #dde3ee; border-radius:12px; padding:10px; max-height:72vh; overflow:auto; }
.pos-theory-item { padding:8px; border-radius:8px; cursor:pointer; }
.pos-theory-item:hover { background:#f5f7fb; }
.pos-theory-item.active { background:#eef4ff; }
.pos-theory-editor { flex:1; background:#fff; border:1px solid #dde3ee; border-radius:12px; padding:12px; min-height:300px; }
.pos-linked { border:1px solid #dde3ee; background:#fbfcff; border-radius:10px; padding:8px 10px; margin-bottom:8px; font-size:12px; color:#344054; }
.pos-linked-head { font-size:11px; color:#667085; margin-bottom:4px; }
.pos-linked .k { display:inline-block; width:46px; color:#2457d6; font-weight:600; font-size:11px; }
.pos-mini.pos-theory-tab { height:34px; font-size:13px; padding:0 16px; border-radius:10px; }
.pos-action-filter { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:10px; }
.pos-row-inline { display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:8px; }
.pos-state { display:inline-flex; align-items:center; gap:6px; font-size:12px; font-weight:600; }
.pos-state .dot { width:8px; height:8px; border-radius:50%; flex:none; }
.pos-bulk { display:flex; align-items:center; gap:10px; padding:8px 12px; margin-bottom:10px; background:#fff7f5; border:1px solid #fecdca; border-radius:10px; font-size:12px; color:#b42318; }
.pos-filters { display:flex; gap:12px; flex-wrap:wrap; margin-bottom:12px; }
.pos-filter { flex:1 1 320px; padding:10px 12px; }
.pos-filter-head { display:flex; align-items:center; justify-content:space-between; font-weight:600; font-size:13px; margin-bottom:8px; gap:8px; }
.pos-chips { display:flex; gap:6px; flex-wrap:wrap; align-items:center; }
.pos-chip { display:inline-flex; align-items:center; gap:6px; height:26px; padding:0 10px; border-radius:999px;
  border:1px solid #dde3ee; background:#fff; font-size:12px; color:#344054; }
.pos-chip .n { color:#667085; font-size:11px; }
.pos-chip.ok { background:#e8f7f0; border-color:#b7e4cf; color:#047857; }
.pos-mkt-level { display:inline-flex; align-items:center; height:34px; padding:0 12px; border-radius:10px; border:1px solid #dde3ee; font-size:15px; font-weight:700; }
.pos-mkt-section { padding:12px 14px; margin-bottom:12px; }
.pos-mini { font-size:12px; padding:0 10px; height:26px; border-radius:8px; cursor:pointer; border:1px solid #dde3ee; background:#fff; color:#1f2937; }
.pos-mini:hover { border-color:#2457d6; color:#2457d6; }
.pos-mini.on { background:#2457d6; color:#fff; border-color:#2457d6; }
.pos-mini.primary { background:#2457d6; color:#fff; border-color:#2457d6; }
.pos-mini.primary:hover { background:#1f4ac0; color:#fff; border-color:#1f4ac0; }
.pos-mini.done { background:#eef1f6; color:#667085; border-color:#dde3ee; }
.pos-mini.done:hover { background:#e7ebf3; color:#475467; border-color:#cfd8e6; }
/* 「名称 | ⚙」组合按钮：点名称计算，点齿轮看规则 */
.pos-calc { display:inline-flex; align-items:stretch; height:26px; border:1px solid #dde3ee; border-radius:8px; background:#fff; overflow:hidden; font-size:12px; }
.pos-calc-label { display:flex; align-items:center; padding:0 9px; cursor:pointer; color:#1f2937; white-space:nowrap; border:0; background:transparent; font:inherit; }
.pos-calc-label:hover { background:#f2f6ff; }
.pos-calc-gear { display:flex; align-items:center; padding:0 6px; cursor:pointer; border:0; border-left:1px solid #eef1f6; background:transparent; color:#98a2b3; font-size:12px; }
.pos-calc-gear:hover { background:#f2f6ff; color:#2457d6; }
.pos-calc.primary { border-color:#2457d6; background:#2457d6; }
.pos-calc.primary .pos-calc-label { color:#fff; }
.pos-calc.primary .pos-calc-label:hover { background:rgba(255,255,255,.14); }
.pos-calc.primary .pos-calc-gear { border-left-color:rgba(255,255,255,.3); color:rgba(255,255,255,.85); }
.pos-calc.primary .pos-calc-gear:hover { background:rgba(255,255,255,.14); color:#fff; }
.pos-calc.done { background:#eef1f6; border-color:#dde3ee; }
.pos-calc.done .pos-calc-label { color:#667085; }
.pos-calc.done .pos-calc-label:hover { background:#e7ebf3; }
.pos-calc.done .pos-calc-gear { border-left-color:#e2e7f0; color:#98a2b3; }
.pos-calc.off { opacity:.55; }
.pos-calc.off .pos-calc-label, .pos-calc.off .pos-calc-gear { cursor:default; }
.pos-mini:disabled { opacity:.4; cursor:default; }
.pos-mini:active, .pos-btn:active { transform: translateY(1px); box-shadow: inset 0 1px 3px rgba(15,23,42,.18); }
.pos-table-preview th, .pos-table-preview td { padding: 4px 8px; font-size: 11px; }
.pos-toast { position: fixed; right: 22px; bottom: 22px; z-index: 9999; background: #111827; color: #fff; font-size: 12px; padding: 9px 14px; border-radius: 10px; box-shadow: 0 8px 24px rgba(15,23,42,.28); }
.pos-icon-btn { width: 30px; height: 30px; border-radius: 9px; border: 1px solid #dde3ee; background: #fff; color: #475467; cursor: pointer; font-size: 15px; line-height: 1; padding: 0; }
.pos-icon-btn:hover { border-color: #2457d6; color: #2457d6; }
.pos-link { border:none; background:none; color:#2457d6; cursor:pointer; font-size:12px; padding:0 4px; }
.pos-link:hover { text-decoration:underline; }
.pos-link.danger { color:#b42318; }
.pos-table-wrap { overflow:auto; background:#fff; border:1px solid #dde3ee; border-radius:12px; }
.pos-table { width:100%; border-collapse:collapse; font-size:13px; white-space:nowrap; }
.pos-table th, .pos-table td { padding:8px 10px; text-align:left; border-bottom:1px solid #eef1f6; }
.pos-table th { background:#f8fafc; font-weight:600; color:#344054; }
.pos-table tr:last-child td { border-bottom:none; }
.pos-group td { background:#f8fafc; }
.pos-group-inner { display:flex; align-items:center; gap:18px; flex-wrap:wrap; font-size:12px; color:#475467; }
.pos-tag { display:inline-block; padding:2px 10px; border-radius:6px; border:1px solid; font-size:12px; font-weight:600; }
.pos-muted { color:#667085; }
.pos-side { padding:2px 8px; border-radius:4px; }
.pos-side.buy { background:#fee2e2; }
.pos-toggle { background:#fff; color:#1f2937; border:1px solid #dde3ee; border-radius:6px; padding:2px 8px; font-size:11px; cursor:pointer; margin-left:6px; }
.pos-toggle:hover { border-color:#2457d6; color:#2457d6; }
.pos-toggle.on { background:#2457d6; color:#fff; border-color:#2457d6; }
.pos-ctx-mask { position:fixed; inset:0; z-index:80; }
.pos-list tr.pos-row-grouped td:first-child { box-shadow: inset 3px 0 0 var(--group-color, #f3d19e); }
.pos-list tr.pos-row-colored td { background-color: var(--row-bg); color: var(--row-fg, inherit); }
.pos-row-active td { box-shadow: inset 0 0 0 2px #2457d6; background-image: linear-gradient(rgba(36,87,214,.12), rgba(36,87,214,.12)); }
.pos-ledger-tools { display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-bottom:6px; }
.pos-list thead th { position:sticky; top:0; z-index:2; background:#f8fafc; }
.pos-ctx { pointer-events:auto; position:fixed; background:#fff; border:1px solid #dde3ee; border-radius:10px; box-shadow:0 12px 30px rgba(0,0,0,.18); padding:8px; min-width:220px; }
.pos-ctx-colors { display:flex; gap:6px; padding:4px; }
.pos-color { width:22px; height:22px; border-radius:5px; border:1px solid #d0d5dd; cursor:pointer; padding:0; }
.pos-color.none { background:#fff; position:relative; }
.pos-ctx-sep { width:1px; align-self:stretch; background:#eef1f6; margin:4px 2px; }
.pos-color.recent { border-style:dashed; }
.pos-color.custom { position:relative; overflow:hidden; background:conic-gradient(from 0deg, #f87171, #fbbf24, #4ade80, #60a5fa, #a78bfa, #f87171); }
.pos-color.custom input { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; border:0; padding:0; }
.pos-color.none::after { content:'×'; position:absolute; inset:0; display:flex; align-items:center; justify-content:center; color:#98a2b3; font-size:14px; }
.pos-ctx-actions { display:flex; gap:12px; padding:6px 4px 2px; border-top:1px solid #eef1f6; margin-top:6px; }
.pos-timeline { margin: 6px 0 2px; }
.pos-timeline-track { position:relative; height:46px; background:#f8fafc; border:1px solid #dde3ee; border-radius:8px; overflow:hidden; cursor:pointer; }
.pos-timeline-spark { position:absolute; inset:0; width:100%; height:100%; }
.pos-timeline-window { position:absolute; top:0; bottom:0; background:rgba(36,87,214,.14); border:2px solid #2457d6; border-radius:6px; cursor:grab; box-sizing:border-box; }
.pos-timeline-window:active { cursor:grabbing; }
.pos-window-edge { position:absolute; top:0; bottom:0; width:10px; cursor:ew-resize; }
.pos-window-edge.left { left:-2px; }
.pos-window-edge.right { right:-2px; }
.pos-window-edge::after { content:''; position:absolute; top:8px; bottom:8px; left:4px; width:2px; background:#2457d6; border-radius:1px; }
.pos-timeline-labels { display:flex; justify-content:space-between; font-size:11px; color:#667085; margin-top:4px; }
.pos-timeline-labels .pos-muted { color:#98a2b3; }
.pos-side.sell { background:#d1fae5; }
.pos-up { color:#b42318; }
.pos-down { color:#047857; }
.pos-row { cursor:pointer; }
.pos-row:hover td { background:#f8faff; }
.pos-row.archived td { color:#98a2b3; }
.pos-detail td { background:#f8fafc; padding:0 !important; }
.pos-detail-box { padding:14px 16px 18px; }
.pos-list { width:100%; border-collapse:collapse; font-size:12px; background:#fff; border:1px solid #eef1f6; border-radius:10px; overflow:hidden; }
.pos-list th, .pos-list td { padding:7px 10px; text-align:center; border-bottom:1px solid #eef1f6; }
.pos-list th { background:#f8fafc; font-weight:600; color:#475467; }
.pos-list tr:last-child td { border-bottom:none; }
.pos-calc-tr td { background:#eef4ff; }
.pos-calc-tr.pending td { background:#f8fafc; color:#667085; }
.pos-calc-tr.error td { background:#feeceb; }
.pos-calc-tr.saved td { background:#e8f7f0; }
.pos-cell-input { width:100%; min-width:70px; border:1px solid #dde3ee; border-radius:6px; background:#fff; color:#1f2937; padding:4px 6px; font-size:12px; }
.pos-calc-actions { display:flex; justify-content:flex-end; gap:8px; margin-top:10px; }
.pos-note { font-size:11px; color:#98a2b3; margin:8px 0 0; }
.pos-empty { padding:48px; text-align:center; color:#667085; }
.pos-error { color:#b42318; font-size:12px; margin-bottom:8px; }
.pos-mask { position:fixed; inset:0; background:rgba(15,23,42,.45); z-index:60; display:flex; align-items:center; justify-content:center; padding:24px; }
.pos-modal { width:100%; max-width:1120px; max-height:88vh; overflow:auto; background:#fff; border-radius:14px;
  box-shadow:0 24px 60px rgba(0,0,0,.28); color:#1f2937; }
.pos-modal.resizable { display:flex; flex-direction:column; overflow:hidden; position:relative; }
.pos-modal.resizable .pos-modal-head { flex:0 0 auto; }
.pos-modal.resizable .pos-modal-body { flex:1; min-height:0; overflow:auto; }
.pos-resize-handle { position:absolute; right:4px; bottom:4px; width:18px; height:18px; cursor:nwse-resize;
  color:#667085; font-size:16px; line-height:18px; text-align:center; user-select:none; z-index:5; }
.pos-modal-head { position:sticky; top:0; display:flex; align-items:center; justify-content:space-between; gap:12px;
  padding:12px 16px; background:#fff; border-bottom:1px solid #dde3ee; }
.pos-modal-head strong { font-size:15px; }
.pos-modal-body { padding:14px 16px 20px; }
.pos-grow { display:flex; align-items:center; gap:12px; padding:8px 0; border-bottom:1px solid #eef1f6; }
.pos-grow:last-child { border-bottom:none; }
.pos-grow .name { min-width:110px; font-weight:600; }
.pos-grow .pos-input { width:120px; }
.pos-col-row { display:flex; align-items:center; gap:10px; padding:8px 0; border-bottom:1px solid #eef1f6; }
.pos-col-row:last-child { border-bottom:none; }
.pos-col-row .label { flex:1; font-weight:600; }
.pos-fee-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px 16px; }
.pos-fee-field { display:flex; flex-direction:column; gap:4px; }
.pos-fee-field label { font-size:11px; color:#667085; }
.pos-fee-field .unit { font-size:11px; color:#98a2b3; margin-left:4px; }
.pos-fee-preview { margin-top:6px; border:1px solid #dde3ee; border-radius:8px; padding:8px; background:#fbfcff; }
.pos-fee-preview img { max-width:100%; max-height:180px; border-radius:6px; display:block; }
.pos-note-cell { max-width:190px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#2457d6; cursor:pointer; }
.pos-note-cell:hover { text-decoration:underline; }
.pos-import-table { width:100%; border-collapse:collapse; font-size:12px; margin-top:10px; }
.pos-import-table th, .pos-import-table td { padding:6px 8px; text-align:left; border-bottom:1px solid #eef1f6; }
.pos-import-table th { background:#f8fafc; font-weight:600; color:#475467; }
.pos-import-table tr.unmatched td { background:#feeceb; }
.pos-import-group td { background:#f2f5fa; font-size:12px; }
.pos-import-select { height:28px; border-radius:6px; border:1px solid #dde3ee; background:#fff; font-size:12px; padding:0 6px; max-width:150px; }
.pos-drop { border:2px dashed #c7d2e5; border-radius:12px; padding:18px; text-align:center; color:#667085; font-size:12px;
  background:#fbfcff; margin-bottom:10px; }
.pos-drop.hot { border-color:#2457d6; background:#f2f6ff; color:#2457d6; }
.pos-drop strong { color:#1f2937; font-size:13px; display:block; margin-bottom:4px; }
.pos-quick { display:flex; align-items:center; gap:10px; flex-wrap:wrap; padding:10px 12px; border:1px solid #b7e4cf;
  background:#e8f7f0; border-radius:10px; margin-top:10px; font-size:12px; }
.pos-netrow { display:flex; align-items:center; gap:10px; padding:10px 12px; margin-bottom:10px;
  border:1px solid #dde3ee; border-radius:10px; background:#fbfcff; font-size:12px; color:#344054; }
.pos-switch { position:relative; width:44px; height:24px; border-radius:999px; background:#d0d5dd;
  cursor:pointer; transition:background .2s; flex:none; border:none; padding:0; }
.pos-switch.on { background:#2457d6; }
.pos-switch::after { content:''; position:absolute; top:3px; left:3px; width:18px; height:18px; border-radius:50%;
  background:#fff; transition:transform .2s; box-shadow:0 1px 3px rgba(0,0,0,.25); }
.pos-switch.on::after { transform:translateX(20px); }
.pos-netrow .hint { color:#667085; }
.pos-ai-layout { display:flex; gap:12px; align-items:stretch; min-height:0; }
.pos-ai-side { width:212px; flex:none; background:#fff; border:1px solid #dde3ee; border-radius:12px;
  padding:10px; display:flex; flex-direction:column; max-height:76vh; overflow:auto; }
.pos-ai-add { width:100%; }
.pos-ai-side .pos-ai-count { font-size:11px; color:#98a2b3; margin:4px 2px 6px; }
.pos-ai-item { padding:8px 9px; border-radius:9px; cursor:pointer; border:1px solid transparent; margin-bottom:2px; }
.pos-ai-item:hover { background:#f8faff; }
.pos-ai-item.active { background:#eef4ff; border-color:#c7d2fe; }
.pos-ai-main { flex:1; min-width:0; background:#fff; border:1px solid #dde3ee; border-radius:12px;
  display:flex; flex-direction:column; max-height:76vh; min-height:420px; }
.pos-ai-head { display:flex; align-items:center; gap:10px; padding:10px 12px; border-bottom:1px solid #eef1f6; flex-wrap:wrap; }
.pos-ai-thread { flex:1; overflow:auto; padding:14px; background:#fbfcff; min-height:160px; }
.pos-ai-msg { display:flex; margin-bottom:12px; }
.pos-ai-msg.user { justify-content:flex-end; }
.pos-ai-bubble { max-width:88%; border-radius:12px; padding:10px 12px; font-size:13px; line-height:1.75;
  background:#fff; border:1px solid #e7ebf3; word-break:break-word; }
.pos-ai-msg.user .pos-ai-bubble { background:#eef4ff; border-color:#d5e2ff; }
.pos-ai-msg.failed .pos-ai-bubble { background:#fef3f2; border-color:#fecdca; color:#b42318; }
.pos-ai-text { white-space:pre-wrap; }
.pos-ai-meta { display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:11px; color:#98a2b3; margin-bottom:6px; }
.pos-ai-data { display:flex; flex-wrap:wrap; gap:6px; margin:2px 0 8px; }
.pos-ai-kv { font-size:11px; border:1px solid #e7ebf3; background:#f8faff; border-radius:999px; padding:1px 8px; color:#344054; }
.pos-ai-kv b { font-weight:600; color:#1f2937; }
.pos-ai-composer { border-top:1px solid #eef1f6; padding:10px 12px; background:#fff; border-radius:0 0 12px 12px; }
.pos-ai-periods { display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:8px; }
.pos-ai-periods .pos-muted { font-size:11px; }
.pos-ai-inputrow { display:flex; gap:8px; align-items:flex-end; }
.pos-ai-textarea { width:100%; height:72px; padding:8px; line-height:1.6; border-radius:8px; resize:vertical; }
.pos-ai-box { border:1px solid #e7ebf3; border-radius:12px; padding:12px; margin-bottom:12px; background:#fbfcff; }
.pos-ai-box-title { font-size:13px; font-weight:600; margin-bottom:8px; color:#1f2937; }
.pos-ai-results { margin-top:8px; max-height:220px; overflow:auto; }
.pos-ai-result { display:flex; align-items:center; padding:7px 9px; border-radius:8px; cursor:pointer; border:1px solid transparent; }
.pos-ai-result:hover { background:#f2f6ff; }
.pos-ai-result.active { background:#eef4ff; border-color:#c7d2fe; }
.pos-ai-empty { padding:44px 20px; text-align:center; color:#667085; font-size:13px; line-height:1.8; }
.pos-ai-modes { display:inline-flex; border:1px solid #dde3ee; border-radius:8px; overflow:hidden; background:#fff; }
.pos-ai-mode { border:none; background:#fff; font-size:12px; height:28px; padding:0 12px; cursor:pointer; color:#475467; }
.pos-ai-mode:hover { color:#2457d6; }
.pos-ai-mode.on { background:#2457d6; color:#fff; }
.pos-ai-check { width:16px; height:16px; border:1px solid #c9d4ea; border-radius:4px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; color:#fff; background:#fff; flex:none; line-height:1; }
.pos-ai-check.on { background:#2457d6; border-color:#2457d6; }
.pos-ai-board { flex:1; min-width:0; background:#fff; border:1px solid #dde3ee; border-radius:12px;
  display:flex; flex-direction:column; max-height:76vh; min-height:420px; }
.pos-ai-board-toolbar { padding:10px 12px; border-bottom:1px solid #eef1f6; display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
.pos-ai-board-toolbar .pos-mini { height:26px; }
.pos-ai-board-hint { padding:6px 12px; font-size:11px; color:#98a2b3; background:#fbfcff; border-bottom:1px solid #eef1f6; line-height:1.6; }
.pos-ai-board-wrap { flex:1; overflow:auto; }
.pos-ai-board-table { border-collapse:separate; border-spacing:0; font-size:12px; width:100%; }
.pos-ai-board-table th, .pos-ai-board-table td { border-bottom:1px solid #eef1f6; border-right:1px solid #f1f4f9; padding:6px 8px; vertical-align:top; }
.pos-ai-board-table th { position:sticky; top:0; z-index:2; background:#f8fafc; color:#475467; font-weight:600; text-align:left; white-space:nowrap; }
.pos-ai-board-table th.first, .pos-ai-board-table td.first { position:sticky; left:0; z-index:1; background:#fff; min-width:112px; max-width:160px; border-right:1px solid #dde3ee; }
.pos-ai-board-table th.first { z-index:3; background:#f8fafc; }
.pos-ai-board-row-name { font-weight:600; color:#1f2937; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.pos-ai-board-row-code { font-size:10px; color:#98a2b3; }
.pos-ai-cell { cursor:pointer; min-width:118px; border-radius:8px; padding:2px 4px; }
.pos-ai-cell:hover { background:#f5f9ff; }
.pos-ai-cell-top { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.pos-ai-cell-concl { font-weight:600; font-size:12px; }
.pos-ai-cell-action { font-size:11px; color:#2457d6; }
.pos-ai-cell-key { font-size:11px; color:#667085; margin-top:2px; line-height:1.5; word-break:break-all; }
.pos-ai-cell-note { font-size:10px; color:#b42318; margin-top:2px; }
.pos-ai-cell-state { font-size:11px; color:#98a2b3; }
.pos-ai-root { overflow:hidden; }
.pos-ai-root .pos-wrap { display:flex; flex-direction:column; height:100%; min-height:0; padding-bottom:16px; }
.pos-ai-root .pos-ai-layout { flex:1; min-height:0; align-items:stretch; }
.pos-ai-root .pos-ai-side { max-height:none; height:100%; min-height:0; }
.pos-ai-root .pos-ai-main,
.pos-ai-root .pos-ai-board { max-height:none; height:100%; min-height:0; }
.pos-ai-chart { flex:none; border-bottom:1px solid #eef1f6; background:#fff; }
.pos-ai-chart-head { display:flex; align-items:center; gap:8px; padding:6px 12px; flex-wrap:wrap; }
.pos-ai-chart-head strong { font-size:12px; color:#1f2937; }
.pos-ai-chart-periods { display:flex; gap:4px; align-items:center; flex-wrap:wrap; }
.pos-ai-chart-periods .pos-mini { height:24px; font-size:11px; padding:0 8px; }
.pos-ai-chart-body { padding:0 8px 6px; }
.pos-ai-chart-err { padding:10px 12px; font-size:12px; color:#b42318; }
.pos-ai-chart-controls { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:0 8px 4px; font-size:11px; color:#667085; }
.pos-ai-range { width:130px; accent-color:#2457d6; cursor:pointer; }
.pos-ai-range:disabled { opacity:.4; cursor:default; }
.pos-ai-chart-range-label { white-space:nowrap; font-size:11px; color:#667085; }
/* 分红账本 */
.pos-div-section { padding:14px 16px; margin-bottom:14px; }
.pos-div-section-head { display:flex; align-items:flex-start; gap:12px; justify-content:space-between; flex-wrap:wrap; margin-bottom:10px; }
.pos-div-h3 { margin:0; font-size:15px; font-weight:600; }
.pos-div-actions { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.pos-div-range { display:flex; gap:6px; align-items:center; }
.pos-div-range input { width:72px; }
.pos-div-plan-input { width:76px; height:28px; border-radius:7px; border:1px solid #dde3ee; background:#fff; padding:0 6px; font-size:12px; text-align:right; color:#1f2937; }
.pos-div-plan-input.manual { background:#fff7e6; border-color:#f3d19e; }
.pos-div-code, .pos-div-price { margin-left:6px; font-size:11px; font-weight:400; color:#98a2b3; white-space:nowrap; }
.pos-div-stock { border:1px solid #e8edf5; border-radius:10px; margin-bottom:10px; overflow:hidden; background:#fff; }
.pos-div-stock-head { display:flex; align-items:center; gap:10px; justify-content:space-between; padding:9px 12px; background:#fbfcff; flex-wrap:wrap; }
.pos-div-stock-title { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.pos-div-stock-body { padding:0 12px 12px; }
.pos-div-wave { border:1px solid #eef1f6; border-radius:10px; padding:10px 12px; margin-top:10px; background:#fff; }
.pos-div-wave-head { display:flex; align-items:center; gap:10px; justify-content:space-between; flex-wrap:wrap; margin-bottom:8px; }
.pos-div-wave-actions { display:flex; gap:4px; align-items:center; flex-wrap:wrap; }
.pos-div-wave table { width:100%; }
.pos-div-summary { display:flex; flex-wrap:wrap; gap:8px 18px; margin-top:8px; padding:8px 10px; border-radius:8px; background:#f8fafc; font-size:12px; }
.pos-div-summary b { font-weight:600; }
.pos-div-opening { margin:4px 0 6px; font-size:11px; color:#667085; }
.pos-div-unassigned { margin-top:8px; padding:8px 10px; border:1px dashed #e3c27a; background:#fffbf0; border-radius:8px; font-size:12px; display:flex; align-items:center; gap:8px; justify-content:space-between; flex-wrap:wrap; }
.pos-div-unassigned details { flex-basis:100%; }
.pos-div-check { display:inline-flex; align-items:center; gap:6px; font-size:12px; color:#475467; }
.pos-div-annual th, .pos-div-annual td { text-align:right; }
.pos-div-annual th:first-child, .pos-div-annual td:first-child { text-align:left; }
.pos-div-annual th.pos-div-group { text-align:center; }
.pos-div-annual .pos-div-group-start { border-left:1px solid #cbd5e1; }
.pos-div-annual .pos-div-plan-input { width:88px; }
.pos-div-hint { margin:6px 0 0; font-size:11px; color:#98a2b3; }
.pos-div-form { flex-wrap:wrap; overflow-x:visible; }
.pos-div-table th.pos-div-sticky, .pos-div-table td.pos-div-sticky { position:sticky; left:0; z-index:1; background:#fff; box-shadow:inset -1px 0 0 #eef1f6; }
.pos-div-table thead th.pos-div-sticky { z-index:3; background:#f8fafc; }
.pos-div-table tr.pos-div-total td.pos-div-sticky { background:#f8fafc; }
.pos-div-table th:nth-child(n+2), .pos-div-table td:nth-child(n+2) { text-align:right; }
.pos-div-annual td.pos-div-sticky { background:#fff; }
.pos-div-annual th.pos-div-sticky { background:#f8fafc; }
@media (max-width: 720px) {
  .pos-div-plan-input { height:34px; width:66px; }
  .pos-div-form .pos-input { height:34px; }
}
`

    /* ------------------------------------------------------------ 图标 */

    function Icon(props) {
      const size = props?.size || 16
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 1.5, y: 2.5, width: 13, height: 11, rx: 2, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'M5 7.2h6M5 9.8h4', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' })
      )
    }

    function Modal(props) {
      const modalStyle = Object.assign({}, props.maxWidth ? { maxWidth: props.maxWidth } : {}, props.style || {})
      return h('div', { className: 'pos-mask' },
        h('div', { className: 'pos-modal' + (props.resizable ? ' resizable' : ''), style: Object.keys(modalStyle).length ? modalStyle : undefined },
          h('div', { className: 'pos-modal-head' },
            h('strong', null, props.title),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              props.headExtra || null,
              h('button', { className: 'pos-btn', onClick: props.onClose }, props.closeLabel || '关闭')))
          ,
          h('div', { className: 'pos-modal-body' }, props.children),
          props.resizeHandle || null
        )
      )
    }

    /* --------------------------------------------------- 历史 + 测算表 */

    // 和后台 evalStockExpr 同口径：+ - * / 括号、数字、变量
    function evalPositionExpr(expr, vars) {
      const tokens = String(expr || '').match(/[\u4e00-\u9fa5A-Za-z_][\u4e00-\u9fa5A-Za-z0-9_]*|\d+(?:\.\d+)?|[+\-*/()]/g)
      if (!tokens || !tokens.length) return null
      let pos = 0
      const peek = () => tokens[pos]
      const take = () => tokens[pos++]
      const parseExpr = () => {
        let v = parseTerm()
        while (peek() === '+' || peek() === '-') { const op = take(); const r = parseTerm(); v = op === '+' ? v + r : v - r }
        return v
      }
      const parseTerm = () => {
        let v = parseFactor()
        while (peek() === '*' || peek() === '/') { const op = take(); const r = parseFactor(); v = op === '*' ? v * r : (r === 0 ? NaN : v / r) }
        return v
      }
      const parseFactor = () => {
        const t = take()
        if (t === undefined) return NaN
        if (t === '(') { const v = parseExpr(); if (take() !== ')') return NaN; return v }
        if (t === '-') return -parseFactor()
        if (t === '+') return parseFactor()
        if (/^\d/.test(t)) return Number(t)
        const v = Number(vars ? vars[t] : NaN)
        return Number.isFinite(v) ? v : NaN
      }
      const out = parseExpr()
      if (pos !== tokens.length) return null
      return Number.isFinite(out) ? out : null
    }

    function tGroupStats(stock, category) {
      const computed = calcRecords(stock.records || [], category)
      const map = new Map()
      computed.forEach((r) => {
        if (!r.groupLabel) return
        let g = map.get(r.groupLabel)
        if (!g) {
          g = { label: r.groupLabel, buy: 0, sell: 0, buyQty: 0, sellQty: 0, buyCount: 0, sellCount: 0, endDate: '', endTime: '', records: [] }
          map.set(r.groupLabel, g)
        }
        g.records.push(r)
        if (r.side === '买入') { g.buy += r.net; g.buyQty += Number(r.qty || 0); g.buyCount += 1 }
        else if (r.side === '卖出') {
          g.sell += r.net
          g.sellQty += Number(r.qty || 0)
          g.sellCount += 1
          if (!g.endDate || r.date > g.endDate || (r.date === g.endDate && String(r.time || '') > g.endTime)) {
            g.endDate = r.date
            g.endTime = r.time || ''
          }
        }
      })
      const groups = Array.from(map.values()).map((g) => {
        const complete = g.buyCount > 0 && g.sellCount > 0
        return Object.assign({}, g, { complete, profit: complete ? g.sell - g.buy : null })
      })
      return { groups, computed }
    }

    function TGroupModal(props) {
      const { stock, category, onClose } = props
      const [selectedDate, setSelectedDate] = useState('')
      const [view, setView] = useState('chart')
      const [openGroup, setOpenGroup] = useState('')
      const [sortKey, setSortKey] = useState('endDate')
      const [sortDir, setSortDir] = useState('desc')
      const stats = tGroupStats(stock, category)
      const groups = stats.groups
      const done = groups.filter((g) => g.complete && g.endDate)
      const total = done.reduce((a, g) => a + g.profit, 0)
      const wins = done.filter((g) => g.profit > 0).length
      const winrate = done.length ? Math.round((wins / done.length) * 100) : 0

      const byDate = new Map()
      done.forEach((g) => {
        let d = byDate.get(g.endDate)
        if (!d) { d = { date: g.endDate, profit: 0, count: 0, buyQty: 0, sellQty: 0, groups: [] }; byDate.set(g.endDate, d) }
        d.profit += g.profit
        d.buyQty += g.buyQty
        d.sellQty += g.sellQty
        d.count += 1
        d.groups.push(g)
      })
      const dates = Array.from(byDate.keys()).sort()

      const W = 860, H = 290, padL = 56, padR = 12, padT = 30, padB = 52
      const innerW = W - padL - padR
      const innerH = H - padT - padB
      let lo = 0, hi = 0
      dates.forEach((d) => { const v = byDate.get(d).profit; lo = Math.min(lo, v); hi = Math.max(hi, v) })
      const headroom = (hi - lo) * 0.2 || 1
      hi += headroom
      lo -= headroom
      const span = (hi - lo) || 1
      const yOf = (v) => padT + innerH * (hi - v) / span
      const step = dates.length ? innerW / dates.length : innerW
      const barW = Math.min(46, Math.max(6, step * 0.56))

      const chart = dates.length
        ? h('svg', { width: '100%', viewBox: '0 0 ' + W + ' ' + H, style: { maxWidth: '100%', height: 'auto', display: 'block' } },
            h('line', { x1: padL, x2: W - padR, y1: yOf(0), y2: yOf(0), stroke: '#cbd5e1', strokeWidth: 1 }),
            dates.map((d, i) => {
              const day = byDate.get(d)
              const up = day.profit >= 0
              const yTop = Math.min(yOf(day.profit), yOf(0))
              const hgt = Math.max(1, Math.abs(yOf(day.profit) - yOf(0)))
              const x = padL + i * step + (step - barW) / 2
              const active = selectedDate === d
              return h('g', { key: d, style: { cursor: 'pointer' }, onClick: () => setSelectedDate(selectedDate === d ? '' : d) },
                h('title', null, d + '：' + day.count + ' 笔，合计 ' + day.profit.toFixed(2) + '，买入 ' + day.buyQty + ' 股，卖出 ' + day.sellQty + ' 股'),
                h('rect', {
                  x, width: barW, y: yTop, height: hgt,
                  rx: 2,
                  fill: up ? '#b42318' : '#047857',
                  opacity: selectedDate && !active ? 0.35 : 0.9
                }),
                day.count > 1
                  ? h('circle', { cx: x + barW / 2, cy: (up ? yTop - 8 : yTop + hgt + 8), r: 3.4, fill: '#1d4ed8' })
                  : null,
                h('text', {
                  x: x + barW / 2, y: up ? yTop - (day.count > 1 ? 16 : 6) : yTop + hgt + (day.count > 1 ? 16 : 8),
                  textAnchor: 'middle', fontSize: 9, fill: up ? '#b42318' : '#047857'
                }, (day.profit >= 0 ? '+' : '') + (dates.length > 12 ? day.profit.toFixed(0) : day.profit.toFixed(2))),
                h('text', {
                  x: x + barW / 2, y: up ? yTop - (day.count > 1 ? 26 : 16) : yTop + hgt + (day.count > 1 ? 26 : 18),
                  textAnchor: 'middle', fontSize: 8, fill: '#667085'
                }, day.buyQty === day.sellQty ? String(day.sellQty) : day.buyQty + '/' + day.sellQty),
                h('text', { x: x + barW / 2, y: H - 12, textAnchor: 'middle', fontSize: 10, fill: '#667085' },
                  dates.length <= 14 ? d.slice(5) : (i % Math.ceil(dates.length / 10) === 0 ? d.slice(5) : ''))
              )
            })
          )
        : h('div', { className: 'pos-empty', style: { padding: 24 } }, '还没有已平仓的 T 组')

      const listGroups = selectedDate ? (byDate.get(selectedDate) ? byDate.get(selectedDate).groups : []) : groups
      const sortCols = [
        ['endDate', '结束日期'], ['label', 'T组'], ['buyQty', '买入数量'], ['sellQty', '卖出数量'],
        ['buy', '买入净额'], ['sell', '卖出净额'], ['profit', '收益'], ['status', '状态']
      ]
      const cmpGroup = (a, b) => {
        let va, vb
        if (sortKey === 'endDate') {
          va = String(a.endDate || '') + ' ' + String(a.endTime || '')
          vb = String(b.endDate || '') + ' ' + String(b.endTime || '')
        } else if (sortKey === 'label') {
          va = Number(String(a.label || '').replace(/\D/g, '')) || 0
          vb = Number(String(b.label || '').replace(/\D/g, '')) || 0
        } else if (sortKey === 'status') {
          va = a.complete ? 1 : 0
          vb = b.complete ? 1 : 0
        } else {
          va = a[sortKey] == null ? -Infinity : Number(a[sortKey])
          vb = b[sortKey] == null ? -Infinity : Number(b[sortKey])
        }
        if (va === vb) return 0
        return (va < vb ? -1 : 1) * (sortDir === 'asc' ? 1 : -1)
      }
      const sortedList = (view === 'table' ? groups.slice() : listGroups.slice()).sort(cmpGroup)

      return h(Modal, { title: 'T组分析 · ' + stock.name, onClose, maxWidth: 980 },
        h('div', { style: { display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
          h('span', { className: 'pos-chip', style: { height: 24 } }, '共 ' + groups.length + ' 组'),
          h('span', { className: 'pos-chip', style: { height: 24 } }, '已平 ' + done.length + ' 组'),
          h('span', { className: 'pos-chip', style: { height: 24, color: total >= 0 ? '#b42318' : '#047857' } }, '累计 ' + (total >= 0 ? '+' : '') + total.toFixed(2)),
          h('span', { className: 'pos-chip', style: { height: 24 } }, '平均 ' + (done.length ? (total / done.length).toFixed(2) : '—')),
          h('span', { className: 'pos-chip', style: { height: 24 } }, '胜率 ' + winrate + '%'),
          h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => setView(view === 'chart' ? 'table' : 'chart') }, view === 'chart' ? '表格视图' : '图表视图')
        ),

        view === 'chart'
          ? h('div', null,
              chart,
              h('p', { className: 'pos-note', style: { margin: '4px 0 8px' } },
                '红=盈利、绿=亏损；柱顶为当日收益和数量（买入/卖出不一致时显示 买/卖）；蓝点是当天有多笔 T 合并；点柱子看当天明细。T 结束时间取组内卖出日。'),
              selectedDate
                ? h('div', { style: { marginBottom: 6 } },
                    h('span', { className: 'pos-muted', style: { fontSize: 12 } }, selectedDate + ' 当天 T 组明细 '),
                    h('button', { className: 'pos-mini', onClick: () => setSelectedDate('') }, '看全部日期'))
                : null
            )
          : h('p', { className: 'pos-note', style: { margin: '0 0 8px' } }, '全部 T 组平铺。'),

        h('table', { className: 'pos-list' },
          h('thead', null, h('tr', null,
            sortCols.map(([key, title]) => h('th', {
              key,
              style: { cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' },
              title: '点击排序',
              onClick: () => {
                if (sortKey === key) setSortDir(sortDir === 'asc' ? 'desc' : 'asc')
                else { setSortKey(key); setSortDir(key === 'label' || key === 'endDate' ? 'asc' : 'desc') }
              }
            }, title + (sortKey === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '')))
              .concat([h('th', { key: 'detail' }, '明细')])
          )),
          h('tbody', null,
            sortedList.map((g) => [
                h('tr', { key: g.label },
                  h('td', null, g.endDate ? g.endDate + (g.endTime ? ' ' + String(g.endTime).slice(0, 5) : '') : '—'),
                  h('td', null, g.label),
                  h('td', null, g.buyQty || '—'),
                  h('td', null, g.sellQty || '—'),
                  h('td', null, g.buyCount ? g.buy.toFixed(2) : '—'),
                  h('td', null, g.sellCount ? g.sell.toFixed(2) : '—'),
                  h('td', { style: { color: g.profit === null ? undefined : g.profit >= 0 ? '#b42318' : '#047857' } }, g.profit === null ? '—' : g.profit.toFixed(2)),
                  h('td', null, g.complete ? '已平' : '未平'),
                  h('td', null, h('button', { className: 'pos-link', onClick: () => setOpenGroup(openGroup === g.label ? '' : g.label) }, openGroup === g.label ? '收起' : '查看'))
                ),
                openGroup === g.label
                  ? h('tr', { key: g.label + '-detail' },
                      h('td', { colSpan: 9, style: { background: '#f8fafc' } },
                        g.records.map((r, k) => h('div', { key: k, style: { fontSize: 12, padding: '2px 0' } },
                          r.date + (r.time ? ' ' + r.time : '') + '  ' + r.side + '  ' + (r.side === '买入' || r.side === '卖出' ? fmtPrice(r.price) + ' × ' + r.qty + '  净额 ' + r.net.toFixed(2) : '') + (r.excluded ? '  （未计入图表）' : '')))))
                  : null
              ])
          )
        )
      )
    }

    function Ledger(props) {
      const { stock, category, savedRows, onSave, onDeleteRecord, customColumns, onSetField, onChart, colorSides, onToggleColor, onMoveRecord, onToggleExcluded, onUpdateRecord, onSetRecordColor, onSetGroupColor, onSetRecordTimes, ledgerLimit, onSetLedgerLimit, onMarkGroup, onClearGroup } = props
      const [rows, setRows] = useState(() => (savedRows || []).map((r) => Object.assign({}, r)))
      const [limit, setLimit] = useState(() => Math.max(10, Math.min(500, Number(ledgerLimit) || 50)))
      const [limitText, setLimitText] = useState(String(Math.max(10, Math.min(500, Number(ledgerLimit) || 50))))
      const commitLimit = (raw) => {
        const v = Math.max(10, Math.min(500, Math.round(Number(raw) || 50)))
        setLimit(v)
        setLimitText(String(v))
        if (onSetLedgerLimit) onSetLedgerLimit(v)
      }
      const [fromDate, setFromDate] = useState('')
      const [toDate, setToDate] = useState('')
      const [sideFilter, setSideFilter] = useState('all')
      const fieldValueOf = (col, cumQty, cumInvest, cumCost) => {
        if (!col || !col.expr) return (stock.fields && stock.fields[col.key]) || '—'
        const price = Number(stock.price) || 0
        const market = price * Number(cumQty || 0)
        const invest = Number(cumInvest || 0)
        const vars = {
          现价: price,
          数量: Number(cumQty || 0),
          累计数量: Number(cumQty || 0),
          累计投入: invest,
          累计成本: Number(cumCost || 0),
          市值: market,
          盈亏: market - invest,
          收益率: invest > 0 ? (market - invest) / invest * 100 : 0
        }
        const out = evalPositionExpr(col.expr, vars)
        if (out === null) return '—'
        return out.toFixed(2) + (col.unit === '%' ? '%' : '')
      }
      const fieldCols = customColumns || []
      const indexed = useMemo(() => stock.records.map((r, i) => ({ r, i })), [stock.records])
      const filtered = useMemo(() => indexed.filter(({ r }) =>
        (!fromDate || r.date >= fromDate) &&
        (!toDate || r.date <= toDate) &&
        (sideFilter === 'all' || (sideFilter === 'tgroup' ? !!r.groupLabel : (sideFilter === 'notgroup' ? !r.groupLabel : r.side === sideFilter)))
      ), [indexed, fromDate, toDate, sideFilter])
      const visible = useMemo(() => filtered.slice(Math.max(0, filtered.length - limit)), [filtered, limit])
      const hiddenCount = filtered.length - visible.length
      const [editing, setEditing] = useState(-1)
      const [menu, setMenu] = useState(null)
      useEffect(() => {
        if (!menu) return
        if (typeof document === 'undefined' || !document.addEventListener) return
        const onDown = (e) => {
          const t = e.target
          if (t && t.closest && t.closest('.pos-ctx')) return
          setMenu(null)
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
      }, [menu])
      const [selectedRows, setSelectedRows] = useState([])
      const [tgroupOpen, setTgroupOpen] = useState(false)
      const RECENT_KEY = 'dsh-positions-recent-colors'
      const readRecent = () => {
        try {
          const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
          return Array.isArray(raw) ? raw.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 6) : []
        } catch { return [] }
      }
      const [recentColors, setRecentColors] = useState(readRecent)
      const applyColor = (color) => {
        if (!menu) return
        if (menu.groupLabel) {
          if (onSetGroupColor) onSetGroupColor(stock.name, menu.groupLabel, color)
          setSelectedRows([])
        } else {
          if (onSetRecordColor) onSetRecordColor(stock.name, menu.index, color)
          setSelectedRows((prev) => prev.filter((x) => x !== menu.index))
        }
        if (/^#[0-9a-f]{6}$/i.test(color)) {
          const lower = color.toLowerCase()
          const next = [lower].concat(recentColors.filter((c) => c.toLowerCase() !== lower)).slice(0, 6)
          setRecentColors(next)
          try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)) } catch { /* ignore */ }
        }
        setMenu(null)
      }
      const [draft, setDraft] = useState({})
      const [dirty, setDirty] = useState(false)
      const base = { cumQty: stock.cumQty, cumInvest: stock.cumInvest }
      const calcPreviews = (() => {
        let run = base
        return rows.map((row) => {
          const p = previewCalc(run, row, category)
          if (!p.error && typeof p.cumQty === 'number') run = { cumQty: p.cumQty, cumInvest: Number(p.cumInvest) }
          return p
        })
      })()

      const update = (i, field, value) => {
        setRows((prev) => prev.map((row, idx) => (idx === i ? Object.assign({}, row, { [field]: value, saved: false }) : row)))
        setDirty(true)
      }
      const persist = async (next) => { setRows(next); setDirty(false); await onSave(next) }
      const saveRow = async (i) => {
        const row = rows[i]
        if (!(Number(row.price) > 0) || !(Number(row.qty) > 0)) return
        await persist(rows.map((r, idx) => (idx === i ? Object.assign({}, r, { saved: true }) : r)))
      }
      const saveAll = async () => {
        await persist(rows.map((r) => (Number(r.price) > 0 && Number(r.qty) > 0 ? Object.assign({}, r, { saved: true }) : r)))
      }

      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 4, marginBottom: 8, flexWrap: 'nowrap', overflowX: 'auto', minWidth: 0 } },

          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '最近'),
          h('input', {
            type: 'number', className: 'pos-input num', style: { width: 52 }, value: limitText,
            onChange: (e) => setLimitText(e.target.value),
            onBlur: () => commitLimit(limitText),
            onKeyDown: (e) => { if (e.key === 'Enter') commitLimit(limitText) }
          }),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '条'),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } },
            '/ 共 ' + stock.records.length + ' 条' + (filtered.length !== stock.records.length ? '（筛选后 ' + filtered.length + ' 条）' : '')),
          h('input', { type: 'date', className: 'pos-cell-input', style: { width: 96, minWidth: 62, flexShrink: 1 }, value: fromDate, onChange: (e) => setFromDate(e.target.value) }),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '~'),
          h('input', { type: 'date', className: 'pos-cell-input', style: { width: 96, minWidth: 62, flexShrink: 1 }, value: toDate, onChange: (e) => setToDate(e.target.value) }),
          h('select', { className: 'pos-import-select', value: sideFilter, onChange: (e) => setSideFilter(e.target.value) },
            h('option', { value: 'all' }, '全部方向'),
            h('option', { value: '买入' }, '买入'),
            h('option', { value: '卖出' }, '卖出'),
            h('option', { value: '分红' }, '分红'),
            h('option', { value: '红利税' }, '红利税'),
            h('option', { value: 'tgroup' }, '只看T组'),
            h('option', { value: 'notgroup' }, '不看T组')),
          h('button', { className: 'pos-mini', onClick: () => { setFromDate(''); setToDate(''); setSideFilter('all') } }, '清空'),
          hiddenCount > 0 ? h('button', { className: 'pos-mini', onClick: () => commitLimit(limit + 50) }, '加载更早') : null,
          hiddenCount > 0 ? h('button', { className: 'pos-mini', onClick: () => commitLimit(Math.max(limit, filtered.length)) }, '全部') : null,
          selectedRows.length
            ? (() => {
                const grouped = selectedRows.filter((i) => stock.records[i] && stock.records[i].groupLabel)
                return h('button', {
                  className: 'pos-mini',
                  disabled: grouped.length > 0,
                  title: grouped.length ? '选中的行里有已标记的分组，请先清除分组' : '',
                  onClick: async () => {
                    const existing = stock.records
                      .map((r) => String(r.groupLabel || '').trim())
                      .filter((x) => /^T\d+$/.test(x))
                      .map((x) => Number(x.slice(1)))
                    const next = (existing.length ? Math.max.apply(null, existing) : 0) + 1
                    await onMarkGroup(stock.name, selectedRows, 'T' + next)
                    setSelectedRows([])
                  }
                }, grouped.length ? '含已标记行' : '标记为T组')
              })()
            : null,
          selectedRows.length
            ? h('button', {
                className: 'pos-mini',
                onClick: async () => { await onClearGroup(stock.name, selectedRows); setSelectedRows([]) }
              }, '清除分组')
            : null,
          selectedRows.length
            ? h('button', { className: 'pos-mini', onClick: () => setSelectedRows([]) }, '取消选择')
            : null,
          h('div', { style: { marginLeft: 'auto', display: 'flex', gap: 4, flexShrink: 0 } },
            h('button', { className: 'pos-mini', onClick: () => setTgroupOpen(true) }, 'T组分析'),
            h('button', { className: 'pos-mini', onClick: () => onChart && onChart(stock.name) }, '生成图表'),
            h('button', {
              className: 'pos-mini',
              onClick: () => onToggleColor && onToggleColor(!colorSides)
            }, colorSides ? '不显示颜色' : '显示颜色'))),

        h('table', { className: 'pos-list' },
          h('thead', null, h('tr', null,
            ['日期', '方向', '价格', '数量', '费用', '当次含费用投入', '累计数量', '累计投入', '累计成本']
              .concat((customColumns || []).map((c) => c.label + (c.unit ? '（' + c.unit + '）' : '')), ['类型', '操作'])
              .map((t, i) => h('th', { key: i }, t))
          )),
          h('tbody', null,
            visible.map(({ r, i }) => {
              const isEdit = editing === i
              const dividend = r.side === '分红' || r.side === '红利税'
              return h('tr', {
                key: 'h' + i,
                className: ((menu && (menu.index === i || (menu.groupLabel && r.groupLabel === menu.groupLabel))) || selectedRows.includes(i) ? 'pos-row-active ' : '') + (r.color ? 'pos-row-colored ' : '') + (r.groupLabel ? 'pos-row-grouped' : ''),
                style: Object.assign(
                  r.color ? { '--row-bg': r.color, ...(isDarkColor(r.color) ? { '--row-fg': '#fff' } : {}) } : {},
                  r.groupLabel ? { '--group-color': groupColor(r.groupLabel) } : {}
                ),
                onClick: (e) => {
                  if (e.target.closest('button, input, select, label, a')) return
                  const already = selectedRows.includes(i)
                  // 原左键功能照旧：第一次点选中，再点一次取消选中
                  setSelectedRows((prev) => (already ? prev.filter((x) => x !== i) : prev.concat([i])))
                  // 第一次点：弹出同一套菜单（颜色 / 编辑 / 删除）；第二次点（取消选中）：收起菜单，不再显示
                  if (already) setMenu(null)
                  else setMenu({ x: e.clientX || 0, y: e.clientY || 0, index: i })
                },
                onDoubleClick: () => { if (!isEdit) { setMenu(null); setEditing(i); setDraft(Object.assign({}, r)) } },
                onContextMenu: (e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setMenu({ x: e.clientX, y: e.clientY, index: i })
                }
              },
                h('td', null, isEdit
                  ? h('span', { style: { display: 'inline-flex', gap: 4, alignItems: 'center' } },
                      h('input', { type: 'date', className: 'pos-cell-input', style: { width: 118 }, value: draft.date || '', onChange: (e) => setDraft(Object.assign({}, draft, { date: e.target.value })) }),
                      h('input', { type: 'time', step: '1', className: 'pos-cell-input', style: { width: 92 }, value: draft.time ? String(draft.time).slice(0, 8) : '', onChange: (e) => setDraft(Object.assign({}, draft, { time: e.target.value })) }))
                  : h('span', null, r.date,
                      r.time ? h('span', { className: 'pos-muted', style: { fontSize: 11, marginLeft: 4 } }, String(r.time).slice(0, 5)) : null)),
                h('td', null, isEdit
                  ? h('select', { className: 'pos-import-select', value: draft.side, onChange: (e) => setDraft(Object.assign({}, draft, { side: e.target.value })) },
                      h('option', { value: '买入' }, '买入'), h('option', { value: '卖出' }, '卖出'),
                      h('option', { value: '分红' }, '分红'), h('option', { value: '红利税' }, '红利税'))
                  : h('span', {
                      className: colorSides && (r.side === '买入' || r.side === '卖出')
                        ? 'pos-side ' + (r.side === '买入' ? 'buy' : 'sell')
                        : ''
                    }, r.side)),
                h('td', null, isEdit
                  ? (dividend
                      ? h('input', { type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, placeholder: '金额', value: draft.amount != null ? draft.amount : '', onChange: (e) => setDraft(Object.assign({}, draft, { amount: e.target.value })) })
                      : h('input', { type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, value: draft.price, onChange: (e) => setDraft(Object.assign({}, draft, { price: e.target.value })) }))
                  : (dividend ? '—' : fmtPrice(r.price))),
                h('td', null, isEdit
                  ? (dividend ? '—' : h('input', { type: 'number', step: '1', className: 'pos-cell-input', style: { width: 80 }, value: draft.qty, onChange: (e) => setDraft(Object.assign({}, draft, { qty: e.target.value })) }))
                  : (dividend ? '—' : r.qty)),
                h('td', null, isEdit && !dividend
                  ? h('input', { type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, placeholder: '费用', value: draft.feeOverride != null ? draft.feeOverride : '', onChange: (e) => setDraft(Object.assign({}, draft, { feeOverride: e.target.value })) })
                  : r.fee.toFixed(2)),
                h('td', null, r.net.toFixed(2)),
                h('td', null, r.cumQty),
                h('td', null, r.cumInvest.toFixed(2)),
                h('td', null, r.cost === null ? '—' : r.cost.toFixed(3)),
                ...(customColumns || []).map((col) => h('td', { key: 'f-' + col.key }, fieldValueOf(col, r.cumQty, r.cumInvest, r.cost))),
                h('td', null,
                  r.groupLabel ? h('span', {
                    className: 'pos-chip',
                    title: '点击给整组 ' + r.groupLabel + ' 设置颜色',
                    style: { height: 20, fontSize: 10, marginRight: 6, background: '#fff7e6', borderColor: '#f3d19e', color: '#b45309', cursor: 'pointer' },
                    onClick: (e) => {
                      e.stopPropagation()
                      setMenu({ x: e.clientX, y: e.clientY, index: -1, groupLabel: r.groupLabel })
                    }
                  }, r.groupLabel) : null,
                  h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '实际成交')),
                h('td', null, isEdit
                  ? [
                      h('button', { key: 's', className: 'pos-link', onClick: () => { onUpdateRecord && onUpdateRecord(stock.name, i, draft); setEditing(-1) } }, '保存'),
                      h('button', { key: 'c', className: 'pos-link', onClick: () => setEditing(-1) }, '取消')
                    ]
                  : [
                      h('button', { key: 'e', className: 'pos-link', onClick: () => { setEditing(i); setDraft(Object.assign({}, r)) } }, '编辑'),
                      onMoveRecord ? h('button', { key: 'u', className: 'pos-link', onClick: () => onMoveRecord(stock.name, i, -1) }, '↑') : null,
                      onMoveRecord ? h('button', { key: 'd', className: 'pos-link', onClick: () => onMoveRecord(stock.name, i, 1) }, '↓') : null,
                      h('button', { key: 'x', className: 'pos-link danger', onClick: () => onDeleteRecord(stock.name, r, i) }, '删除'),
                      h('button', {
                        key: 't',
                        className: 'pos-toggle' + (r.excluded ? ' on' : ''),
                        title: '切换是否参与图表计算',
                        onClick: () => onToggleExcluded && onToggleExcluded(stock.name, i, !r.excluded)
                      }, r.excluded ? '未计入图表' : '计入图表')
                    ])
              )
            }),

            rows.map((row, i) => {
              const p = calcPreviews[i]
              const valid = Number(row.price) > 0 && Number(row.qty) > 0
              let cls = 'pos-calc-tr'
              if (row.saved) cls += ' saved'
              else if (!valid) cls += ' pending'
              else if (p.error) cls += ' error'
              return h('tr', { key: 'c' + i, className: cls },
                h('td', null, h('span', { className: 'pos-chip', style: { height: 22, fontSize: 11, background: '#fff7e6', borderColor: '#f3d19e', color: '#b45309' } }, '测算 ' + (i + 1))),
                h('td', null, h('select', { className: 'pos-cell-input', value: row.side, onChange: (e) => update(i, 'side', e.target.value) },
                  h('option', { value: '买入' }, '买入'), h('option', { value: '卖出' }, '卖出'))),
                h('td', null, h('input', { className: 'pos-cell-input', type: 'number', step: '0.01', placeholder: '价格', value: row.price, onChange: (e) => update(i, 'price', e.target.value) })),
                h('td', null, h('input', { className: 'pos-cell-input', type: 'number', step: '1', placeholder: '数量', value: row.qty, onChange: (e) => update(i, 'qty', e.target.value) })),
                h('td', null, p.fee),
                h('td', null, p.net),
                h('td', null, p.cumQty),
                h('td', null, p.cumInvest),
                h('td', null, p.cost),
                ...(customColumns || []).map((col) => h('td', { key: 'pf-' + col.key }, fieldValueOf(col, p.cumQty, p.cumInvest, p.cost))),
                h('td', null,
                  row.saved
                    ? h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '已保存')
                    : h('button', { className: 'pos-link', onClick: () => saveRow(i) }, '保存')
                ),
                h('td', null,
                  h('button', { className: 'pos-link danger', onClick: () => { setRows((prev) => prev.filter((_, idx) => idx !== i)); setDirty(true) } }, '删除')
                )
              )
            })
          )
        ),

        h('div', { className: 'pos-calc-actions' },
          h('button', { className: 'pos-mini', onClick: () => { setRows((prev) => prev.concat([{ side: '买入', price: '', qty: '' }])); setDirty(true) } }, '+ 添加一组测算'),
          h('button', { className: 'pos-btn primary', onClick: saveAll }, '保存全部测算')
        ),

        h('p', { className: 'pos-note' }, '测算只用于比较，不写入历史；保存后留在本机。费用带 * 表示用的是导入文件里自带的费用，不是按费率算的。'),

        tgroupOpen ? h(TGroupModal, { stock, category, onClose: () => setTgroupOpen(false) }) : null,

        menu ? h('div', {
          className: 'pos-ctx-mask',
          style: { pointerEvents: 'none' },
          onContextMenu: (e) => { e.preventDefault(); setMenu(null) }
        },
          h('div', {
            className: 'pos-ctx',
            style: { left: menu.x, top: menu.y },
            onClick: (e) => e.stopPropagation()
          },
            h('div', { className: 'pos-ctx-colors' },
              ['', '#fee2e2', '#ffedd5', '#fef9c3', '#dcfce7', '#dbeafe', '#ede9fe', '#f3f4f6', '#4b5563'].map((c) => h('button', {
                key: c || 'none',
                className: 'pos-color' + (c === '' ? ' none' : ''),
                style: c ? { background: c } : undefined,
                title: c ? c : '无颜色',
                onClick: () => applyColor(c)
              })),
              recentColors.length ? h('span', { className: 'pos-ctx-sep' }) : null,
              recentColors.map((c) => h('button', {
                key: 'r' + c,
                className: 'pos-color recent',
                style: { background: c },
                title: '最近使用：' + c,
                onClick: () => applyColor(c)
              })),
              h('label', { className: 'pos-color custom', title: '自定义颜色' },
                h('input', {
                  type: 'color',
                  onChange: (e) => applyColor(e.target.value)
                }))
            ),
            h('div', { className: 'pos-ctx-actions' },
              h('button', {
                className: 'pos-link',
                onClick: () => {
                  setEditing(menu.index)
                  setDraft(Object.assign({}, stock.records[menu.index]))
                  setMenu(null)
                }
              }, '编辑'),
              h('button', {
                className: 'pos-link danger',
                onClick: () => {
                  onDeleteRecord(stock.name, stock.records[menu.index], menu.index)
                  setMenu(null)
                }
              }, '删除')
            )
          )
        ) : null
      )
    }

    /* -------------------------------------------------------- 分组弹窗 */

    function GroupModal(props) {
      const { stocks, groupNames, groupOrder, categories, onVariant, onMoveGroup, onMoveStock, onClose, onSave } = props
      const [activeGroup, setActiveGroup] = useState(groupNames[0] || '')
      const [draft, setDraft] = useState(() => {
        const map = {}
        stocks.forEach((s) => { map[s.name] = { group: s.group || '', price: s.price ?? '', dayPnl: s.dayPnl ?? '' } })
        return map
      })

      const label = (g) => g || '未分组'
      const groups = groupNames.slice().sort((a, b) => {
        const ia = groupOrder.indexOf(a)
        const ib = groupOrder.indexOf(b)
        return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib)
      })
      const moveGroup = (name, dir) => {
        const list = groups.slice()
        const i = list.indexOf(name)
        const j = i + dir
        if (i < 0 || j < 0 || j >= list.length) return
        const tmp = list[i]
        list[i] = list[j]
        list[j] = tmp
        onMoveGroup(list)
      }
      const members = stocks.filter((s) => (s.group || '') === activeGroup).sort((a, b) => (a.order || 0) - (b.order || 0))

      return h(Modal, { title: '分组管理', onClose, maxWidth: 820 },
        h('p', { className: 'pos-sub', style: { marginTop: 0 } }, '上面调整分组顺序，下面调整组内个股顺序；再往下可以改组名、现价、当日盈亏。'),

        h('div', { className: 'pos-filter-head' }, h('span', null, '分组顺序')),
        h('div', { style: { marginBottom: 14 } },
          groups.map((g) => h('div', { key: g, className: 'pos-col-row' },
            h('span', { className: 'label' }, label(g)),
            h('button', { className: 'pos-mini', disabled: groups.indexOf(g) === 0, onClick: () => moveGroup(g, -1) }, '↑'),
            h('button', { className: 'pos-mini', disabled: groups.indexOf(g) === groups.length - 1, onClick: () => moveGroup(g, 1) }, '↓')
          ))
        ),

        h('div', { className: 'pos-filter-head' }, h('span', null, '组内顺序')),
        h('div', { className: 'pos-chips', style: { marginBottom: 8 } },
          groups.map((g) => h('button', {
            key: g, className: 'pos-chip',
            style: g === activeGroup ? { borderColor: '#2457d6', color: '#2457d6', background: '#f2f6ff' } : undefined,
            onClick: () => setActiveGroup(g)
          }, label(g)))
        ),
        h('div', { style: { marginBottom: 16 } },
          members.length === 0
            ? h('div', { className: 'pos-muted', style: { fontSize: 12 } }, '这一组没有股票')
            : members.map((s) => h('div', { key: s.name, className: 'pos-col-row' },
                h('span', { className: 'label' }, s.name),
                h('button', { className: 'pos-mini', disabled: members.indexOf(s) === 0, onClick: () => onMoveStock(s.name, -1) }, '↑'),
                h('button', { className: 'pos-mini', disabled: members.indexOf(s) === members.length - 1, onClick: () => onMoveStock(s.name, 1) }, '↓')
              ))
        ),

        h('div', { className: 'pos-filter-head' }, h('span', null, '编辑分组 / 现价 / 当日盈亏')),
        stocks.map((s) => h('div', { key: s.name, className: 'pos-grow' },
          h('span', { className: 'name' }, s.name),
          h('select', {
            className: 'pos-input', style: { width: 100 },
            value: s.variant || '',
            onChange: (e) => onVariant(s.name, e.target.value)
          },
            h('option', { value: '' }, '默认品种'),
            (categories || []).map((c) => h('option', { key: c.id, value: c.id }, c.name))
          ),
          h('input', { className: 'pos-input', list: 'pos-group-options', placeholder: '组名（可空）', value: draft[s.name].group,
            onChange: (e) => setDraft(Object.assign({}, draft, { [s.name]: Object.assign({}, draft[s.name], { group: e.target.value }) })) }),
          h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '现价', value: draft[s.name].price,
            onChange: (e) => setDraft(Object.assign({}, draft, { [s.name]: Object.assign({}, draft[s.name], { price: e.target.value }) })) }),
          h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '当日盈亏', value: draft[s.name].dayPnl,
            onChange: (e) => setDraft(Object.assign({}, draft, { [s.name]: Object.assign({}, draft[s.name], { dayPnl: e.target.value }) })) })
        )),

        h('datalist', { id: 'pos-group-options' },
          Array.from(new Set(stocks.map((s) => s.group).filter(Boolean))).map((g) => h('option', { key: g, value: g }))
        ),

        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 } },
          h('button', { className: 'pos-btn', onClick: onClose }, '取消'),
          h('button', { className: 'pos-btn primary', onClick: () => onSave(draft) }, '保存分组')
        )
      )
    }

    /* -------------------------------------------------------- 表头管理 */

    function HeaderModal(props) {
      const { state, onClose, onPatch } = props
      const [label, setLabel] = useState('')
      const [syncMsg, setSyncMsg] = useState('')
      const [outputs, setOutputs] = useState([])
      const [tradeError, setTradeError] = useState('')

      useEffect(() => {
        fetch('/theory/state', { cache: 'no-store' })
          .then((r) => r.json())
          .then((j) => {
            if (!j.ok || !j.theory) throw new Error(j.error || '读取理论库失败')
            const list = []
            for (const std of j.theory.standards || []) {
              for (const out of std.outputs || []) {
                list.push({ key: std.id + '::' + out.key, standardId: std.id, output: out.key, label: std.name + ' · ' + out.label, desc: std.content || std.note || '' })
              }
            }
            setOutputs(list)
            setTradeError('')
          })
          .catch((e) => setTradeError(String(e.message || e)))
      }, [])

      const sourceColumn = (item) => state.columns.find((c) => c.source && c.source.standardId === item.standardId && c.source.output === item.output)

      return h(Modal, { title: '表头管理', onClose, maxWidth: 640 },
        h('p', { className: 'pos-sub', style: { marginTop: 0 } },
          '下面每列可以改说明、点「显示 / 不显示」切换是否出现在持仓表；内置列不能删除。'),
        state.columns.map((col, index) => h('div', { key: col.key, className: 'pos-col-row' },
          h('span', { className: 'label', style: { minWidth: 88 } }, col.label),
          h('input', {
            className: 'pos-input', style: { flex: 1, marginLeft: 8 },
            placeholder: '说明（可改）',
            value: col.desc || '',
            onChange: (e) => onPatch('updateColumn', { key: col.key, patch: { desc: e.target.value } })
          }),
          h('button', {
            className: 'pos-link',
            style: { marginLeft: 6, minWidth: 40 },
            title: col.visible === false ? '当前不显示，点击改为显示' : '当前显示，点击改为不显示',
            onClick: () => onPatch('updateColumn', { key: col.key, patch: { visible: col.visible === false } })
          }, col.visible === false ? '不显示' : '显示'),
          h('button', { className: 'pos-mini', disabled: index === 0, onClick: () => onPatch('moveColumn', { key: col.key, dir: -1 }) }, '↑'),
          h('button', { className: 'pos-mini', disabled: index === state.columns.length - 1, onClick: () => onPatch('moveColumn', { key: col.key, dir: 1 }) }, '↓'),
          col.builtin ? null : h('button', { className: 'pos-link danger', onClick: () => onPatch('deleteColumn', { key: col.key }) }, '删除')
        )),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 14 } },
          h('input', { className: 'pos-input', style: { flex: 1 }, placeholder: '自定义列名称，例如：股票代码', value: label, onChange: (e) => setLabel(e.target.value) }),
          h('button', { className: 'pos-btn primary', onClick: async () => { if (!label.trim()) return; await onPatch('addColumn', { label: label.trim() }); setLabel('') } }, '添加自定义列')
        ),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' } },
          h('button', {
            className: 'pos-mini',
            onClick: async () => {
              const res = await onPatch('syncColumnsFromPositions', {})
              const info = res && res.state && res.state.lastColumnSync
              const added = (info && info.added) || []
              setSyncMsg(added.length ? '已从「持仓」表新增 ' + added.length + ' 列：' + added.join('、') : '「持仓」表没有新字段（先在数据库持仓表里加自定义字段）')
            }
          }, '从数据库「持仓」表刷新字段'),
          syncMsg ? h('span', { className: 'pos-muted', style: { fontSize: 11 } }, syncMsg) : null),
        h('div', { style: { marginTop: 14, paddingTop: 12, borderTop: '1px solid #eef1f6' } },
          h('p', { className: 'pos-sub', style: { marginTop: 0 } }, '引用字段输出（勾选即在持仓表显示；按股票名取最新一条，日期 ≤ 今天）'),
          tradeError
            ? h('div', { className: 'pos-error' }, '读不到理论库：' + tradeError)
            : outputs.length
              ? outputs.map((item) => {
                  const col = sourceColumn(item)
                  return h('label', { key: item.key, style: { display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0' } },
                    h('input', {
                      type: 'checkbox', checked: Boolean(col),
                      onChange: async (e) => {
                        if (e.target.checked) {
                          await onPatch('addColumn', {
                            label: item.label.split(' · ').pop(),
                            desc: item.desc || '',
                            source: { kind: 'standard', standardId: item.standardId, output: item.output }
                          })
                        } else if (col) {
                          await onPatch('deleteColumn', { key: col.key })
                        }
                      }
                    }),
                    h('span', { style: { fontSize: 13 } }, item.label))
                })
              : h('div', { className: 'pos-muted', style: { fontSize: 12 } }, '字段标准里还没有带输出的字段：去理论库建一个分档/组合字段。'))
      )
    }

        /* -------------------------------------------------------- 备注弹窗 */

    function NoteModal(props) {
      const { stock, onClose, onSave } = props
      const [text, setText] = useState(stock.note || '')
      return h(Modal, { title: '备注 · ' + stock.name, onClose, maxWidth: 560 },
        h('p', { className: 'pos-sub', style: { marginTop: 0 } }, '写下接下来打算怎么操作这只股票，例如「跌破 9.5 减半仓」。备注会显示在持仓表这一行。'),
        h('textarea', {
          className: 'pos-input', style: { width: '100%', height: 120, padding: 8, lineHeight: 1.6 },
          maxLength: 500, placeholder: '例如：等回踩 9.8 附近加仓 200 股', value: text,
          onChange: (e) => setText(e.target.value)
        }),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 } },
          h('button', { className: 'pos-btn', onClick: () => onSave('') }, '清除'),
          h('button', { className: 'pos-btn', onClick: onClose }, '取消'),
          h('button', { className: 'pos-btn primary', onClick: () => onSave(text.trim()) }, '保存备注')
        )
      )
    }

    /* -------------------------------------------------------- 导入弹窗 */

    function normSide(value) {
      const raw = String(value || '').trim()
      const v = raw.toLowerCase()
      if (v === '买入' || v === '买' || v === 'b' || v === 'buy') return '买入'
      if (v === '卖出' || v === '卖' || v === 's' || v === 'sell') return '卖出'
      // 股息红利差异扣税 / 红利税 / 红利补税 / 扣税 → 红利税（增加成本）
      if (/扣税|红利税|分红税|补税|差异税|所得税/.test(raw) || v === '税' || v === 'tax') return '红利税'
      if (raw === '分红' || raw === '红利' || raw === '股息' || raw === '派息' || v === 'dividend' || /^股息红利/.test(raw)) return '分红'
      return ''
    }

    const COLUMN_ALIASES = {
      date: ['日期', 'date', '成交日期', '交易日期', '发生日期', '日期时间'],
      time: ['时间', '成交时间', '交易时间', '委托时间', '成交时刻'],
      side: ['方向', 'side', '买卖', '买卖方向', '操作', '业务名称', '交易类型', '买卖标志', '交易类别'],
      price: ['价格', 'price', '成交价', '成交价格', '均价', '单价', '成交均价'],
      qty: ['数量', 'qty', '成交量', '成交数量', '股数', '成交股数', '买卖数量', '实际数量'],
      fee: ['费用', 'fee', '手续费', '佣金', '总费用', '税费', '手续费及佣金'],
      name: ['股票', '名称', 'name', 'stock', '股票名称', '证券名称', '证券代码', '代码', '股东代码', '证券'],
      amount: ['金额', 'amount', '红利金额', '分红金额', '到账金额', '入账金额', '发生金额', '清算金额']
    }
    const COLUMN_LABELS = { date: '日期', time: '时间', side: '方向', price: '价格', qty: '数量', fee: '费用', name: '股票', amount: '金额' }

    function normHeader(value) {
      return String(value || '').toLowerCase().replace(/[\s()（）:：\-_/]/g, '')
    }

    function matchHeader(cell, key) {
      const value = normHeader(cell)
      if (!value) return false
      return COLUMN_ALIASES[key].some((alias) => value === normHeader(alias) || value.includes(normHeader(alias)))
    }

    function normalizeDate(value) {
      const v = String(value || '').trim()
      if (/^\d{5}(\.\d+)?$/.test(v)) {
        const n = Math.round(Number(v))
        if (n >= 20000 && n <= 80000) {
          const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000)
          return d.toISOString().slice(0, 10)
        }
      }
      if (/^\d{8}$/.test(v)) return v.slice(0, 4) + '-' + v.slice(4, 6) + '-' + v.slice(6, 8)
      const m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
      if (m) return m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0')
      return v || today()
    }

    function groupColor(label) {
      const colors = ['#b45309', '#7c3aed', '#0f766e', '#be123c', '#1d4ed8', '#4d7c0f']
      const num = Number(String(label || '').replace(/\D/g, ''))
      return colors[(Number.isFinite(num) ? num : 0) % colors.length]
    }

    function splitDateTime(value) {
      const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?$/.exec(String(value || '').trim())
      if (!m) return { date: normalizeDate(value), time: '' }
      return { date: m[1], time: m[2] || '' }
    }

    function parseClock(value) {
      const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value || '').trim())
      if (!m) return ''
      return String(m[1]).padStart(2, '0') + ':' + m[2] + ':' + (m[3] || '00')
    }

    function looksLikeName(cell) {
      const v = String(cell || '').trim()
      if (!v) return false
      if (Number.isFinite(Number(v))) return false
      if (normSide(v)) return false
      if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(v)) return false
      if (/^\d{5,8}$/.test(v)) return false
      return true
    }

    function parseTable(text) {
      const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
      if (!lines.length) return { header: [], rows: [], mapping: {} }
      const scanned = lines.slice(0, 6).map((line) => line.split(',').map((cell) => cell.trim()))
      const headerIndex = scanned.findIndex((cells) => cells.some((cell) => Object.keys(COLUMN_ALIASES).some((key) => matchHeader(cell, key))))
      const looksLikeHeader = headerIndex >= 0
      const first = looksLikeHeader ? scanned[headerIndex] : scanned[0]
      const header = looksLikeHeader ? first : first.map((_, i) => '第' + (i + 1) + '列')
      const body = looksLikeHeader ? lines.slice(headerIndex + 1) : lines
      let defaultName = ''
      if (looksLikeHeader) {
        for (let i = headerIndex - 1; i >= 0; i--) {
          const cells = scanned[i].filter(Boolean)
          if (cells.length === 1 && looksLikeName(cells[0])) { defaultName = cells[0]; break }
          if (cells.length > 1 && looksLikeName(cells[0])) { defaultName = cells[0]; break }
        }
      }
      const rows = body.map((line) => line.split(',').map((cell) => cell.trim()))
      const mapping = {}
      if (looksLikeHeader) {
        for (const key of Object.keys(COLUMN_ALIASES)) {
          const index = header.findIndex((cell) => matchHeader(cell, key))
          if (index >= 0 && mapping[key] === undefined) mapping[key] = index
        }
        const widest = rows.reduce((max, r) => Math.max(max, r.length), header.length)
        while (header.length < widest) header.push('第' + (header.length + 1) + '列')
        // 丢掉表头噪音行（比如 '(隐藏)'、'(-),股票' 这种列数明显不足的行）
        const kept = rows.filter((r) => r.length >= widest - 1)
        rows.length = 0
        Array.prototype.push.apply(rows, kept)
        const used = new Set(Object.values(mapping))
        if (mapping.name === undefined) {
          let best = -1
          let bestScore = 0
          for (let c = 0; c < widest; c++) {
            if (used.has(c)) continue
            const score = rows.length ? rows.filter((r) => looksLikeName(r[c])).length / rows.length : 0
            if (score > bestScore) { bestScore = score; best = c }
          }
          if (best >= 0 && bestScore >= 0.6) mapping.name = best
        }
        if (mapping.date === undefined) {
          const index = rows.length
            ? header.findIndex((_, c) => rows.filter((r) => /^\d{5,8}$/.test(String(r[c] || '').trim()) || /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(String(r[c] || '').trim())).length / rows.length >= 0.6)
            : -1
          if (index >= 0) mapping.date = index
        }
      } else {
        mapping.date = 0
        mapping.side = 1
        mapping.price = 2
        mapping.qty = 3
        const widest = rows.reduce((max, r) => Math.max(max, r.length), 4)
        if (widest === 7) { mapping.fee = 4; mapping.name = 5; mapping.amount = 6 }
        const used = new Set(Object.values(mapping))
        if (mapping.name === undefined && rows.length) {
          let best = -1
          let bestScore = 0
          for (let c = 0; c < widest; c++) {
            if (used.has(c)) continue
            const score = rows.filter((r) => looksLikeName(r[c])).length / rows.length
            if (score > bestScore) { bestScore = score; best = c }
          }
          if (best >= 0 && bestScore >= 0.6) mapping.name = best
        }
        if (mapping.fee === undefined && rows.length) {
          const unused = []
          for (let c = 0; c < widest; c++) {
            if (!used.has(c) && c !== mapping.name) unused.push(c)
          }
          let bestFee = -1
          let bestRatio = 0
          for (const c of unused) {
            const numeric = rows.filter((r) => Number.isFinite(Number(String(r[c] || '').trim())) && String(r[c] || '').trim() !== '').length
            const ratio = numeric / rows.length
            if (ratio > bestRatio) { bestRatio = ratio; bestFee = c }
          }
          if (bestFee >= 0 && bestRatio >= 0.5) mapping.fee = bestFee
        }
      }
      if (mapping.fee === undefined && rows.length) {
        const usedCols = new Set(Object.values(mapping))
        const widestCols = rows.reduce((max, r) => Math.max(max, r.length), 0)
        let bestFee = -1
        let bestRatio = 0
        for (let c = 0; c < widestCols; c++) {
          if (usedCols.has(c)) continue
          if (String(header[c] || '').includes('股票') || String(header[c] || '').includes('名称')) continue
          const numeric = rows.filter((r) => String(r[c] || '').trim() !== '' && Number.isFinite(Number(String(r[c] || '').trim()))).length
          const ratio = numeric / rows.length
          if (ratio > bestRatio) { bestRatio = ratio; bestFee = c }
        }
        if (bestFee >= 0 && bestRatio >= 0.5) mapping.fee = bestFee
      }
      return { header, rows, mapping, defaultName }
    }

    function buildRecords(table, mapping, defaults) {
      const options = defaults || {}
      const required = ['price', 'qty']
      if (required.some((key) => mapping[key] === undefined || mapping[key] < 0)) return []
      return table.rows.map((cells) => {
        const get = (key) => {
          const index = mapping[key]
          if (index === undefined || index < 0) return ''
          return cells[index] === undefined ? '' : cells[index]
        }
        let qty = Number(get('qty'))
        let side = normSide(get('side')) || (mapping.side === undefined ? (options.side || '') : '')
        if (Number.isFinite(qty) && qty < 0) { qty = Math.abs(qty); side = '卖出' }
        const price = get('price')
        const fee = get('fee')
        const dividend = side === '分红' || side === '红利税'
        let invalid = ''
        let amount = 0
        if (!side) invalid = '缺少方向'
        else if (dividend) {
          const priceNum = Number(price)
          const qtyNum = Number(get('qty'))
          const listedAmount = Number(get('amount'))
          amount = listedAmount > 0
            ? Math.abs(listedAmount)
            : (priceNum > 0 && qtyNum > 0
              ? Math.abs(priceNum * qtyNum)
              : Math.abs(Number(fee) || priceNum || qtyNum || 0))
          if (!(amount > 0)) invalid = '金额无效'
        }
        else if (!(Number(price) > 0)) invalid = '价格无效'
        else if (!(Number.isFinite(qty) && qty > 0)) invalid = '数量无效'
        const dt = splitDateTime(get('date') || options.date || today())
        const clock = dt.time || parseClock(get('time'))
        return {
          date: dt.date,
          time: clock,
          side,
          price: dividend ? 0 : price,
          qty: dividend ? 0 : (Number.isFinite(qty) ? String(qty) : get('qty')),
          fee: dividend ? '' : fee,
          amount: dividend ? amount : undefined,
          name: get('name') || (options.defaultName || ''),
          invalid
        }
      })
    }

    function parseImport(text) {
      const table = parseTable(text)
      return buildRecords(table, table.mapping)
    }

    function matchByPrice(stocks, price) {
      const p = Number(price)
      if (!(p > 0)) return ''
      const hits = stocks.filter((s) => {
        if (Number(s.price) > 0 && Math.abs(Number(s.price) - p) / p < 0.005) return true
        const last = s.records && s.records.length ? s.records[s.records.length - 1] : null
        return last && Math.abs(Number(last.price) - p) / p < 0.005
      })
      return hits.length === 1 ? hits[0].name : ''
    }

    /* -------------------------------------------------------- 数据互通 */

    function DataModal(props) {
      const { onClose, onImported } = props
      const [note, setNote] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      const exportJson = async () => {
        setBusy(true); setError('')
        try {
          const res = await fetch(API + '/export-json')
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '导出失败')
          const blob = new Blob([JSON.stringify(json.payload, null, 2)], { type: 'application/json' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = '持仓成本台-' + today() + '.json'
          a.click()
          setTimeout(() => URL.revokeObjectURL(url), 2000)
          setNote('已导出。把文件发到手机，在小程序「设置 → 导入 JSON」里选它即可。')
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy(false)
        }
      }

      const importFile = (file) => {
        if (!file) return
        const reader = new FileReader()
        reader.onload = async () => {
          setBusy(true); setError(''); setNote('')
          try {
            const payload = JSON.parse(String(reader.result || '{}'))
            const kind = payload.holdings && payload.holdings.stocks ? '小程序数据' : (payload.stocks ? '插件备份' : '未知格式')
            if (!window.confirm('将用这份' + kind + '替换当前全部持仓（会先自动备份一份到数据目录）。确定继续？')) { setBusy(false); return }
            const res = await fetch(API + '/import-json', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ data: payload })
            })
            const json = await res.json()
            if (!json.ok) throw new Error(json.error || '导入失败')
            onImported(json.state)
            setNote('导入完成：' + json.state.stocks.length + ' 只股票')
          } catch (err) {
            setError(String(err.message || err))
          } finally {
            setBusy(false)
          }
        }
        reader.readAsText(file, 'utf-8')
      }

      return h(Modal, { title: '数据互通（JSON）', onClose, maxWidth: 640 },
        h('p', { className: 'pos-sub', style: { marginTop: 0 } },
          '导出的 JSON 可以直接在小程序「持仓复盘计算器」里导入；小程序导出的 JSON 也能在这里导入。方向会自动换算（转入=买入、转出=卖出、收益=分红）。'),
        h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 } },
          h('button', { className: 'pos-btn primary', disabled: busy, onClick: exportJson }, '导出 JSON'),
          h('label', { className: 'pos-btn', style: { display: 'inline-flex', alignItems: 'center', cursor: 'pointer' } },
            '导入 JSON',
            h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' }, onChange: (e) => importFile(e.target.files && e.target.files[0]) })
          )
        ),
        note ? h('p', { className: 'pos-note' }, note) : null,
        error ? h('p', { className: 'pos-error' }, error) : null,
        h('p', { className: 'pos-note' },
          '导入前会自动把当前数据备份成 state.json.backup-<时间戳>.json，放在数据目录里；导错了可以找回。')
      )
    }

    /* -------------------------------------------------------- 图表 */

    const METRICS = [
      { key: 'cost', label: '累计成本', color: '#2457d6' },
      { key: 'cumInvest', label: '累计投入', color: '#047857' },
      { key: 'cumQty', label: '累计数量', color: '#b45309' },
      { key: 'net', label: '当次投入', color: '#6d28d9' }
    ]
    const METRIC_LABEL = (key) => {
      const found = METRICS.find((m) => m.key === key)
      return found ? found.label : (key === 'imported' ? '导入数据' : key)
    }
    const METRIC_COLOR = (key) => {
      const found = METRICS.find((m) => m.key === key)
      return found ? found.color : '#b45309'
    }
    const CHART_TYPES = [
      { key: 'line', label: '折线图' },
      { key: 'bar', label: '柱状图' },
      { key: 'area', label: '面积图' }
    ]

    function ChartSvg(props) {
      const { points, primary, primaryType, secondary, secondaryType, imported, range } = props
      const [hover, setHover] = useState(-1)
      const W = 880
      const H = 340
      const P = { l: 64, r: 64, t: 18, b: 46 }
      const slice = points.slice(range[0], range[1] + 1)
      const importedMap = new Map((imported || []).map((p) => [String(p.date), Number(p.value)]))

      if (slice.length < 2) {
        return h('div', { className: 'pos-empty', style: { padding: 32 } }, '数据不足以画图（至少需要 2 个数据点）')
      }

      const plotW = W - P.l - P.r
      const plotH = H - P.t - P.b
      const primaryVals = slice.map((r) => Number(r[primary]))
      const minP = Math.min.apply(null, primaryVals)
      const maxP = Math.max.apply(null, primaryVals)
      const spanP = maxP - minP || 1

      const hasSecondary = secondary && secondary !== 'none'
      const secVals = hasSecondary
        ? slice.map((r) => (secondary === 'imported' ? importedMap.get(String(r.date)) : Number(r[secondary])))
        : []
      const secNums = secVals.filter((v) => Number.isFinite(v))
      const minS = secNums.length ? Math.min.apply(null, secNums) : 0
      const maxS = secNums.length ? Math.max.apply(null, secNums) : 1
      const spanS = maxS - minS || 1

      // 同期大盘（对比线，统一换算成「窗口首日 = 0%」的百分比，走右侧 % 轴）
      const bench = props.benchmark || null
      const benchSliceIdx = bench && Array.isArray(bench.idx) ? bench.idx.slice(range[0], range[1] + 1) : []
      const benchOk = !!(bench && benchSliceIdx.some((v) => Number.isFinite(Number(v)) && Number(v) > 0))
      let idxPct = []
      let myPct = []
      let minB = 0
      let maxB = 1
      if (benchOk) {
        const mySlice = (bench.my || []).slice(range[0], range[1] + 1)
        const baseIdx = benchSliceIdx.find((v) => Number.isFinite(Number(v)) && Number(v) > 0)
        const baseMy = mySlice.find((v) => Number.isFinite(Number(v)))
        idxPct = benchSliceIdx.map((v) => (Number.isFinite(Number(v)) && baseIdx ? (Number(v) / Number(baseIdx) - 1) * 100 : null))
        myPct = mySlice.map((v) => (Number.isFinite(Number(v)) && Number.isFinite(Number(baseMy)) ? Number(v) - Number(baseMy) : null))
        const vals = idxPct.concat(myPct).filter((v) => Number.isFinite(v))
        if (vals.length) { minB = Math.min.apply(null, vals.concat([0])); maxB = Math.max.apply(null, vals.concat([0])) }
        if (maxB === minB) maxB = minB + 1
      }
      const yB = (v) => H - P.b - (plotH * (Number(v) - minB)) / (maxB - minB)
      const idxLast = idxPct.filter((v) => Number.isFinite(v)).slice(-1)[0]
      const idxColor = Number.isFinite(idxLast) && idxLast >= 0 ? '#d64545' : '#16a34a'
      const drawPct = (vals, color, key, dash) => {
        const pts = vals.map((v, i) => (Number.isFinite(v) ? [x(i), yB(v)] : null)).filter(Boolean)
        if (!pts.length) return null
        const line = pts.map((pt, i) => (i === 0 ? 'M' : 'L') + pt[0].toFixed(1) + ' ' + pt[1].toFixed(1)).join(' ')
        return h('g', { key }, h('path', { d: line, fill: 'none', stroke: color, strokeWidth: 1.6, strokeDasharray: dash || undefined }))
      }

      const x = (i) => P.l + (plotW * i) / (slice.length - 1)
      const yP = (v) => H - P.b - (plotH * (Number(v) - minP)) / spanP
      const yS = (v) => H - P.b - (plotH * (Number(v) - minS)) / spanS

      const grid = [0, 0.25, 0.5, 0.75, 1].map((ratio) => h('line', {
        key: 'g' + ratio, x1: P.l, y1: P.t + plotH * ratio, x2: W - P.r, y2: P.t + plotH * ratio, stroke: '#eef1f6'
      }))

      const labelIdx = [0, Math.floor((slice.length - 1) / 2), slice.length - 1]
      const xLabels = labelIdx.map((i) => h('text', {
        key: 'x' + i, x: x(i), y: H - P.b + 18, textAnchor: 'middle', fontSize: 11, fill: '#667085'
      }, slice[i].date))

      const draw = (vals, type, color, yFn, key) => {
        const pts = vals.map((v, i) => (Number.isFinite(v) ? [x(i), yFn(v)] : null)).filter(Boolean)
        if (!pts.length) return null
        if (type === 'bar') {
          const barW = Math.max(2, (plotW / slice.length) * 0.5)
          return h('g', { key }, vals.map((v, i) => (Number.isFinite(v) ? h('rect', {
            key: i, x: x(i) - barW / 2, y: yFn(v), width: barW, height: Math.max(1, H - P.b - yFn(v)), fill: color, opacity: 0.8
          }) : null)))
        }
        const line = pts.map((pt, i) => (i === 0 ? 'M' : 'L') + pt[0].toFixed(1) + ' ' + pt[1].toFixed(1)).join(' ')
        const area = type === 'area'
          ? h('path', { key: key + 'a', d: line + ' L ' + pts[pts.length - 1][0].toFixed(1) + ' ' + (H - P.b) + ' L ' + pts[0][0].toFixed(1) + ' ' + (H - P.b) + ' Z', fill: color, opacity: 0.12 })
          : null
        return h('g', { key },
          area,
          h('path', { d: line, fill: 'none', stroke: color, strokeWidth: 2 }),
          pts.map((pt, i) => h('circle', { key: i, cx: pt[0], cy: pt[1], r: 2.6, fill: color })))
      }

      const onMove = (e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        const px = ((e.clientX - rect.left) / rect.width) * W
        const raw = ((px - P.l) / plotW) * (slice.length - 1)
        const idx = Math.max(0, Math.min(slice.length - 1, Math.round(raw)))
        setHover(idx)
      }

      const hoverRow = hover >= 0 ? slice[hover] : null
      const tipW = 200
      const tipX = hoverRow ? Math.max(P.l, Math.min(W - P.r - tipW, x(hover) - tipW / 2)) : 0
      const tipLines = hoverRow
        ? [
            hoverRow.date,
            METRIC_LABEL(primary) + '：' + Number(hoverRow[primary]).toFixed(2),
            hasSecondary && Number.isFinite(secVals[hover])
              ? (secondary === 'imported' ? '对比数据' : METRIC_LABEL(secondary)) + '：' + Number(secVals[hover]).toFixed(2)
              : '',
            benchOk && Number.isFinite(myPct[hover]) && Number.isFinite(idxPct[hover])
              ? '我的收益 ' + (myPct[hover] >= 0 ? '+' : '') + myPct[hover].toFixed(2) + '% ｜ ' + (bench.name || '大盘') + ' ' + (idxPct[hover] >= 0 ? '+' : '') + idxPct[hover].toFixed(2) + '%'
              : ''
          ].filter(Boolean)
        : []

      return h('svg', {
        viewBox: '0 0 ' + W + ' ' + H, width: '100%', style: { maxWidth: W, display: 'block' },
        onMouseMove: onMove, onMouseLeave: () => setHover(-1)
      },
        grid,
        h('line', { x1: P.l, y1: P.t, x2: P.l, y2: H - P.b, stroke: '#dde3ee' }),
        h('line', { x1: W - P.r, y1: P.t, x2: W - P.r, y2: H - P.b, stroke: '#dde3ee' }),
        h('line', { x1: P.l, y1: H - P.b, x2: W - P.r, y2: H - P.b, stroke: '#dde3ee' }),
        h('text', { x: P.l - 8, y: P.t + 10, textAnchor: 'end', fontSize: 10, fill: '#98a2b3' }, maxP.toFixed(2)),
        h('text', { x: P.l - 8, y: H - P.b, textAnchor: 'end', fontSize: 10, fill: '#98a2b3' }, minP.toFixed(2)),
        hasSecondary ? h('text', { x: W - P.r + 8, y: P.t + 10, fontSize: 10, fill: '#98a2b3' }, maxS.toFixed(2)) : null,
        hasSecondary ? h('text', { x: W - P.r + 8, y: H - P.b, fontSize: 10, fill: '#98a2b3' }, minS.toFixed(2)) : null,
        xLabels,
        draw(primaryVals, primaryType, METRIC_COLOR(primary), yP, 'primary'),
        hasSecondary ? draw(secVals, secondaryType, METRIC_COLOR(secondary), yS, 'secondary') : null,
        benchOk ? drawPct(idxPct, idxColor, 'bench-idx', '5 3') : null,
        benchOk ? drawPct(myPct, '#2457d6', 'bench-my') : null,
        benchOk ? h('text', { x: W - P.r + 8, y: yB(maxB) + 4, fontSize: 10, fill: idxColor }, (maxB >= 0 ? '+' : '') + maxB.toFixed(1) + '%') : null,
        benchOk ? h('text', { x: W - P.r + 8, y: yB(0) + 4, fontSize: 10, fill: '#98a2b3' }, '0%') : null,
        benchOk ? h('text', { x: W - P.r + 8, y: yB(minB) + 4, fontSize: 10, fill: idxColor }, (minB >= 0 ? '+' : '') + minB.toFixed(1) + '%') : null,
        benchOk ? h('text', { x: P.l + 6, y: P.t + 12, fontSize: 11, fill: idxColor },
          '同期 ' + (bench.name || '大盘') + ' ' + (Number.isFinite(idxLast) ? (idxLast >= 0 ? '+' : '') + idxLast.toFixed(2) + '%' : '—')
          + (Number.isFinite(myPct.filter((v) => Number.isFinite(v)).slice(-1)[0]) ? ' ｜ 我的收益 ' + (myPct.filter((v) => Number.isFinite(v)).slice(-1)[0] >= 0 ? '+' : '') + myPct.filter((v) => Number.isFinite(v)).slice(-1)[0].toFixed(2) + '%' : '')) : null,
        hoverRow ? h('line', { x1: x(hover), y1: P.t, x2: x(hover), y2: H - P.b, stroke: '#c7d2e5', strokeDasharray: '4 3' }) : null,
        hoverRow ? h('g', null,
          h('rect', { x: tipX, y: 6, width: tipW, height: 16 * tipLines.length + 12, rx: 6, fill: '#1f2937', opacity: 0.92 }),
          tipLines.map((line, i) => h('text', {
            key: i, x: tipX + 10, y: 6 + 18 + i * 16, fontSize: 12, fill: '#fff'
          }, line))
        ) : null
      )
    }

    function TimelineRange(props) {
      const { points, primary, range, onChange } = props
      const n = points.length
      const trackRef = useRef(null)
      const [drag, setDrag] = useState(null)
      const pct = (i) => (n <= 1 ? 0 : (i / (n - 1)) * 100)
      const indexAt = (clientX) => {
        const rect = trackRef.current ? trackRef.current.getBoundingClientRect() : null
        if (!rect || rect.width === 0) return 0
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
        return Math.round(ratio * (n - 1))
      }

      useEffect(() => {
        if (!drag) return undefined
        const move = (e) => {
          const idx = indexAt(e.clientX)
          const start = range[0]
          const finish = range[1]
          if (drag.mode === 'start') onChange([Math.min(idx, finish - 1), finish])
          else if (drag.mode === 'end') onChange([start, Math.max(idx, start + 1)])
          else {
            const delta = idx - drag.startIndex
            let ns = drag.startRange[0] + delta
            let nf = drag.startRange[1] + delta
            if (ns < 0) { nf -= ns; ns = 0 }
            if (nf > n - 1) { ns -= nf - (n - 1); nf = n - 1 }
            onChange([Math.max(0, ns), Math.min(n - 1, nf)])
          }
        }
        const up = () => setDrag(null)
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
        return () => {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
        }
      }, [drag, range, n])

      if (n < 2) return null
      const left = pct(range[0])
      const right = pct(range[1])
      const vals = points.map((r) => Number(r[primary]))
      const minV = Math.min.apply(null, vals)
      const maxV = Math.max.apply(null, vals)
      const span = maxV - minV || 1
      const spark = vals.map((v, i) => (i === 0 ? 'M' : 'L') + (i / (n - 1) * 1000).toFixed(1) + ' ' + (60 - ((v - minV) / span) * 54).toFixed(1)).join(' ')

      return h('div', { className: 'pos-timeline' },
        h('div', { className: 'pos-timeline-track', ref: trackRef },
          h('svg', { viewBox: '0 0 1000 64', preserveAspectRatio: 'none', className: 'pos-timeline-spark' },
            h('path', { d: spark, fill: 'none', stroke: '#c7d2e5', strokeWidth: 1 })),
          h('div', {
            className: 'pos-timeline-window',
            style: { left: left + '%', width: Math.max(0.5, right - left) + '%' },
            onMouseDown: (e) => {
              if (e.target.dataset.edge) return
              e.preventDefault()
              setDrag({ mode: 'move', startIndex: indexAt(e.clientX), startRange: [range[0], range[1]] })
            }
          },
            h('span', {
              className: 'pos-window-edge left', 'data-edge': 'start',
              onMouseDown: (e) => { e.preventDefault(); e.stopPropagation(); setDrag({ mode: 'start' }) }
            }),
            h('span', {
              className: 'pos-window-edge right', 'data-edge': 'end',
              onMouseDown: (e) => { e.preventDefault(); e.stopPropagation(); setDrag({ mode: 'end' }) }
            })
          )
        ),
        h('div', { className: 'pos-timeline-labels' },
          h('span', null, points[range[0]] ? points[range[0]].date : ''),
          h('span', { className: 'pos-muted' }, '拖动框左右移动 · 拖两侧改宽度 · 共 ' + (range[1] - range[0] + 1) + ' 条'),
          h('span', null, points[range[1]] ? points[range[1]].date : ''))
      )
    }

    function expandWorkdays(points) {
      if (!points.length) return []
      const map = new Map(points.map((p) => [p.date, p]))
      const start = new Date(points[0].date + 'T00:00:00Z')
      const end = new Date(points[points.length - 1].date + 'T00:00:00Z')
      const out = []
      let last = null
      for (let d = new Date(start.getTime()); d.getTime() <= end.getTime(); d.setUTCDate(d.getUTCDate() + 1)) {
        const day = d.getUTCDay()
        if (day === 0 || day === 6) continue
        const key = d.toISOString().slice(0, 10)
        if (map.has(key)) {
          last = map.get(key)
          out.push(last)
        } else if (last) {
          out.push(Object.assign({}, last, { date: key, filled: true }))
        }
      }
      return out
    }

    function ChartModal(props) {
      const { stock, state, onClose, onPatch } = props
      const saved = (state.charts && state.charts[stock.name]) || {}
      const [primary, setPrimary] = useState(saved.primary || 'cost')
      const [primaryType, setPrimaryType] = useState(saved.primaryType || 'line')
      const [secondary, setSecondary] = useState(saved.secondary || 'none')
      const [secondaryType, setSecondaryType] = useState(saved.secondaryType || 'bar')
      const [imported, setImported] = useState([])
      const [importText, setImportText] = useState('')
      const [note, setNote] = useState('')

      const [benchOn, setBenchOn] = useState(true)
      const [benchIndex, setBenchIndex] = useState('000300')
      const [bench, setBench] = useState(null)
      const [benchErr, setBenchErr] = useState('')
      const [windowSize, setWindowSize] = useState(saved.windowSize || 30)
      const [windowText, setWindowText] = useState(String(saved.windowSize || 30))
      const commitWindow = (raw) => {
        const v = Math.max(5, Math.min(200, Math.round(Number(raw) || 30)))
        setWindowSize(v)
        setWindowText(String(v))
      }
      const [workdays, setWorkdays] = useState(saved.workdays === true)
      const source = stock.rawRecords || stock.records || []
      const all = calcRecords(source, stock.category)
      const points = all.filter((r) => !r.excluded)
      const displayPoints = workdays ? expandWorkdays(points) : points
      const [range, setRange] = useState(() => {
        const n = points.length
        const size = Math.min(n, 30)
        return [Math.max(0, n - size), Math.max(0, n - 1)]
      })

      useEffect(() => {
        const n = displayPoints.length
        const size = Math.min(n, windowSize)
        setRange([Math.max(0, n - size), Math.max(0, n - 1)])
      }, [workdays, windowSize, displayPoints.length])

      const stockCode = String((stock && stock.code) || (((state && state.stocks) || []).find((x) => x.name === stock.name) || {}).code || '').replace(/\D/g, '')

      useEffect(() => {
        if (!benchOn || !stockCode || !displayPoints.length) { setBench(null); setBenchErr(''); return }
        let alive = true
        setBenchErr('')
        fetch('/theory/action', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'getChartBenchmark', payload: { stockCode, indexCode: benchIndex, dates: displayPoints.map((p) => p.date) } })
        })
          .then((res) => res.json())
          .then((json) => {
            if (!alive) return
            const lb = json && json.ok && json.theory && json.theory.lastBenchmark
            if (lb) setBench(lb)
            else { setBench(null); setBenchErr((json && json.error) || '没取到大盘行情') }
          })
          .catch(() => { if (alive) { setBench(null); setBenchErr('联网取大盘行情失败') } })
        return () => { alive = false }
      }, [benchOn, benchIndex, stockCode, displayPoints.length, stock.name])

      const benchSeries = (() => {
        if (!bench || !Array.isArray(bench.indexCloses) || !bench.indexCloses.length) return null
        // B 口径：截至当日的 (已实现 + 浮盈) ÷ 累计买入投入
        const byDate = new Map()
        let realized = 0
        let grossBuy = 0
        let qty = 0
        let invest = 0
        for (const r of all) {
          if (r.side === '买入') { qty += r.qty; invest += r.net; grossBuy += r.net }
          else if (r.side === '卖出') {
            const before = qty > 0 ? invest / qty : 0
            realized += (r.price - before) * r.qty - r.fee
            qty -= r.qty
            invest -= r.net
          } else { invest += r.net }
          byDate.set(r.date, { realized, qty, invest, grossBuy })
        }
        const keys = Array.from(byDate.keys()).sort()
        let ptr = -1
        const my = []
        for (let i = 0; i < displayPoints.length; i += 1) {
          const d = displayPoints[i].date
          while (ptr + 1 < keys.length && keys[ptr + 1] <= d) ptr += 1
          const cur = ptr >= 0 ? byDate.get(keys[ptr]) : { realized: 0, qty: 0, invest: 0, grossBuy: 0 }
          const close = Number(bench.stockCloses[i])
          if (!Number.isFinite(close) || cur.grossBuy <= 0) { my.push(null); continue }
          my.push(((cur.realized + (close * cur.qty - cur.invest)) / cur.grossBuy) * 100)
        }
        return { name: bench.indexName || '沪深300', my, idx: bench.indexCloses }
      })()

            const parseImported = () => {
        const list = String(importText || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
          const cells = line.split(/[,\s]+/).filter(Boolean)
          return { date: cells[0], value: Number(cells[1]) }
        }).filter((p) => /^\d{4}-\d{2}-\d{2}/.test(p.date) && Number.isFinite(p.value))
        setImported(list)
        setNote(list.length ? '对比数据 ' + list.length + ' 个点，按日期取重合部分' : '没有解析到对比数据，格式：日期,数值')
      }

      const start = Math.min(range[0], range[1])
      const finish = Math.max(range[0], range[1])
      const typeSelect = (value, onChange) => h('select', { className: 'pos-select', value, onChange: (e) => onChange(e.target.value) },
        CHART_TYPES.map((t) => h('option', { key: t.key, value: t.key }, t.label)))

      return h(Modal, { title: stock.name + ' · 图表', onClose, maxWidth: 940 },
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '主指标'),
          h('select', { className: 'pos-select', value: primary, onChange: (e) => setPrimary(e.target.value) },
            METRICS.map((m) => h('option', { key: m.key, value: m.key }, m.label))),
          typeSelect(primaryType, setPrimaryType),
          h('span', { className: 'pos-muted', style: { fontSize: 12, marginLeft: 8 } }, '副指标'),
          h('select', { className: 'pos-select', value: secondary, onChange: (e) => setSecondary(e.target.value) },
            h('option', { value: 'none' }, '不显示'),
            METRICS.filter((m) => m.key !== primary).map((m) => h('option', { key: m.key, value: m.key }, m.label)),
            h('option', { value: 'imported' }, '导入数据')),
          typeSelect(secondaryType, setSecondaryType),
          h('span', { className: 'pos-muted', style: { fontSize: 12, marginLeft: 8 } }, '一屏'),
          h('input', {
            type: 'number', className: 'pos-input num', style: { width: 64 },
            value: windowText,
            onChange: (e) => setWindowText(e.target.value),
            onBlur: () => commitWindow(windowText),
            onKeyDown: (e) => { if (e.key === 'Enter') commitWindow(windowText) }
          }),
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '条'),
          h('button', {
            className: 'pos-mini' + (workdays ? ' on' : ''),
            onClick: () => setWorkdays(!workdays),
            title: '按工作日展开，没有记录的工作日沿用前一天'
          }, '全工作日展示'),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, marginLeft: 8 } },
            h('input', { type: 'checkbox', checked: benchOn, onChange: (e) => setBenchOn(e.target.checked) }),
            h('span', { className: 'pos-muted' }, '同期大盘')),
          benchOn
            ? h('select', { className: 'pos-select', value: benchIndex, onChange: (e) => setBenchIndex(e.target.value) },
                [['000300', '沪深300'], ['000001', '上证指数'], ['399001', '深证成指'], ['399006', '创业板指'], ['000905', '中证500']]
                  .map(([code, name]) => h('option', { key: code, value: code }, name)))
            : null,
          benchErr ? h('span', { style: { fontSize: 11, color: '#b42318' } }, benchErr) : null
        ),

        secondary === 'imported'
          ? h('div', { style: { marginBottom: 8 } },
              h('textarea', {
                className: 'pos-input', style: { width: '100%', height: 64, padding: 8 },
                placeholder: '每行：日期,数值\n2027-01-05,3200.5',
                value: importText, onChange: (e) => setImportText(e.target.value)
              }),
              h('div', { style: { display: 'flex', gap: 8, marginTop: 4 } },
                h('button', { className: 'pos-mini', onClick: parseImported }, '解析对比数据'),
                h('span', { className: 'pos-muted', style: { fontSize: 12 } }, note))
            )
          : null,

        h('div', { style: { display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', margin: '2px 0 6px', fontSize: 12, color: '#475467' } },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
            h('span', { style: { width: 10, height: 10, borderRadius: 5, background: METRIC_COLOR(primary), display: 'inline-block' } }),
            METRIC_LABEL(primary)),
          secondary !== 'none'
            ? h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
                h('span', { style: { width: 10, height: 10, borderRadius: 5, background: METRIC_COLOR(secondary), display: 'inline-block' } }),
                METRIC_LABEL(secondary))
            : null,
          benchOn && benchSeries && Array.isArray(benchSeries.idx) && benchSeries.idx.length
            ? [
                h('span', { key: 'bl1', style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
                  h('span', { style: { width: 18, borderTop: '2px dashed #d64545', display: 'inline-block' } }),
                  '同期大盘涨跌（%，涨红跌绿）'),
                h('span', { key: 'bl2', style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
                  h('span', { style: { width: 18, borderTop: '2px solid #2457d6', display: 'inline-block' } }),
                  '我的累计收益（%）')
              ]
            : null
        ),

        h(ChartSvg, { points: displayPoints, primary, primaryType, secondary, secondaryType, imported, range: [start, finish], benchmark: benchSeries }),
        h(TimelineRange, { points: displayPoints, primary, range: [start, finish], onChange: setRange }),

        h('p', { className: 'pos-note' }, '勾选「未计入图表」的记录只从图上隐藏，累计值仍按全部记录计算。同期大盘：红/绿虚线 = 该指数区间涨跌（涨红跌绿，右侧 % 轴），蓝线 = 我的累计收益（(已实现+浮盈)÷累计买入投入），两条都从窗口首日 0% 起算。'),

        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
          h('button', { className: 'pos-btn', onClick: onClose }, '关闭'),
          h('button', { className: 'pos-btn primary', onClick: async () => {
            await onPatch('setChart', { name: stock.name, chart: { primary, primaryType, secondary, secondaryType, windowSize, workdays } })
            setNote('图表配置已保存')
          } }, '保存配置')
        )
      )
    }

    /* -------------------------------------------------------- 统一录入 */

    function EntryPanel(props) {
      const { stocks, state, seed, onClose, onImport, onPatch } = props
      const [text, setText] = useState('')
      const textRef = useRef('')
      textRef.current = text
      const [rows, setRows] = useState([])
      const [note, setNote] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [importBusy, setImportBusy] = useState(false)
      const [hot, setHot] = useState(false)
      const [table, setTable] = useState({ header: [], rows: [], mapping: {} })
      const [defaultSide, setDefaultSide] = useState('买入')
      const [mapping, setMapping] = useState({})
      const [showMap, setShowMap] = useState(false)
      const [showVision, setShowVision] = useState(false)
      const vision = state.vision || {}
      const [vdraft, setVdraft] = useState({ baseUrl: vision.baseUrl || '', apiKey: vision.apiKey || '', model: vision.model || '' })
      const configured = !!(vision.apiKey && vision.baseUrl && vision.model)
      const enabled = vision.enabled === true && props.netAllowed !== false

      const timeKeyOf = (value) => {
        const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(value || '').trim())
        return m ? m[1].padStart(2, '0') + ':' + m[2] + ':' + (m[3] || '00') : ''
      }
      const applyTable = (table, useMapping) => {
        const mapping = useMapping || {}
        const known = new Set(stocks.map((s) => s.name))
        const existingKeys = new Map()
        stocks.forEach((s) => {
          const set = new Set()
          ;(s.records || []).forEach((r) => {
            set.add([String(r.date), timeKeyOf(r.time), String(r.side), Number(r.price) || 0, Number(r.qty) || 0, Number(r.amount) || 0].join('|'))
          })
          existingKeys.set(s.name, set)
        })
        let last = ''
        const filled = buildRecords(table, mapping, { side: defaultSide, date: today(), defaultName: table.defaultName || '' }).map((r) => {
          if (r.name) { last = r.name; return r }
          if (last) return Object.assign({}, r, { name: last, inherited: true })
          return r
        })
        const seenBatch = new Map()
        const parsed = filled.map((r) => {
          const base = r.name
            ? Object.assign({}, r, { auto: false, isNew: !known.has(r.name) && !r.inherited })
            : Object.assign({}, r, { auto: !!matchByPrice(stocks, r.price), isNew: false })
          const key = [
            String(base.date), timeKeyOf(base.time), String(base.side),
            Number(base.price) || 0, Number(base.qty) || 0, Number(base.amount) || 0
          ].join('|')
          let duplicate = false
          if (base.name) {
            const exist = existingKeys.get(base.name)
            let batchSet = seenBatch.get(base.name)
            if (!batchSet) { batchSet = new Set(); seenBatch.set(base.name, batchSet) }
            duplicate = !!(exist && exist.has(key)) || batchSet.has(key)
            if (!duplicate) batchSet.add(key)
          }
          return Object.assign({}, base, { duplicate })
        })
        const autoCount = parsed.filter((r) => r.auto).length
        setRows(parsed)
        const newCount = parsed.filter((r) => r.isNew).length
        const dupCount = parsed.filter((r) => r.duplicate).length
        const invalidCount = parsed.filter((r) => r.invalid).length
        const allDup = parsed.length > 0 && dupCount === parsed.length
        if (!parsed.length) {
          setNote('没有解析到有效行：文件里一行数据都没有，或列映射没对上（点「列映射」手动指定）')
        } else {
          setNote('解析到 ' + parsed.length + ' 条'
            + (autoCount ? '，' + autoCount + ' 条没写股票名、已按价格匹配' : '')
            + (newCount ? '，' + newCount + ' 条是新股票（导入后自动新建，归入「未分组」）' : '')
            + (dupCount ? '，' + dupCount + ' 条重复（日期+时间+方向+价格/金额+数量完全一致，含同批次内重复），导入时会跳过' : '')
            + (invalidCount ? '，' + invalidCount + ' 条无法解析（见红色行，导入时会跳过）' : '')
            + '，请核对后再导入')
          if (allDup) setError('这一批和已有记录完全重复，可能是重复导入同一个文件，请确认后再操作。')
          else setError('')
        }
      }

      const askModel = async (tbl, baseMapping) => {
        if (!tbl || !Array.isArray(tbl.header) || tbl.header.length === 0) {
          setNote('没有可识别的表头（文件可能是空的，或第一行不是标题）')
          return
        }
        try {
          setBusy(true)
          setNote('正在让模型识别表头…')
          const res = await fetch(API + '/map-columns', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ header: tbl.header, sample: tbl.rows.slice(0, 3) })
          })
          const json = await res.json()
          if (!json.ok) { setNote('模型识别失败：' + (json.error || '未知原因')); return }
          const merged = Object.assign({}, baseMapping, json.mapping)
          setMapping(merged)
          applyTable(tbl, merged)
          setNote('模型已识别表头并填入映射，请核对')
        } catch (err) {
          setNote('模型识别失败：' + String(err.message || err))
        } finally {
          setBusy(false)
        }
      }

      const parse = (raw) => {
        const table = parseTable(raw)
        setTable(table)
        setMapping(table.mapping)
        const missing = ['date', 'side', 'price', 'qty'].filter((key) => table.mapping[key] === undefined)
        if (missing.length) {
          setRows([])
          setShowMap(true)
          if (enabled) {
            askModel(table, table.mapping)
          } else {
            setNote('识别到 ' + table.header.length + ' 列，但缺少：' + missing.map((k) => COLUMN_LABELS[k]).join('、') + '。请手动指定，或打开「联网智能识别」让模型识别。')
          }
          return
        }
        applyTable(table, table.mapping)
      }

      const fileToDataUrl = (file) => new Promise((resolvePromise, rejectPromise) => {
        const reader = new FileReader()
        reader.onload = () => resolvePromise(String(reader.result || ''))
        reader.onerror = rejectPromise
        reader.readAsDataURL(file)
      })

      const shrinkImage = (file) => new Promise((resolvePromise) => {
        try {
          const img = new Image()
          const url = URL.createObjectURL(file)
          img.onload = () => {
            const max = 1800
            const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1))
            const canvas = document.createElement('canvas')
            canvas.width = Math.max(1, Math.round((img.width || 1) * scale))
            canvas.height = Math.max(1, Math.round((img.height || 1) * scale))
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
            URL.revokeObjectURL(url)
            resolvePromise(canvas.toDataURL('image/jpeg', 0.9))
          }
          img.onerror = () => { URL.revokeObjectURL(url); resolvePromise(null) }
          img.src = url
        } catch {
          resolvePromise(null)
        }
      })

      const readText = (file) => new Promise((resolvePromise, rejectPromise) => {
        const reader = new FileReader()
        reader.onload = () => resolvePromise(String(reader.result || ''))
        reader.onerror = rejectPromise
        reader.readAsText(file, 'utf-8')
      })

      const recognizeRows = async (file) => {
        if (!enabled) {
          throw new Error('截图识别需要联网：请先打开上面的「联网智能识别」开关' + (configured ? '' : '（默认用当前 Harness 模型，识别失败可在下方指定接口）'))
        }
        const dataUrl = (await shrinkImage(file)) || (await fileToDataUrl(file))
        const res = await fetch(API + '/recognize', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image: dataUrl })
        })
        const json = await res.json()
        if (!json.ok) throw new Error(json.error || '识别失败')
        return Array.isArray(json.rows) ? json.rows : []
      }
      const rowsToRaw = (list) => list.map((r) => {
        const when = r.time ? ((r.date || today()) + ' ' + r.time) : (r.date || '')
        return [when, r.side || '', r.price || '', r.qty || '', '', r.name || '', r.amount || ''].join(',')
      }).join('\n')
      const recognizeMany = async (files) => {
        const images = files.filter(Boolean)
        if (!images.length) return
        if (!enabled) {
          setError('截图识别需要联网：请先打开上面的「联网智能识别」开关')
          return
        }
        setBusy(true); setError('')
        const chunks = []
        const errs = []
        let okCount = 0
        try {
          for (let idx = 0; idx < images.length; idx++) {
            if (images.length > 1) setNote('正在识别第 ' + (idx + 1) + ' / ' + images.length + ' 张…')
            try {
              const list = await recognizeRows(images[idx])
              if (!list.length) { errs.push('第 ' + (idx + 1) + ' 张没有识别出记录'); continue }
              chunks.push(rowsToRaw(list))
              okCount++
            } catch (err) {
              errs.push('第 ' + (idx + 1) + ' 张：' + String(err.message || err))
            }
          }
          const raw = chunks.join('\n')
          if (!raw) {
            setNote('都没有识别出成交记录。' + errs.join('；'))
            return
          }
          const baseText = String(textRef.current || '').trim()
          const combined = baseText ? baseText + '\n' + raw : raw
          setText(combined)
          parse(combined)
          setNote('共 ' + images.length + ' 张图片：成功 ' + okCount + ' 张，已追加到预览（上方文本与下方行会一起重新解析）'
            + (errs.length ? '（' + errs.join('；') + '）' : ''))
        } finally {
          setBusy(false)
        }
      }
      const recognize = async (file) => recognizeMany([file])

      const readXlsx = async (file) => {
        setBusy(true); setError('')
        try {
          const dataUrl = await fileToDataUrl(file)
          const base64 = dataUrl.split(',')[1] || ''
          const res = await fetch(API + '/parse-xlsx', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: base64 })
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || 'Excel 解析失败')
          const raw = (json.lines || []).join('\n')
          setText(raw)
          parse(raw)
          setNote('Excel 已转成文本预览（' + (json.lines || []).length + ' 行）')
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy(false)
        }
      }

      const ingestMany = async (files) => {
        const arr = Array.from(files || []).filter(Boolean)
        if (!arr.length) return
        setError('')
        const images = arr.filter((f) => String(f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(String(f.name || '')))
        if (images.length) return recognizeMany(images)
        return ingest(arr[0])
      }
      const ingest = async (file) => {
        if (!file) return
        setError('')
        if (String(file.type || '').startsWith('image/')) return recognize(file)
        if (/\.xlsx$/i.test(file.name)) return readXlsx(file)
        if (/\.xls$/i.test(file.name)) { setError('旧版 .xls 不支持，请另存为 .xlsx 或 .csv'); return }
        try {
          const raw = await readText(file)
          setText(raw)
          parse(raw)
        } catch (err) {
          setError(String(err.message || err))
        }
      }

      useEffect(() => {
        if (!seed) return
        if (seed.kind === 'text') { setText(seed.value); parse(seed.value) }
        else if (seed.file) ingest(seed.file)
      }, [])

      useEffect(() => {
        const onPaste = (e) => {
          const items = Array.from((e.clipboardData && e.clipboardData.items) || [])
          const imgs = items.filter((i) => i.type && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter(Boolean)
          if (!imgs.length) return
          e.preventDefault()
          ingestMany(imgs)
        }
        window.addEventListener('paste', onPaste)
        return () => window.removeEventListener('paste', onPaste)
      }, [enabled, configured, stocks])

      const setRow = (i, patch) => setRows((prev) => prev.map((r, idx) => (idx === i ? Object.assign({}, r, patch) : r)))
      const unmatched = rows.filter((r) => !r.invalid && !r.name).length
      const [batchOnlyUnmatched, setBatchOnlyUnmatched] = useState(true)
      const knownNames = new Set(stocks.map((s) => s.name))
      const [newStock, setNewStock] = useState(null)
      const [newStockName, setNewStockName] = useState('')
      const applyBatchName = (name) => {
        setRows((prev) => prev.map((r) => (
          batchOnlyUnmatched && r.name ? r : Object.assign({}, r, { name, isNew: !knownNames.has(name), auto: false })
        )))
      }
      const assignRow = (i, value) => {
        if (value === '__new__' || value === '__new2__') {
          setNewStock({ mode: 'row', index: i })
          setNewStockName('')
          return
        }
        setRow(i, { name: value, isNew: !knownNames.has(value), auto: false })
      }
      const batchAssign = (value) => {
        if (value === '__new__' || value === '__new2__') {
          setNewStock({ mode: 'batch' })
          setNewStockName('')
          return
        }
        applyBatchName(value)
      }
      const confirmNewStock = () => {
        const name = newStockName.trim()
        if (!name) return
        if (newStock && newStock.mode === 'batch') applyBatchName(name)
        else if (newStock) setRow(newStock.index, { name, isNew: !knownNames.has(name), auto: false })
        setNewStock(null)
        setNewStockName('')
      }

      const [tab, setTab] = useState('input')
      const todayStr = today()
      const todayRows = []
      ;(state.stocks || []).forEach((stock) => {
        ;(stock.records || []).forEach((r) => { if (r.date === todayStr) todayRows.push({ stock: stock.name, r }) })
      })
      const todayCount = todayRows.length
      const todayView = h('div', null,
        h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 8 } },
          '今天（' + todayStr + '）共 ' + todayCount + ' 条记录，只读。'),
        todayCount === 0
          ? h('div', { className: 'pos-empty', style: { padding: 24 } }, '今天还没有记录')
          : h('table', { className: 'pos-list' },
              h('thead', null, h('tr', null, ['股票', '方向', '价格/金额', '数量', '费用', '类型'].map((t, i) => h('th', { key: i }, t)))),
              h('tbody', null, todayRows.map(({ stock, r }, i) => h('tr', { key: i },
                h('td', null, stock),
                h('td', null, r.side),
                h('td', null, (r.side === '分红' || r.side === '红利税') ? Number(r.amount || 0).toFixed(2) : fmtPrice(r.price)),
                h('td', null, (r.side === '分红' || r.side === '红利税') ? '—' : r.qty),
                h('td', null, r.feeOverride != null ? Number(r.feeOverride).toFixed(2) : '—'),
                h('td', null, '实际成交')
              )))
            )
      )
      const requestClose = () => {
        if (rows.length && !window.confirm('还有 ' + rows.length + ' 条没有导入，确定关闭？')) return
        onClose()
      }
      return h(Modal, { title: '录入成交', onClose: requestClose, maxWidth: 900 },
        h('div', { style: { display: 'flex', gap: 6, marginBottom: 8 } },
          h('button', { className: 'pos-mini' + (tab === 'input' ? ' on' : ''), onClick: () => setTab('input') }, '录入'),
          h('button', { className: 'pos-mini' + (tab === 'today' ? ' on' : ''), onClick: () => setTab('today') }, '今日记录 ' + todayCount)),
        tab === 'today' ? todayView : null,
        h('div', { style: { display: tab === 'input' ? 'block' : 'none' } },
        h('div', { className: 'pos-netrow' },
          h('button', {
            className: 'pos-switch' + (enabled ? ' on' : ''),
            title: props.netAllowed === false ? '持仓页联网已在「联网设置」里关闭' : (enabled ? '点击关闭联网识别' : '点击开启联网识别'),
            onClick: async () => {
              setError('')
              if (props.netAllowed === false) {
                setNote('持仓页联网已在「联网设置」里关闭：去理论页右上角打开后再用')
                return
              }
              await onPatch('setVision', Object.assign({}, vdraft, { enabled: !enabled }))
              setNote(!enabled ? '已开启：截图识别 + 表头识别会使用当前 Harness 模型' : '已关闭：数据不再离开本机')
            }
          }),
          h('span', null, '联网智能识别'),
          h('span', { className: 'hint' }, enabled ? '已开启：截图和表头会发送给当前 Harness 模型' : '已关闭：数据不会离开本机'),
          configured ? h('span', { className: 'pos-chip ok', style: { height: 22, fontSize: 11 } }, '自定义接口已配置') : null
        ),

        h('div', {
          className: 'pos-drop' + (hot ? ' hot' : ''),
          onDragOver: (e) => { e.preventDefault(); setHot(true) },
          onDragLeave: () => setHot(false),
          onDrop: (e) => { e.preventDefault(); setHot(false); ingestMany(Array.from(e.dataTransfer.files || [])) }
        },
          h('strong', null, '粘贴截图 / 拖入文件'),
          h('div', null, '按 Ctrl+V 粘贴截图，或把截图、CSV、Excel 拖到这里'),
          h('div', { style: { marginTop: 10 } },
            h('input', { type: 'file', accept: 'image/*,.csv,.txt,.xlsx', multiple: true, onChange: (e) => ingestMany(Array.from(e.target.files || [])) })
          )
        ),

        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 } },
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '或直接粘贴文本'),
          h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => setShowVision(!showVision) }, configured ? '备用接口：已配置' : '备用接口（可选）'),
          busy ? h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '处理中…') : null
        ),

        showVision
          ? h('div', { style: { border: '1px solid #dde3ee', borderRadius: 10, padding: 10, marginBottom: 10 } },
              h('p', { className: 'pos-sub', style: { marginTop: 0 } },
                '默认使用当前 Harness 模型识别截图；如果它不支持图片或识别失败，可以在这里指定一个支持图片的接口（可选）。'),
              h('div', { className: 'pos-fee-grid' },
                h('div', { className: 'pos-fee-field' },
                  h('label', null, 'Base URL'),
                  h('input', { className: 'pos-input', placeholder: 'https://api.openai.com/v1', value: vdraft.baseUrl, onChange: (e) => setVdraft(Object.assign({}, vdraft, { baseUrl: e.target.value })) })
                ),
                h('div', { className: 'pos-fee-field' },
                  h('label', null, '模型'),
                  h('input', { className: 'pos-input', placeholder: 'gpt-4o-mini / qwen-vl-max', value: vdraft.model, onChange: (e) => setVdraft(Object.assign({}, vdraft, { model: e.target.value })) })
                ),
                h('div', { className: 'pos-fee-field' },
                  h('label', null, 'API Key'),
                  h('input', { className: 'pos-input', type: 'password', placeholder: 'sk-…', value: vdraft.apiKey, onChange: (e) => setVdraft(Object.assign({}, vdraft, { apiKey: e.target.value })) })
                )
              ),
              h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } },
                h('button', { className: 'pos-btn', onClick: async () => { await onPatch('setVision', vdraft); setNote('视觉接口已保存') } }, '保存接口')
              )
            )
          : null,

        h('textarea', {
          className: 'pos-input', style: { width: '100%', height: 90, padding: 8, lineHeight: 1.6 },
          placeholder: '2026-11-20,买入,9.50,500,,\n2026-11-21,卖出,11.00,300,3.20,贵州茅台',
          value: text,
          onChange: (e) => { setText(e.target.value); if (rows.length) setRows([]) }
        }),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' } },
          h('button', { className: 'pos-mini', onClick: () => parse(text) }, '解析文本'),
          table.header.length ? h('button', { className: 'pos-mini', onClick: () => setShowMap(!showMap) }, showMap ? '收起列映射' : '列映射') : null
        ),

        showMap && table.header.length
          ? h('div', { style: { border: '1px solid #dde3ee', borderRadius: 10, padding: 10, marginTop: 8 } },
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 } },
                h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '指定每一列是什么；没有的字段可以留空（费用、股票）。多出来的列会被忽略。'),
                enabled ? h('button', {
                  className: 'pos-mini', style: { marginLeft: 'auto' },
                  onClick: () => askModel(table, mapping)
                }, '用模型识别列') : null
              ),
              h('div', { className: 'pos-fee-grid' },
                ['date', 'time', 'side', 'price', 'qty', 'fee', 'amount', 'name'].map((key) => h('div', { key, className: 'pos-fee-field' },
                  h('label', null, COLUMN_LABELS[key]),
                  h('select', {
                    className: 'pos-import-select', style: { maxWidth: '100%' },
                    value: mapping[key] === undefined ? '' : String(mapping[key]),
                    onChange: (e) => {
                      const next = Object.assign({}, mapping)
                      if (e.target.value === '') delete next[key]
                      else next[key] = Number(e.target.value)
                      setMapping(next)
                      applyTable(table, next)
                    }
                  },
                    h('option', { value: '' }, '— 不映射 —'),
                    table.header.map((cell, i) => h('option', { key: i, value: String(i) }, (cell || '第' + (i + 1) + '列') + '（第' + (i + 1) + '列）'))
                  )
                )),
                mapping.side === undefined
                  ? h('div', { className: 'pos-fee-field', style: { marginTop: 8, maxWidth: 220 } },
                      h('label', null, '文件里没有方向列时，默认按'),
                      h('select', {
                        className: 'pos-import-select', value: defaultSide,
                        onChange: (e) => { setDefaultSide(e.target.value); applyTable(table, mapping) }
                      },
                        h('option', { value: '买入' }, '买入'),
                        h('option', { value: '卖出' }, '卖出'))
                    )
                  : null
              )
            )
          : null,

        error ? h('p', { className: 'pos-error' }, error) : null,
        note ? h('p', { className: 'pos-note' }, note) : null,
        newStock ? h('div', { className: 'pos-quick', style: { display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' } },
          h('span', { style: { fontSize: 12 } }, newStock.mode === 'batch' ? '新股票名称（应用到待处理行）' : '新股票名称'),
          h('input', {
            className: 'pos-input', autoFocus: true, placeholder: '如 三花智控', value: newStockName,
            onChange: (e) => setNewStockName(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') confirmNewStock(); if (e.key === 'Escape') setNewStock(null) }
          }),
          h('button', { className: 'pos-btn primary', onClick: confirmNewStock }, '确定'),
          h('button', { className: 'pos-btn', onClick: () => setNewStock(null) }, '取消')
        ) : null,

        rows.length === 1
          ? h('div', { className: 'pos-quick' },
              h('span', null, '单条：'),
              h('select', { className: 'pos-import-select', value: rows[0].name, onChange: (e) => assignRow(0, e.target.value) },
                h('option', { value: '' }, '— 选股票 —'),
                rows[0].isNew ? h('option', { key: '__new', value: rows[0].name }, '新建：' + rows[0].name) : null,
                stocks.map((s) => h('option', { key: s.name, value: s.name }, s.name)),
                h('option', { value: '__new2__' }, '＋ 新建股票…')
              ),
              h('input', { type: 'date', className: 'pos-cell-input', style: { width: 120 }, value: rows[0].date, onChange: (e) => setRow(0, { date: e.target.value }) }),
              h('select', { className: 'pos-import-select', value: rows[0].side, onChange: (e) => {
                const side = e.target.value
                if (side === '分红' || side === '红利税') {
                  const hasAmount = rows[0].amount != null && rows[0].amount !== ''
                  const p = Number(rows[0].price), q = Number(rows[0].qty)
                  const auto = !hasAmount && p > 0 && q > 0 ? Math.round(p * q * 100) / 100 : ''
                  setRow(0, auto !== '' ? { side, amount: auto } : { side })
                } else {
                  setRow(0, { side })
                }
              } },
                h('option', { value: '买入' }, '买入'), h('option', { value: '卖出' }, '卖出'),
                h('option', { value: '分红' }, '分红'), h('option', { value: '红利税' }, '红利税')),
              (rows[0].side === '分红' || rows[0].side === '红利税')
                ? h('input', { type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 90 }, title: '分红 / 红利税金额（元）', value: rows[0].amount != null ? rows[0].amount : '', onChange: (e) => setRow(0, { amount: e.target.value }) })
                : [
                    h('input', { key: 'p', type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, value: rows[0].price, onChange: (e) => setRow(0, { price: e.target.value }) }),
                    h('span', { key: 'x' }, '×'),
                    h('input', { key: 'q', type: 'number', step: '1', className: 'pos-cell-input', style: { width: 80 }, value: rows[0].qty, onChange: (e) => setRow(0, { qty: e.target.value }) })
                  ],
              h('button', { className: 'pos-btn primary', disabled: !rows[0].name || busy, onClick: () => onImport(rows) }, '直接入账')
            )
          : null,

        rows.length > 1
          ? h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' } },
              h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '批量设股票'),
              h('select', { className: 'pos-import-select', value: '', onChange: (e) => { const v = e.target.value; if (v) batchAssign(v); e.target.value = '' } },
                h('option', { value: '' }, '— 选择股票 —'),
                stocks.map((s) => h('option', { key: s.name, value: s.name }, s.name)),
                h('option', { value: '__new__' }, '＋ 新建股票…')),
              h('label', { style: { fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 } },
                h('input', { type: 'checkbox', checked: batchOnlyUnmatched, onChange: (e) => setBatchOnlyUnmatched(e.target.checked) }),
                '只改未匹配的行'))
          : null,

        rows.length > 1
          ? h('table', { className: 'pos-import-table' },
              h('thead', null, h('tr', null, ['日期', '方向', '价格/金额', '数量', '费用', '匹配股票', ''].map((t, i) => h('th', { key: i }, t)))),
              h('tbody', null, (() => {
                const blocks = []
                rows.forEach((r, index) => {
                  const key = r.name || ''
                  if (!blocks.length || blocks[blocks.length - 1].key !== key) blocks.push({ key, items: [] })
                  blocks[blocks.length - 1].items.push({ row: r, index })
                })
                const nodes = []
                blocks.forEach((block, bi) => {
                  if (block.key) {
                    const first = block.items[0].row
                    nodes.push(h('tr', { key: 'b' + bi, className: 'pos-import-group' },
                      h('td', { colSpan: 7 },
                        h('strong', null, block.key),
                        h('span', { className: 'pos-muted', style: { marginLeft: 8, fontSize: 12 } }, block.items.length + ' 条'),
                        first.isNew ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginLeft: 8, background: '#eef4ff', borderColor: '#c7d2fe', color: '#2457d6' } }, '新建') : null,
                        h('span', { className: 'pos-muted', style: { marginLeft: 8, fontSize: 11 } }, first.isNew ? '导入后自动创建，归入未分组' : '')
                      )))
                  }
                  block.items.forEach(({ row: r, index: i }) => nodes.push(h('tr', { key: i, className: (r.invalid || !r.name) ? 'unmatched' : '' },
                h('td', null, h('input', {
                  type: 'date', className: 'pos-cell-input', style: { width: 120 }, value: r.date,
                  onChange: (e) => setRow(i, { date: e.target.value })
                })),
                h('td', null, h('select', {
                  className: 'pos-import-select', value: r.side,
                  onChange: (e) => {
                    const side = e.target.value
                    if (side === '分红' || side === '红利税') {
                      const hasAmount = r.amount != null && r.amount !== ''
                      const p = Number(r.price), q = Number(r.qty)
                      const auto = !hasAmount && p > 0 && q > 0 ? Math.round(p * q * 100) / 100 : ''
                      setRow(i, auto !== '' ? { side, amount: auto } : { side })
                    } else {
                      setRow(i, { side })
                    }
                  }
                },
                  h('option', { value: '买入' }, '买入'),
                  h('option', { value: '卖出' }, '卖出'),
                  h('option', { value: '分红' }, '分红'),
                  h('option', { value: '红利税' }, '红利税')
                )),
                h('td', null, (r.side === '分红' || r.side === '红利税')
                  ? h('input', {
                      type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 90 },
                      title: '分红 / 红利税金额（元）',
                      value: r.amount != null ? r.amount : '',
                      onChange: (e) => setRow(i, { amount: e.target.value })
                    })
                  : h('input', {
                      type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, value: r.price,
                      onChange: (e) => setRow(i, { price: e.target.value })
                    })),
                h('td', null, (r.side === '分红' || r.side === '红利税')
                  ? h('span', { className: 'pos-muted' }, '—')
                  : h('input', {
                      type: 'number', step: '1', className: 'pos-cell-input', style: { width: 80 }, value: r.qty,
                      onChange: (e) => setRow(i, { qty: e.target.value })
                    })),
                h('td', null, r.fee || '—'),
                h('td', null,
                  r.auto ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4, background: '#fff7e6', borderColor: '#f3d19e', color: '#b45309' } }, '按价格匹配') : null,
                  r.isNew ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4, background: '#eef4ff', borderColor: '#c7d2fe', color: '#2457d6' } }, '新建') : null,
                  r.duplicate ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4, background: '#fef3f2', borderColor: '#fecdca', color: '#b42318' } }, '重复，跳过') : null,
                  r.invalid ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4, background: '#fef3f2', borderColor: '#fecdca', color: '#b42318' } }, r.invalid) : null,
                  h('select', { className: 'pos-import-select', value: r.name, onChange: (e) => assignRow(i, e.target.value) },
                    h('option', { value: '' }, '— 请选择 —'),
                    r.isNew ? h('option', { key: '__new', value: r.name }, '新建：' + r.name) : null,
                    stocks.map((s) => h('option', { key: s.name, value: s.name }, s.name)),
                    h('option', { value: '__new2__' }, '＋ 新建股票…')
                  )),
                h('td', null, h('button', { className: 'pos-link danger', onClick: () => setRows((prev) => prev.filter((_, idx) => idx !== i)) }, '删除'))
              )))
                })
                return nodes
              })())
            )
          : null,

        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 } },
          unmatched ? h('span', { className: 'pos-error', style: { marginRight: 'auto' } }, '还有 ' + unmatched + ' 行未匹配') : null,
          h('button', { className: 'pos-btn', onClick: onClose }, '取消'),
          h('button', {
            className: 'pos-btn primary',
            disabled: !rows.length || unmatched > 0 || busy || importBusy,
            onClick: async () => {
              if (importBusy) return
              setImportBusy(true)
              try { await onImport(rows) } finally { setImportBusy(false) }
            }
          }, importBusy ? '导入中…' : '确认导入')
        )
        )
      )
    }

    /* -------------------------------------------------------- 归档弹窗 */

    function ArchiveModal(props) {
      const { stocks, rule, state, onClose, onAct, onSetField, customColumns } = props
      const [selected, setSelected] = useState(stocks[0] ? stocks[0].name : '')
      const stock = stocks.find((s) => s.name === selected)

      return h(Modal, { title: '归档持仓（数据保留，不参与统计）', onClose, maxWidth: 1000 },
        stocks.length === 0
          ? h('div', { className: 'pos-empty' }, '还没有归档的股票。')
          : h('div', null,
              h('div', { className: 'pos-chips', style: { marginBottom: 12 } },
                stocks.map((s) => h('button', {
                  key: s.name,
                  className: 'pos-chip',
                  'data-on': s.name === selected ? 'true' : 'false',
                  style: s.name === selected ? { borderColor: '#2457d6', color: '#2457d6' } : undefined,
                  onClick: () => setSelected(s.name)
                }, s.name))
              ),
              stock
                ? h('div', null,
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 } },
                      h('strong', null, stock.name),
                      h('span', { className: 'pos-muted' }, (stock.group || '未分组') + ' · ' + stock.records.length + ' 笔成交 · 成本 ' + (stock.last && stock.last.cost !== null ? stock.last.cost.toFixed(3) : '—')),
                      h('button', { className: 'pos-btn', style: { marginLeft: 'auto' }, onClick: () => onAct('unarchiveStock', { name: stock.name }) }, '恢复'),
                      h('button', { className: 'pos-btn', style: { color: '#b42318', borderColor: '#fecdca' }, onClick: () => { if (window.confirm('删除「' + stock.name + '」及其全部成交？')) onAct('deleteStock', { name: stock.name }) } }, '删除')
                    ),
                    h(Ledger, {
                      stock, rule,
                      savedRows: state.calc[stock.name],
                      onSave: (rows) => onAct('saveCalc', { name: stock.name, rows }),
                      onDeleteRecord: (name, row) => onAct('deleteRecord', { name, index: rawIndexOf(state, name, row), match: { date: row.date, side: row.side, price: row.price, qty: row.qty } }),
                      customColumns,
                      onSetField
                    })
                  )
                : null
            )
      )
    }

    /* -------------------------------------------------------- 费率弹窗 */

    const pct = (v, digits) => (Number(v) * 100).toFixed(digits)
    const toDraft = (rule) => ({
      id: rule.id, name: rule.name,
      commission: pct(rule.commissionRate, 4), min: String(rule.minCommission),
      stamp: pct(rule.stampDutyRate, 3), transfer: pct(rule.transferFeeRate, 4),
      other: String(rule.otherFixed), note: rule.note || '', image: rule.image || ''
    })

    const pctOf = (v) => String(Math.round(Number(v || 0) * 100 * 10000) / 10000)
    const toDraftCategory = (c) => ({
      id: c.id,
      name: c.name,
      commission: pctOf(c.commissionRate),
      min: String(c.minCommission),
      stamp: pctOf(c.stampDutyRate),
      transfer: pctOf(c.transferFeeRate),
      other: String(c.otherFixed),
      note: c.note || ''
    })
    const fromDraftCategory = (c) => ({
      id: c.id,
      name: c.name.trim() || '未命名品种',
      commissionRate: Number(c.commission) / 100,
      minCommission: Number(c.min),
      stampDutyRate: Number(c.stamp) / 100,
      transferFeeRate: Number(c.transfer) / 100,
      otherFixed: Number(c.other),
      note: c.note
    })

    function FeeModal(props) {
      const { state, onClose, onPatch } = props
      const active = state.feeRules.find((r) => r.id === state.activeFeeRule) || state.feeRules[0]
      const [ruleId, setRuleId] = useState(active.id)
      const [name, setName] = useState(active.name)
      const [categories, setCategories] = useState(() => active.categories.map(toDraftCategory))
      const [catId, setCatId] = useState(() => (active.categories[0] || {}).id)
      const [note, setNote] = useState(active.note || '')
      const [image, setImage] = useState(active.image || '')
      const [saved, setSaved] = useState(false)

      const category = categories.find((c) => c.id === catId) || categories[0]
      const setCat = (patch) => {
        setCategories((prev) => prev.map((c) => (c.id === category.id ? Object.assign({}, c, patch) : c)))
        setSaved(false)
      }
      const setField = (key, value) => setCat({ [key]: value })

      const save = async () => {
        await onPatch('saveFeeRule', {
          rule: {
            id: ruleId,
            name: name.trim() || '未命名券商',
            categories: categories.map(fromDraftCategory),
            note,
            image
          }
        })
        setSaved(true)
      }

      const createRule = async () => {
        const rule = {
          id: 'rule-' + Date.now(),
          name: '新券商',
          categories: [{ id: 'cat-' + Date.now(), name: 'A股', commissionRate: 0.00025, minCommission: 5, stampDutyRate: 0.0005, transferFeeRate: 0.00001, otherFixed: 0, note: '' }],
          note: '',
          image: ''
        }
        await onPatch('saveFeeRule', { rule })
        await onPatch('setActiveFeeRule', { id: rule.id })
        setRuleId(rule.id); setName(rule.name)
        setCategories(rule.categories.map(toDraftCategory)); setCatId(rule.categories[0].id)
        setNote(''); setImage(''); setSaved(false)
      }

      const removeRule = async () => {
        if (state.feeRules.length <= 1) return
        await onPatch('deleteFeeRule', { id: ruleId })
        const next = state.feeRules.find((r) => r.id !== ruleId)
        if (next) {
          setRuleId(next.id); setName(next.name)
          setCategories(next.categories.map(toDraftCategory)); setCatId(next.categories[0].id)
          setNote(next.note || ''); setImage(next.image || ''); setSaved(false)
        }
      }

      const pickRule = async (id) => {
        await onPatch('setActiveFeeRule', { id })
        const rule = state.feeRules.find((r) => r.id === id)
        if (rule) {
          setRuleId(rule.id); setName(rule.name)
          setCategories(rule.categories.map(toDraftCategory)); setCatId(rule.categories[0].id)
          setNote(rule.note || ''); setImage(rule.image || ''); setSaved(false)
        }
      }

      const addCategory = () => {
        const cat = { id: 'cat-' + Date.now(), name: '新品种', commission: '0.025', min: '5', stamp: '0', transfer: '0', other: '0', note: '' }
        setCategories((prev) => prev.concat([cat]))
        setCatId(cat.id)
        setSaved(false)
      }
      const removeCategory = () => {
        if (categories.length <= 1) return
        const next = categories.filter((c) => c.id !== category.id)
        setCategories(next); setCatId(next[0].id); setSaved(false)
      }

      const upload = (file) => {
        if (!file) return
        if (file.size > 300 * 1024) { window.alert('图片请小于 300KB，作为参考即可'); return }
        const reader = new FileReader()
        reader.onload = () => { setImage(String(reader.result || '')); setSaved(false) }
        reader.readAsDataURL(file)
      }

      const field = (label, key, unit) => h('div', { className: 'pos-fee-field' },
        h('label', null, label, unit ? h('span', { className: 'unit' }, unit) : null),
        h('input', { className: 'pos-input', value: category[key], onChange: (e) => setField(key, e.target.value) })
      )

      return h(Modal, { title: '费率规则', onClose, maxWidth: 760 },
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 } },
          h('span', { className: 'pos-muted' }, '券商：'),
          h('select', { className: 'pos-select', value: ruleId, onChange: (e) => pickRule(e.target.value) },
            state.feeRules.map((r) => h('option', { key: r.id, value: r.id }, r.name))),
          h('button', { className: 'pos-mini', onClick: createRule }, '+ 新建券商'),
          h('button', { className: 'pos-mini', onClick: removeRule, disabled: state.feeRules.length <= 1 }, '删除券商')
        ),

        h('div', { className: 'pos-chips', style: { marginBottom: 10 } },
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '品种：'),
          categories.map((c) => h('button', {
            key: c.id,
            className: 'pos-chip',
            style: c.id === category.id ? { borderColor: '#2457d6', color: '#2457d6', background: '#f2f6ff' } : undefined,
            onClick: () => setCatId(c.id)
          }, c.name)),
          h('button', { className: 'pos-mini', onClick: addCategory }, '+ 新建品种'),
          h('button', { className: 'pos-mini', onClick: removeCategory, disabled: categories.length <= 1 }, '删除品种')
        ),

        h('div', { className: 'pos-fee-grid' },
          field('品种名称', 'name'),
          field('佣金率', 'commission', '%'),
          field('最低佣金（元）', 'min'),
          field('印花税率（仅卖出）', 'stamp', '%'),
          field('过户费率', 'transfer', '%'),
          field('其他固定费用（元/笔）', 'other')
        ),

        h('div', { className: 'pos-fee-field', style: { marginTop: 10 } },
          h('label', null, '品种备注'),
          h('input', { className: 'pos-input', value: category.note, onChange: (e) => setField('note', e.target.value) })
        ),

        h('div', { className: 'pos-fee-field', style: { marginTop: 10 } },
          h('label', null, '券商备注'),
          h('input', { className: 'pos-input', value: note, onChange: (e) => { setNote(e.target.value); setSaved(false) } })
        ),

        h('div', { style: { marginTop: 12 } },
          h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 6 } }, '券商费率截图（可选，仅作参考，数值请手填）'),
          h('input', { type: 'file', accept: 'image/*', onChange: (e) => upload(e.target.files && e.target.files[0]) }),
          image ? h('div', { className: 'pos-fee-preview' }, h('img', { src: image, alt: '券商费率截图' })) : null
        ),

        h('p', { className: 'pos-note' },
          '每个品种单独算：买入 = 佣金（不低于最低）+ 过户费；卖出再加印花税；分红按持股期估红利税。股票用哪个品种，在「编辑分组」里选。'),

        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 } },
          saved ? h('span', { className: 'pos-chip ok', style: { height: 26 } }, '已保存') : null,
          h('button', { className: 'pos-btn', onClick: onClose }, '关闭'),
          h('button', { className: 'pos-btn primary', onClick: save }, '保存费率')
        )
      )
    }

    /* -------------------------------------------------------------- 页面 */

    function NetModal(props) {
      const { net, onChange, onClose, extra } = props
      const [tabs, setTabs] = useTabs()
      const toggle = (key, value) => onChange(Object.assign({}, net, { [key]: value }))
      const checkedCount = TAB_ITEMS.filter((item) => tabs[item.key]).length
      const close = () => {
        if (onClose) onClose()
        try {
          if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            window.dispatchEvent(new CustomEvent(SETTINGS_CLOSE_EVENT))
          }
        } catch { /* ignore */ }
      }
      return h(Modal, { title: '联网设置', onClose: close, maxWidth: 520 },
        h('p', { className: 'pos-sub', style: { marginTop: 0 } },
          '控制各页面是否启用联网相关功能。插件进程本身没有出网权限，联网查询仍以「检索提示词 → 外部 AI → 导入」为主。'),
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderBottom: '1px solid #eef1f6' } },
          h('input', { type: 'checkbox', checked: net.theory, onChange: (e) => toggle('theory', e.target.checked) }),
          h('span', { style: { fontSize: 13 } }, '理论页允许联网'),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '（默认开；关掉后 AI 生成 / 检索提示词 隐藏）')),
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0' } },
          h('input', { type: 'checkbox', checked: net.positions, onChange: (e) => toggle('positions', e.target.checked) }),
          h('span', { style: { fontSize: 13 } }, '持仓页允许联网'),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '（默认关；关掉后「联网智能识别」不可开启）')),
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: '1px solid #eef1f6' } },
          h('input', { type: 'checkbox', checked: net.market !== false, onChange: (e) => toggle('market', e.target.checked) }),
          h('span', { style: { fontSize: 13 } }, '大盘页允许联网'),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '（默认开；关掉后隐藏「更新数据」，改用数据库页导入指数 CSV）')),
        extra ? h('div', { style: { marginTop: 10, paddingTop: 10, borderTop: '1px solid #eef1f6' } }, extra) : null,
        h('div', { style: { marginTop: 12, paddingTop: 10, borderTop: '1px solid #eef1f6' } },
          h('div', { style: { fontSize: 13, fontWeight: 600, color: '#344054', marginBottom: 2 } }, '页签展示'),
          TAB_ITEMS.map((item, index) => h('label', {
            key: item.key,
            style: {
              display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0',
              borderBottom: index < TAB_ITEMS.length - 1 ? '1px solid #eef1f6' : undefined
            }
          },
            h('input', {
              type: 'checkbox',
              checked: tabs[item.key],
              disabled: tabs[item.key] && checkedCount === 1,
              onChange: (e) => setTabs(Object.assign({}, tabs, { [item.key]: e.target.checked }))
            }),
            h('span', { style: { fontSize: 13 } }, item.label),
            h('span', { className: 'pos-muted', style: { fontSize: 11 } },
              '（是否展示，默认为' + (item.fallback ? '是' : '否') + '）')
          ))
        ),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 10 } },
          h('button', { className: 'pos-btn', onClick: close }, '关闭'))
      )
    }

    function DivNumField(props) {
      const [text, setText] = useState(props.text)
      useEffect(() => { setText(props.text) }, [props.text])
      return h('input', {
        className: 'pos-div-plan-input' + (props.manual ? ' manual' : ''),
        type: 'number',
        step: props.step || '1',
        min: props.allowNegative ? undefined : '0',
        value: text,
        title: props.title || '',
        onChange: (e) => setText(e.target.value),
        onBlur: (e) => {
          const raw = e.target.value
          setText(props.text)
          props.onCommit(raw)
        },
        onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur() }
      })
    }

    function DividendPage(props) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [net, setNet] = useState(readNet)
      const [netOpen, setNetOpen] = useState(false)
      const [form, setForm] = useState({ name: '', date: localToday(), side: '买入', price: '', qty: '', fee: '' })
      const [range, setRange] = useState({ start: '', end: '' })
      const [collapsed, setCollapsed] = useState({})
      const [hideZero, setHideZero] = useState(false)
      const [waveDialog, setWaveDialog] = useState(null)
      const [selectedUnassigned, setSelectedUnassigned] = useState({})
      const [openWaveDetails, setOpenWaveDetails] = useState({})
      const [deleteDialog, setDeleteDialog] = useState(null)
      const [collapsedSections, setCollapsedSections] = useState({})
      const actChain = useRef(Promise.resolve())
      const formAnchorRef = useRef(null)
      const formNameRef = useRef(null)

      const load = () => {
        fetch(API + '/state', { cache: 'no-store' })
          .then((res) => res.json())
          .then((json) => {
            if (!json.ok) throw new Error(json.error || '读取失败')
            setData(json)
            if (json.state && json.state.dividend) {
              setRange({ start: String(json.state.dividend.yearStart), end: String(json.state.dividend.yearEnd) })
            }
            setError('')
          })
          .catch((err) => setError(String(err.message || err)))
      }

      useEffect(() => { load() }, [])

      useEffect(() => {
        const onState = (event) => {
          if (!event || !event.detail) return
          setData((prev) => (prev ? Object.assign({}, prev, { state: event.detail }) : prev))
          setSelectedUnassigned({})
        }
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener(STATE_EVENT, onState)
        return () => {
          if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener(STATE_EVENT, onState)
        }
      }, [])

      const state = data && data.state
      useEffect(() => {
        if (!state || !state.dividend) return
        setRange((prev) => (prev.start === '' && prev.end === ''
          ? { start: String(state.dividend.yearStart), end: String(state.dividend.yearEnd) }
          : prev))
      }, [state])

      const act = (type, payload) => {
        const task = async () => {
          setBusy(true)
          setError('')
          try {
            const res = await fetch(API + '/action', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ type, payload })
            })
            const json = await res.json()
            if (!json.ok) throw new Error(json.error || '操作失败')
            setData((prev) => (prev ? Object.assign({}, prev, { state: json.state }) : prev))
            broadcastState(json.state)
            return json
          } catch (err) {
            setError(String(err.message || err))
          } finally {
            setBusy(false)
          }
        }
        const run = actChain.current.then(task, task)
        actChain.current = run.then(() => undefined, () => undefined)
        return run
      }

      if (error && !data) {
        return h('div', { className: 'pos-root' }, h('style', null, CSS),
          h('div', { className: 'pos-empty' }, h('p', null, '读取失败：' + error), h('button', { className: 'pos-btn', onClick: load }, '重试')))
      }
      if (!data || !state) {
        return h('div', { className: 'pos-root' }, h('style', null, CSS), h('div', { className: 'pos-empty' }, '加载中…'))
      }

      const rule = (state.feeRules || []).find((r) => r.id === state.activeFeeRule) || (state.feeRules || [])[0] || DEFAULT_RULE
      const groupOrder = state.groupOrder || []
      const isDividendHidden = (s) => Boolean(s.dividend && s.dividend.hidden === true)
      const stocks = state.stocks
        .filter((s) => !s.archived && !isDividendHidden(s))
        .slice()
        .sort((a, b) => {
          const ga = a.group || '未分组'
          const gb = b.group || '未分组'
          const ia = ga === '未分组' ? 9999 : groupOrder.indexOf(ga)
          const ib = gb === '未分组' ? 9999 : groupOrder.indexOf(gb)
          const oa = ia < 0 ? 9999 : ia
          const ob = ib < 0 ? 9999 : ib
          return (oa - ob) || ((Number(a.order) || 0) - (Number(b.order) || 0)) || String(a.name).localeCompare(String(b.name))
        })
      const hiddenStocks = state.stocks.filter((s) => !s.archived && isDividendHidden(s))

      const divSettings = state.dividend || { yearStart: 2025, yearEnd: 2033 }
      let yearStart = Number(divSettings.yearStart) || 2025
      let yearEnd = Number(divSettings.yearEnd) || 2033
      if (yearStart > yearEnd) {
        const temp = yearStart
        yearStart = yearEnd
        yearEnd = temp
      }
      const years = []
      for (let y = yearStart; y <= yearEnd && years.length < 60; y++) years.push(y)

      const waveResults = {}
      const waveYears = {}
      for (const stock of stocks) {
        const waves = computeWaves(stock, rule)
        waveResults[stock.name] = waves
        const map = {}
        for (const wave of waves) {
          if (!wave.closed || !wave.year) continue
          map[wave.year] = (map[wave.year] || 0) + wave.floatQty
        }
        waveYears[stock.name] = map
      }

      const rows = stocks.map((stock) => {
        const plan = (stock.dividend && stock.dividend.plan) || {}
        const per10 = Math.max(0, Number(stock.dividend && stock.dividend.per10) || 0)
        const autoMap = waveYears[stock.name] || {}
        const cells = {}
        let total = 0
        for (const y of years) {
          const key = String(y)
          const manual = Object.prototype.hasOwnProperty.call(plan, key)
          const auto = autoMap[y] || 0
          const value = manual ? (Number(plan[key]) || 0) : auto
          cells[y] = { manual, auto, value }
          total += value
        }
        const waves = waveResults[stock.name] || []
        const hasData = per10 > 0 || Math.abs(total) > 1e-9 || Object.keys(plan).length > 0 || waves.length > 0
        return { stock, cells, total, per10, income: total * per10 / 10, hasData }
      })
      const shownRows = hideZero ? rows.filter((r) => r.hasData) : rows
      const totalIncome = rows.reduce((sum, r) => sum + r.income, 0)
      const totalFloat = rows.reduce((sum, r) => sum + r.total, 0)
      const yearTotals = {}
      for (const y of years) yearTotals[y] = rows.reduce((sum, r) => sum + r.cells[y].value, 0)

      const annualAll = stocks.map((stock) => {
        const per10 = Math.max(0, Number(stock.dividend && stock.dividend.per10) || 0)
        const totals = dividendYearTotals(stock)
        const manualMap = (stock.dividend && stock.dividend.annual) || {}
        const cells = {}
        for (const y of years) {
          const manual = manualMap[String(y)] || {}
          const interestManual = Object.prototype.hasOwnProperty.call(manual, 'interest')
          const taxManual = Object.prototype.hasOwnProperty.call(manual, 'tax')
          const autoInterest = (totals[y] && totals[y].dividend) || 0
          const autoTax = (totals[y] && totals[y].tax) || 0
          cells[y] = {
            interest: interestManual ? (Number(manual.interest) || 0) : autoInterest,
            tax: taxManual ? (Number(manual.tax) || 0) : autoTax,
            autoInterest,
            autoTax,
            interestManual,
            taxManual
          }
        }
        const hasRecords = years.some((y) => cells[y].autoInterest > 0 || cells[y].autoTax > 0)
        const hasManual = years.some((y) => cells[y].interestManual || cells[y].taxManual)
        const hasShares = per10 > 0 && years.some((y) => yearEndQty(stock, y) > 0)
        return { stock, cells, active: hasRecords || hasManual || hasShares }
      })
      const annual = annualAll.filter((a) => a.active)

      const selectedStock = state.stocks.find((s) => s.name === form.name.trim())
      const selectedDiv = selectedStock && selectedStock.dividend ? selectedStock.dividend : {}
      const selectedOpen = (selectedDiv.waves || []).filter((w) => w.status !== 'closed').slice(-1)[0]
      const tradeDate = form.date || localToday()
      const canJoin = selectedOpen && (!selectedOpen.startDate || tradeDate >= selectedOpen.startDate)
      const selectedUnassignedCount = selectedStock
        ? dividendTradesOf(selectedStock).filter((r) => !r.waveId).length
        : 0

      const applyRange = async () => {
        const a = Math.round(Number(range.start))
        const b = Math.round(Number(range.end))
        if (!Number.isFinite(a) || !Number.isFinite(b) || a < 2000 || b > 2100 || a > b) {
          setError('年份范围不对：2000–2100，并且开始不能大于结束')
          return
        }
        const res = await act('setDividendRange', { yearStart: a, yearEnd: b })
        if (res && res.state && res.state.dividend) {
          setRange({ start: String(res.state.dividend.yearStart), end: String(res.state.dividend.yearEnd) })
        }
      }

      const addTrade = async () => {
        const name = form.name.trim()
        if (!name) return
        if (selectedStock && selectedStock.archived) {
          setError('这只股票已归档，请先到持仓成本台取消归档再记。')
          return
        }
        if (selectedStock && isDividendHidden(selectedStock)) {
          setError('这只股票已从分红账本移除，先在下方恢复再记。')
          return
        }
        if (!(Number(form.price) > 0) || !(Number(form.qty) > 0)) {
          setError('价格和数量要大于 0')
          return
        }
        const date = tradeDate
        if (form.side === '卖出') {
          const held = selectedStock ? heldQtyOn(selectedStock, date) : 0
          if (Number(form.qty) > held + 1e-9) {
            setError('卖出数量超过该股截至 ' + date + ' 的累计持股（' + fmtQty(held) + ' 股）')
            return
          }
        }
        if (form.side === '卖出' && canJoin) {
          const openResult = (waveResults[name] || []).find((w) => w.id === selectedOpen.id)
          if (openResult && Number(form.qty) > openResult.remainingQty + 1e-9) {
            setError('当前轮次可卖 ' + fmtQty(Math.max(0, openResult.remainingQty)) +
              ' 股，不足；先把对应的历史买入归入本轮，或结束本轮后新开一轮。')
            return
          }
        }
        const time = date === localToday() ? new Date().toTimeString().slice(0, 8) : ''
        const payload = { name, date, time, side: form.side, price: Number(form.price), qty: Number(form.qty) }
        if (form.fee !== '') payload.feeOverride = form.fee
        if (canJoin) payload.waveId = selectedOpen.id
        const res = await act('addTrade', payload)
        if (res) {
          setCollapsed((prev) => Object.assign({}, prev, { [name]: false }))
          setForm((prev) => Object.assign({}, prev, { price: '', qty: '', fee: '' }))
          setSelectedUnassigned({})
        }
      }

      const focusTradeForm = (name) => {
        if (name) setForm((prev) => Object.assign({}, prev, { name }))
        if (formAnchorRef.current && formAnchorRef.current.scrollIntoView) {
          formAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
        }
        if (formNameRef.current && formNameRef.current.focus) formNameRef.current.focus()
      }

      const addWave = (name) => {
        setError('')
        let boundary = ''
        for (const wave of waveResults[name] || []) {
          const b = wave.closed ? (wave.endDate || wave.startDate) : wave.startDate
          if (b && b > boundary) boundary = b
        }
        setWaveDialog({ kind: 'add', name, date: boundary && localToday() < boundary ? boundary : localToday(), minDate: boundary })
      }
      const closeWave = (name, id) => {
        const wave = (waveResults[name] || []).find((w) => w.id === id)
        if (!wave) return
        const lastRecord = wave.records.length ? wave.records[wave.records.length - 1] : null
        const startDate = wave.startDate || ''
        const lastDate = (lastRecord && lastRecord.date) || ''
        const minDate = startDate && lastDate ? (startDate > lastDate ? startDate : lastDate) : (startDate || lastDate)
        let date = lastDate || localToday()
        if (minDate && date < minDate) date = minDate
        setError('')
        setWaveDialog({ kind: 'close', name, id, date, minDate, wave })
      }
      const reopenWave = async (name, id) => { await act('reopenWave', { name, id }) }
      const deleteWave = async (name, id) => {
        if (!window.confirm('删除这一轮？成交记录会保留，只是不再归到这一轮。')) return
        await act('deleteWave', { name, id })
      }
      const renameWave = (name, id, label) => {
        setError('')
        setWaveDialog({ kind: 'rename', name, id, label: label || '' })
      }
      const submitWaveDialog = async () => {
        const dialog = waveDialog
        if (!dialog) return
        if (dialog.kind === 'add') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dialog.date || ''))) {
            setError('开始日期格式应为 YYYY-MM-DD')
            return
          }
          if (dialog.minDate && dialog.date < dialog.minDate) {
            setError('开始日期不能早于上一轮的结束日期')
            return
          }
          const res = await act('addWave', { name: dialog.name, date: dialog.date })
          if (res) {
            setCollapsed((prev) => Object.assign({}, prev, { [dialog.name]: false }))
            setWaveDialog(null)
            focusTradeForm(dialog.name)
          }
          return
        }
        if (dialog.kind === 'close') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dialog.date || ''))) {
            setError('结束日期格式应为 YYYY-MM-DD')
            return
          }
          if (dialog.minDate && dialog.date < dialog.minDate) {
            setError('结束日期不能早于开始日期或这一轮最后一笔成交日期')
            return
          }
          const res = await act('closeWave', { name: dialog.name, id: dialog.id, date: dialog.date })
          if (res) setWaveDialog(null)
          return
        }
        if (dialog.kind === 'rename') {
          const label = String(dialog.label || '').trim()
          if (!label) {
            setError('轮次名称不能为空')
            return
          }
          const res = await act('renameWave', { name: dialog.name, id: dialog.id, label })
          if (res) setWaveDialog(null)
        }
      }
      const unassignWaveRow = async (name, index) => {
        if (index === undefined || index < 0) return
        await act('unassignRecords', { name, indexes: [index] })
      }
      const claimUnassigned = async (name) => {
        const stock = stocks.find((s) => s.name === name)
        if (!stock) return
        const list = dividendTradesOf(stock).filter((r) => !r.waveId)
        if (!list.length) return
        const dates = list.map((r) => r.date).filter(Boolean).sort()
        const rangeText = dates.length ? '（' + dates[0] + ' ~ ' + dates[dates.length - 1] + '）' : ''
        const hasOpen = (waveResults[name] || []).some((w) => !w.closed)
        if (!window.confirm('把这 ' + list.length + ' 笔买卖' + rangeText + '归入' + (hasOpen ? '本轮' : '新一轮') + '？')) return
        const res = await act('claimUnassignedRecords', { name })
        if (res) setSelectedUnassigned((prev) => Object.assign({}, prev, { [name]: [] }))
      }
      const toggleUnassigned = (name, index) => {
        setSelectedUnassigned((prev) => {
          const list = prev[name] || []
          const next = list.includes(index) ? list.filter((i) => i !== index) : list.concat([index])
          return Object.assign({}, prev, { [name]: next })
        })
      }
      const setUnassignedSelection = (name, indexes, selected) => {
        setSelectedUnassigned((prev) => {
          const set = new Set(prev[name] || [])
          for (const index of indexes) {
            if (selected) set.add(index)
            else set.delete(index)
          }
          return Object.assign({}, prev, { [name]: Array.from(set) })
        })
      }
      const assignSelectedUnassigned = async (name, openWave) => {
        const indexes = selectedUnassigned[name] || []
        if (!indexes.length) return
        const payload = { name, indexes }
        if (openWave) payload.waveId = openWave.id
        const res = await act('assignRecordsToWave', payload)
        if (res) setSelectedUnassigned((prev) => Object.assign({}, prev, { [name]: [] }))
      }

      const commitPer10 = async (stock, value, current) => {
        const text = String(value == null ? '' : value).trim()
        const n = text === '' ? 0 : Number(text)
        if (!Number.isFinite(n) || n < 0) {
          setError('每 10 股预计分红要填非负数字')
          return
        }
        if (Math.abs(n - Number(current)) < 1e-9) return
        await act('setDividendPer10', { name: stock.name, per10: n })
      }

      const commitPlan = async (stock, year, value, current, manual) => {
        const text = String(value == null ? '' : value).trim()
        if (text === '') {
          if (manual) await act('setDividendPlan', { name: stock.name, year, value: '' })
          return
        }
        const n = Number(text)
        if (!Number.isFinite(n) || n < 0) {
          setError('浮盈股数要填非负数字')
          return
        }
        const auto = ((waveYears[stock.name] || {})[year]) || 0
        if (manual && Math.abs(n - Number(current)) < 1e-9) return
        if (!manual && Math.abs(n - auto) < 1e-9) return
        if (Math.abs(n - auto) < 1e-9) {
          if (manual) await act('setDividendPlan', { name: stock.name, year, value: '' })
          return
        }
        await act('setDividendPlan', { name: stock.name, year, value: n })
      }

      const commitAnnual = async (stock, year, field, value, cell) => {
        const text = String(value == null ? '' : value).trim()
        const manual = field === 'interest' ? cell.interestManual : cell.taxManual
        const current = field === 'interest' ? cell.interest : cell.tax
        const auto = field === 'interest' ? cell.autoInterest : cell.autoTax
        if (text === '') {
          if (manual) await act('setDividendAnnual', { name: stock.name, year, field, value: '' })
          return
        }
        const parsed = Number(text)
        if (!Number.isFinite(parsed)) {
          setError('分红和红利税金额要填数字')
          return
        }
        const n = Math.abs(parsed)
        if (manual && Math.abs(n - current) < 1e-9) return
        if (Math.abs(n - auto) < 1e-9) {
          if (manual) await act('setDividendAnnual', { name: stock.name, year, field, value: '' })
          return
        }
        await act('setDividendAnnual', { name: stock.name, year, field, value: n })
      }

      const toggleSection = (key) => {
        setCollapsedSections((prev) => Object.assign({}, prev, { [key]: !prev[key] }))
      }
      const removeFromDividend = async (name) => {
        const res = await act('setDividendHidden', { name, hidden: true })
        if (!res) return
        setDeleteDialog(null)
        setForm((prev) => (prev.name.trim() === name ? Object.assign({}, prev, { name: '' }) : prev))
        if (waveDialog && waveDialog.name === name) setWaveDialog(null)
        setSelectedUnassigned((prev) => {
          const next = Object.assign({}, prev)
          delete next[name]
          return next
        })
      }
      const restoreDividendStock = async (name) => {
        await act('setDividendHidden', { name, hidden: false })
      }
      const deleteStockEverywhere = async (name) => {
        const res = await act('deleteStock', { name })
        if (!res) return
        setDeleteDialog(null)
        setForm((prev) => (prev.name.trim() === name ? Object.assign({}, prev, { name: '' }) : prev))
        if (waveDialog && waveDialog.name === name) setWaveDialog(null)
        setSelectedUnassigned((prev) => {
          const next = Object.assign({}, prev)
          delete next[name]
          return next
        })
      }

      const waveCard = (stock, wave) => {
        const expanded = openWaveDetails[wave.id] === true
        return h('div', { key: wave.id, className: 'pos-div-wave' },
          h('div', { className: 'pos-div-wave-head' },
            h('div', { className: 'pos-div-stock-title', style: { flexWrap: 'wrap', rowGap: 4 } },
              h('strong', null, wave.label),
              h('span', { className: 'pos-chip ' + (wave.closed ? '' : 'ok'), style: { height: 20, fontSize: 10 } }, wave.closed ? '已结束' : '进行中'),
              h('span', { className: 'pos-muted', style: { fontSize: 11 } },
                wave.closed
                  ? (wave.endDate ? '结束 ' + wave.endDate : '已结束') + (wave.year
                      ? ' · 计入 ' + wave.year + ' 年浮盈' +
                        (stock.dividend && stock.dividend.plan && Object.prototype.hasOwnProperty.call(stock.dividend.plan, String(wave.year))
                          ? '（该年已手填）'
                          : '')
                      : '')
                  : '开始 ' + (wave.startDate || '—')),
              h('span', { style: { fontSize: 12 }, title: '本轮买入 − 卖出' },
                '本次股数 ', h('b', null, fmtQty(wave.buyQty - wave.sellQty))),
              h('span', { style: wave.oversold ? { color: '#b42318', fontSize: 12 } : { fontSize: 12 } },
                '剩余股数 ', h('b', null, fmtQty(wave.remainingQty)), wave.oversold ? '（卖出超过买入）' : ''),
              h('span', { style: { fontSize: 12 } }, wave.remainingQty <= 1e-9 && wave.unrecovered > 1e-9 ? '本轮亏损（不结转） ' : '未回本金额 ', h('b', null, money(wave.unrecovered))),
              h('span', { style: { fontSize: 12 } }, '现金盈利 ', h('b', null, money(wave.cashProfit))),
              h('span', { style: { fontSize: 12 } }, '买入成本 ', h('b', null, money(wave.totalBuyCost))),
              h('span', { style: { fontSize: 12 } }, '卖出回款 ', h('b', null, money(wave.sellProceeds)))
            ),
            h('div', { className: 'pos-div-wave-actions' },
              h('button', {
                className: 'pos-link',
                title: '是 = 本轮和期初结转的现金盈亏合并计算；否 = 本轮单独算盈亏，期初结转留到后续',
                onClick: () => act('setWaveOffset', { name: stock.name, id: wave.id, on: wave.offsetOpening === false })
              }, '盈亏抵扣：' + (wave.offsetOpening !== false ? '是' : '否')),
              wave.records.length
                ? h('button', {
                    className: 'pos-link',
                    onClick: () => setOpenWaveDetails((prev) => Object.assign({}, prev, { [wave.id]: !prev[wave.id] }))
                  }, expanded ? '收起明细' : '成交明细 ' + wave.records.length + ' 笔')
                : null,
              wave.closed
                ? h('button', { className: 'pos-link', onClick: () => reopenWave(stock.name, wave.id) }, '重新打开')
                : h('button', { className: 'pos-link', onClick: () => closeWave(stock.name, wave.id) }, '结束本轮'),
              h('button', { className: 'pos-link', onClick: () => renameWave(stock.name, wave.id, wave.label) }, '改名'),
              h('button', { className: 'pos-link danger', onClick: () => deleteWave(stock.name, wave.id) }, '删除')
            )
          ),
          wave.records.length
            ? (expanded
                ? h('div', { className: 'pos-table-wrap', style: { marginTop: 8 } },
                    (wave.openingQty || wave.openingCost || wave.openingProfit)
                      ? h('div', { className: 'pos-div-opening' },
                          '期初结转 ' + fmtQty(wave.openingQty) + ' 股 / ' +
                          (wave.openingProfit > 0 ? '现金盈利 ' + money(wave.openingProfit) : '未回本成本 ' + money(wave.openingCost)))
                      : null,
                    h('table', { className: 'pos-list' },
                      h('thead', null, h('tr', null,
                        h('th', null, '日期'), h('th', null, '方向'), h('th', null, '价格'),
                        h('th', null, '数量'), h('th', null, '费用'), h('th', null, '净额'), h('th', null, '操作')
                      )),
                      h('tbody', null, wave.records.map((r, idx) => h('tr', { key: idx },
                        h('td', null, r.date + (r.time ? ' ' + r.time : '')),
                        h('td', null, h('span', { className: 'pos-side ' + (r.side === '买入' ? 'buy' : 'sell') }, r.side)),
                        h('td', null, fmtPrice(r.price)),
                        h('td', null, fmtQty(r.qty)),
                        h('td', null, fmtAmount(r.fee)),
                        h('td', null, fmtAmount(r.net)),
                        h('td', null, h('button', { className: 'pos-link danger', onClick: () => unassignWaveRow(stock.name, r._index) }, '移出本轮'))
                      )))
                    )
                  )
                : null)
            : h('div', { className: 'pos-muted', style: { fontSize: 12, padding: '4px 0' } }, '这一轮还没有买入/卖出记录。'),
          (wave.remainingQty <= 1e-9 && wave.unrecovered > 1e-9 && !wave.oversold)
            ? h('p', { className: 'pos-div-hint' }, '本轮已经清仓，上面的是本轮亏损，不再结转到下一轮。')
            : null,
          wave.oversold
            ? h('p', { className: 'pos-div-hint', style: { color: '#b42318' } }, '这一轮卖出数量超过了可用股数，请检查成交记录。')
            : null,
          wave.closed
            ? null
            : h('p', { className: 'pos-div-hint' }, '进行中的结果会跟着新成交变化；点「结束本轮」后才计入年度浮盈。')
        )
      }

      const stocksSection = stocks.map((stock) => {
        const waves = waveResults[stock.name] || []
        const openWave = waves.filter((w) => !w.closed).slice(-1)[0]
        const latestWave = waves.length ? waves[waves.length - 1] : null
        const unassigned = dividendTradesOf(stock).filter((r) => !r.waveId)
        const selectedList = selectedUnassigned[stock.name] || []
        const unassignedItems = unassigned.map((r) => ({ r, index: stock.records.indexOf(r) }))
        const unassignedYears = {}
        for (const item of unassignedItems) {
          const year = (item.r.date || '').slice(0, 4) || '未填日期'
          if (!unassignedYears[year]) unassignedYears[year] = []
          unassignedYears[year].push(item)
        }
        const allUnassignedIndexes = unassignedItems.map((it) => it.index)
        const isCollapsed = Object.prototype.hasOwnProperty.call(collapsed, stock.name)
          ? collapsed[stock.name] === true
          : !(waves.length > 0)
        return h('div', { key: stock.name, className: 'pos-div-stock' },
          h('div', { className: 'pos-div-stock-head' },
            h('div', { className: 'pos-div-stock-title' },
              h('strong', null, stock.name),
              stock.code ? h('span', { className: 'pos-muted' }, stock.code) : null,
              h('span', { className: 'pos-muted' }, '· ' + (stock.group || '未分组')),
              h('span', { className: 'pos-muted' }, '· 轮次 ' + waves.length + (unassigned.length ? ' · 未分轮次 ' + unassigned.length + ' 笔' : '')),
              latestWave
                ? h('span', {
                    title: '最新一轮：' + latestWave.label,
                    style: { display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '2px 8px', borderRadius: 6, background: '#f8fafc' }
                  },
                    h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '最新一轮'),
                    h('span', { style: { fontSize: 12 }, title: '本轮买入 − 卖出' },
                      '本次股数 ', h('b', null, fmtQty(latestWave.buyQty - latestWave.sellQty))),
                    h('span', { style: latestWave.oversold ? { color: '#b42318', fontSize: 12 } : { fontSize: 12 } },
                      '剩余股数 ', h('b', null, fmtQty(latestWave.remainingQty))),
                    h('span', { style: { fontSize: 12 } }, '未回本金额 ', h('b', null, money(latestWave.unrecovered))),
                    h('span', { style: { fontSize: 12 } }, '现金盈利 ', h('b', null, money(latestWave.cashProfit)))
                  )
                : null
            ),
            h('div', { className: 'pos-div-actions' },
              h('button', { className: 'pos-mini', onClick: () => focusTradeForm(stock.name) }, '记一笔'),
              h('button', {
                className: 'pos-mini',
                disabled: busy || Boolean(openWave),
                title: openWave ? '这只股票有一轮在进行中，先结束当前轮次' : '开一轮新的买卖',
                onClick: () => addWave(stock.name)
              }, '＋ 开一轮'),
              h('button', {
                className: 'pos-mini',
                onClick: () => setCollapsed((prev) => Object.assign({}, prev, { [stock.name]: !isCollapsed }))
              }, isCollapsed ? '展开' : '收起'),
              h('button', {
                className: 'pos-mini',
                style: { color: '#b42318', borderColor: '#fecdca' },
                disabled: busy,
                onClick: () => setDeleteDialog(stock.name)
              }, '删除')
            )
          ),
          isCollapsed
            ? null
            : h('div', { className: 'pos-div-stock-body' },
                unassigned.length
                  ? h('div', { className: 'pos-div-unassigned' },
                      h('span', null, '有 ' + unassigned.length + ' 笔买卖还没归入轮次'),
                      h('button', { className: 'pos-mini', disabled: busy, onClick: () => claimUnassigned(stock.name) },
                        openWave ? '全部归入本轮' : '全部建成一轮'),
                      h('details', null,
                        h('summary', { style: { cursor: 'pointer', fontSize: 11 } }, '查看未分轮次成交（可勾选后只归入一部分）'),
                        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' } },
                          h('button', {
                            className: 'pos-link', style: { fontSize: 11 },
                            onClick: () => setUnassignedSelection(stock.name, allUnassignedIndexes, true)
                          }, '全选'),
                          h('button', {
                            className: 'pos-link', style: { fontSize: 11 },
                            onClick: () => setUnassignedSelection(stock.name, allUnassignedIndexes, false)
                          }, '清空')
                        ),
                        h('div', { style: { marginTop: 6, maxHeight: 180, overflow: 'auto' } },
                          Object.keys(unassignedYears).sort().map((year) => {
                            const items = unassignedYears[year]
                            const yearIndexes = items.map((it) => it.index)
                            const allYearSelected = yearIndexes.every((i) => selectedList.includes(i))
                            return h('div', { key: year, style: { marginBottom: 6 } },
                              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, fontWeight: 600, color: '#475467' } },
                                year,
                                h('button', {
                                  className: 'pos-link', style: { fontSize: 11 },
                                  onClick: () => setUnassignedSelection(stock.name, yearIndexes, !allYearSelected)
                                }, allYearSelected ? '取消本年' : '全选本年')
                              ),
                              items.map((item) => h('label', { key: item.index, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, padding: '2px 0' } },
                                h('input', {
                                  type: 'checkbox',
                                  checked: selectedList.includes(item.index),
                                  onChange: () => toggleUnassigned(stock.name, item.index)
                                }),
                                h('span', null, item.r.date + ' ' + item.r.side + ' ' + fmtPrice(item.r.price) + ' × ' + fmtQty(item.r.qty))
                              ))
                            )
                          })
                        ),
                        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' } },
                          h('button', {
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
                            : null,
                          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '已选 ' + selectedList.length + ' 笔')
                        )
                      )
                    )
                  : null,
                waves.length
                  ? waves.map((wave) => waveCard(stock, wave))
                  : h('div', { className: 'pos-muted', style: { fontSize: 12, marginTop: 8 } },
                      unassigned.length ? '把未分轮次成交建成一轮后，就可以在这里看到轮次结果。' : '还没有轮次。点右上角「＋ 开一轮」，再记买卖。')
              )
        )
      })

      const yearTableRows = shownRows.map((row) => h('tr', { key: row.stock.name },
        h('td', { className: 'pos-div-sticky' },
          h('span', null, row.stock.name),
          row.stock.code ? h('span', { className: 'pos-div-code' }, row.stock.code) : null
        ),
        h('td', null,
          h(DivNumField, {
            key: 'p10-' + row.stock.name + '-' + row.per10,
            text: String(row.per10),
            step: '0.01',
            title: '每 10 股预计分红（手填）',
            onCommit: (value) => commitPer10(row.stock, value, row.per10)
          }),
          h('span', { className: 'pos-div-price' }, '现价 ' + (Number(row.stock.price) > 0 ? fmtPrice(row.stock.price) : '—'))
        ),
        h('td', null, fmtAmount(row.income)),
        h('td', null, h('b', null, fmtQty(row.total))),
        years.map((y) => {
          const cell = row.cells[y]
          return h('td', { key: y, style: cell.manual ? { background: '#fff7e6' } : undefined },
            h(DivNumField, {
              key: 'plan-' + row.stock.name + '-' + y + '-' + fmtQty(cell.value) + (cell.manual ? '-m' : '-a'),
              text: fmtQty(cell.value),
              manual: cell.manual,
              title: cell.manual ? ('手填；自动值 ' + fmtQty(cell.auto)) : '自动取当年结束的轮次浮盈股数；直接改会变成手填',
              onCommit: (value) => commitPlan(row.stock, y, value, cell.value, cell.manual)
            })
          )
        })
      ))

      const annualTable = annual.length
        ? h('div', { className: 'pos-table-wrap' },
            h('table', {
              className: 'pos-table pos-div-annual',
              style: { tableLayout: 'fixed', width: '100%', minWidth: 228 + annual.length * 336 }
            },
              h('colgroup', null,
                h('col', { key: 'year', style: { width: '92px' } }),
                h('col', { key: 'total', style: { width: '136px' } }),
                [].concat(...annual.map((a) => [
                  h('col', { key: a.stock.name + '-dividend' }),
                  h('col', { key: a.stock.name + '-tax' }),
                  h('col', { key: a.stock.name + '-pct' })
                ]))
              ),
              h('thead', null,
                h('tr', null,
                  h('th', { rowSpan: 2, className: 'pos-div-sticky' }, '年份'),
                  h('th', { rowSpan: 2 }, '分红合计(元)'),
                  annual.map((a) => h('th', { key: a.stock.name, colSpan: 3, className: 'pos-div-group pos-div-group-start' }, a.stock.name))
                ),
                h('tr', null, [].concat(...annual.map((a) => [
                  h('th', { key: a.stock.name + '-interest', className: 'pos-div-group-start' }, '分红(元)'),
                  h('th', { key: a.stock.name + '-tax' }, '红利税(元)'),
                  h('th', { key: a.stock.name + '-pct' }, '扣税占比')
                ])))
              ),
              h('tbody', null, years.map((y) => {
                let total = 0
                const cells = annual.map((a) => {
                  const cell = a.cells[y]
                  total += cell.interest
                  return Object.assign({}, cell, {
                    pct: cell.interest > 0 ? (cell.tax / cell.interest) * 100 : null
                  })
                })
                return h('tr', { key: y },
                  h('td', { className: 'pos-div-sticky' }, y + '年'),
                  h('td', null, fmtAmount(total)),
                  [].concat(...annual.map((a, i) => {
                    const cell = cells[i]
                    return [
                      h('td', {
                        key: a.stock.name + '-interest',
                        className: 'pos-div-group-start',
                        style: cell.interestManual ? { background: '#fff7e6' } : undefined
                      }, h(DivNumField, {
                        key: 'annual-' + a.stock.name + '-' + y + '-interest-' + fmtInputAmount(cell.interest) + (cell.interestManual ? '-m' : '-a'),
                        text: fmtInputAmount(cell.interest),
                        manual: cell.interestManual,
                        step: '0.01',
                        title: (cell.interestManual ? '手填；默认 ' : '默认（分红记录合计） ') + fmtAmount(cell.autoInterest) +
                          (cell.interestManual ? '；清空恢复默认' : '；直接改会保存为手填'),
                        onCommit: (value) => commitAnnual(a.stock, y, 'interest', value, cell)
                      })),
                      h('td', {
                        key: a.stock.name + '-tax',
                        style: cell.taxManual ? { background: '#fff7e6' } : undefined
                      }, h(DivNumField, {
                        key: 'annual-' + a.stock.name + '-' + y + '-tax-' + fmtInputTax(cell.tax) + (cell.taxManual ? '-m' : '-a'),
                        text: fmtInputTax(cell.tax),
                        manual: cell.taxManual,
                        step: '0.01',
                        allowNegative: true,
                        title: (cell.taxManual ? '手填；默认 ' : '默认（红利税记录合计） ') + fmtTax(cell.autoTax) +
                          (cell.taxManual ? '；清空恢复默认' : '；直接改会保存为手填'),
                        onCommit: (value) => commitAnnual(a.stock, y, 'tax', value, cell)
                      })),
                      h('td', { key: a.stock.name + '-pct' }, cell.pct === null ? '—' : fmtPctValue(cell.pct))
                    ]
                  }))
                )
              }))
            )
          )
        : h('div', { className: 'pos-muted', style: { fontSize: 12 } }, '还没有可汇总的股票；录入分红/红利税，或在实时持有表里填上每10股预计分红并持有股份后，这里会出现年度汇总。')

      const waveModal = waveDialog
        ? h(Modal, {
            title: waveDialog.kind === 'add' ? '开一轮' : waveDialog.kind === 'close' ? '结束本轮' : '轮次改名',
            onClose: () => setWaveDialog(null),
            maxWidth: 560
          },
          waveDialog.kind === 'add'
            ? h('div', null,
                h('p', { style: { marginTop: 0 } }, '给「' + waveDialog.name + '」开新一轮。'),
                h('label', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                  '开始日期 ', h('input', {
                    type: 'date', className: 'pos-input', value: waveDialog.date, min: waveDialog.minDate || undefined,
                    onChange: (e) => setWaveDialog(Object.assign({}, waveDialog, { date: e.target.value }))
                  })
                ),
                h('p', { className: 'pos-note' },
                  '开始日期之后的买入/卖出会自动归入这一轮；要收拢更早的未分轮次成交，请用股票卡片上的「新建一轮并归入」。' +
                  (waveDialog.minDate ? '最早只能选上一轮的结束日期 ' + waveDialog.minDate + '。' : ''))
              )
            : waveDialog.kind === 'close'
              ? h('div', null,
                  h('p', { style: { marginTop: 0 } }, '结束「' + waveDialog.wave.label + '」？这一轮之后的成交不再归入。'),
                  h('div', { className: 'pos-div-summary', style: { background: '#f8fafc' } },
                    h('span', null, '剩余股数 ', h('b', null, fmtQty(waveDialog.wave.remainingQty))),
                    h('span', null, '浮盈数量 ', h('b', null, fmtQty(waveDialog.wave.floatQty))),
                    h('span', null, (waveDialog.wave.remainingQty <= 1e-9 && waveDialog.wave.unrecovered > 1e-9 ? '本轮亏损（不结转） ' : '未回本金额 '), h('b', null, money(waveDialog.wave.unrecovered))),
                    h('span', null, '现金盈利 ', h('b', null, money(waveDialog.wave.cashProfit)))
                  ),
                  h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 } },
                    '结束日期 ', h('input', {
                      type: 'date', className: 'pos-input', value: waveDialog.date, min: waveDialog.minDate || undefined,
                      onChange: (e) => setWaveDialog(Object.assign({}, waveDialog, { date: e.target.value }))
                    })
                  ),
                  h('p', { className: 'pos-note' },
                    '计入 ' + (/^\d{4}/.test(String(waveDialog.date || '')) ? String(waveDialog.date).slice(0, 4) : '—') +
                    ' 年浮盈；默认取最后一笔成交日，修改这里只决定计入哪一年，不会截断成交记录（年度表里也可手填覆盖）。')
                )
              : h('label', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                  '轮次名称 ', h('input', {
                    className: 'pos-input', value: waveDialog.label, maxLength: 20,
                    onChange: (e) => setWaveDialog(Object.assign({}, waveDialog, { label: e.target.value }))
                  })
                ),
          error ? h('div', { className: 'pos-error', style: { marginTop: 10 } }, error) : null,
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 } },
            h('button', { className: 'pos-btn', onClick: () => setWaveDialog(null) }, '取消'),
            h('button', { className: 'pos-btn primary', disabled: busy, onClick: submitWaveDialog },
              waveDialog.kind === 'add' ? '开一轮' : waveDialog.kind === 'close' ? '结束本轮' : '保存名称')
          )
        )
        : null

      const stockDeleteModal = deleteDialog
        ? h(Modal, { title: '移除 / 删除股票', onClose: () => setDeleteDialog(null), maxWidth: 560 },
            h('p', { style: { marginTop: 0 } }, '「' + deleteDialog + '」'),
            h('p', { className: 'pos-note' },
              '可以只把它从分红账本移除（持仓成本台的股票和成交保留，可恢复）；也可以连同持仓成本台的股票和全部成交一起删除，不可恢复。'),
            error ? h('div', { className: 'pos-error', style: { marginTop: 10 } }, error) : null,
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', marginTop: 14 } },
              h('button', { className: 'pos-btn', onClick: () => setDeleteDialog(null) }, '取消'),
              h('button', { className: 'pos-btn', disabled: busy, onClick: () => removeFromDividend(deleteDialog) }, '仅从本页移除'),
              h('button', {
                className: 'pos-btn',
                style: { color: '#b42318', borderColor: '#fecdca' },
                disabled: busy,
                onClick: () => deleteStockEverywhere(deleteDialog)
              }, '连同持仓一起删除')
            )
          )
        : null

      return h('div', { className: 'pos-root' },
        h('style', null, CSS),
        netOpen ? h(NetModal, {
          net,
          onChange: (next) => { setNet(next); writeNet(next) },
          onClose: () => setNetOpen(false)
        }) : null,
        h('div', { className: 'pos-wrap' },
          h('div', { className: 'pos-head' },
            h('div', null,
              h(PageTabs, { tab: 'dividend', onChange: props && props.onTab }),
              h('p', { className: 'pos-sub' }, '分红账本：买卖沿用持仓成本台同一份成交；按「轮次」结算投入、现金盈利和浮盈股数，再预测每年的分红。')
            ),
            h('div', { className: 'pos-head-actions' },
              h('button', { className: 'pos-icon-btn', title: '联网设置', onClick: () => setNetOpen(true) }, '⚙'),
              h('button', { className: 'pos-btn', onClick: load, disabled: busy }, '重新读取')
            )
          ),
          error ? h('div', {
            className: 'pos-error',
            style: { position: 'sticky', top: 0, zIndex: 10, background: '#fef3f2', border: '1px solid #fecdca', borderRadius: 8, padding: '8px 12px' }
          }, error) : null,

          h('div', { className: 'pos-card pos-div-section' },
            h('div', { className: 'pos-div-section-head' },
              h('div', null,
                h('h3', { className: 'pos-div-h3' }, '① 轮次账本'),
                h('p', { className: 'pos-note', style: { margin: '2px 0 0' } },
                  '每只股票可以分多轮；「结束本轮」后这一轮截止，只有还有剩余股数时才把剩余股数和未回本成本结转到下一轮，整轮清仓后的结果留在本轮。归档股票不参与本页。')
              ),
              h('div', { className: 'pos-div-actions' },
                h('button', { className: 'pos-mini', onClick: () => toggleSection('wave') }, collapsedSections.wave ? '展开' : '收起')
              )
            ),
            h('div', { className: 'pos-form pos-div-form', ref: formAnchorRef, style: collapsedSections.wave ? { display: 'none' } : undefined },
              h('span', { className: 'pos-muted' }, '记一笔'),
              h('input', {
                className: 'pos-input', list: 'pos-div-names', placeholder: '股票名称', value: form.name, ref: formNameRef,
                onChange: (e) => setForm(Object.assign({}, form, { name: e.target.value }))
              }),
              h('datalist', { id: 'pos-div-names' }, state.stocks.filter((s) => !s.archived && !isDividendHidden(s)).map((s) => h('option', { key: s.name, value: s.name }))),
              h('input', {
                type: 'date', className: 'pos-input', value: form.date,
                onChange: (e) => setForm(Object.assign({}, form, { date: e.target.value }))
              }),
              h('select', {
                className: 'pos-input', style: { width: 78 }, value: form.side,
                onChange: (e) => setForm(Object.assign({}, form, { side: e.target.value }))
              }, h('option', { value: '买入' }, '买入'), h('option', { value: '卖出' }, '卖出')),
              h('input', {
                className: 'pos-input num', type: 'number', step: '0.01', placeholder: '价格', value: form.price,
                onChange: (e) => setForm(Object.assign({}, form, { price: e.target.value }))
              }),
              h('input', {
                className: 'pos-input num', type: 'number', step: '1', placeholder: '数量', value: form.qty,
                onChange: (e) => setForm(Object.assign({}, form, { qty: e.target.value }))
              }),
              h('input', {
                className: 'pos-input num', type: 'number', step: '0.01', placeholder: '费用(可空)', value: form.fee,
                onChange: (e) => setForm(Object.assign({}, form, { fee: e.target.value }))
              }),
              h('button', { className: 'pos-btn primary', onClick: addTrade, disabled: busy }, '新增')
            ),
            h('p', { className: 'pos-note', style: collapsedSections.wave ? { display: 'none' } : undefined },
              !selectedStock
                ? (form.name.trim()
                    ? '新股票会按你输入的名字创建；第一笔先记为未分轮次，之后可以在下方卡片建成一轮。'
                    : '从持仓成本台已有的股票里选；没有的股票会按你输入的名字新建，先是未分轮次。')
                : selectedStock.archived
                  ? '这只股票已归档，请先到持仓成本台取消归档再记。'
                  : isDividendHidden(selectedStock)
                    ? '这只股票已从分红账本移除，先在下方恢复再记。'
                    : canJoin
                      ? '这笔会归入「' + selectedOpen.label + '」（进行中），并同步到持仓成本台。'
                      : selectedOpen
                        ? '成交日期早于本轮开始日，这笔会记为未分轮次。'
                        : selectedUnassignedCount > 0
                          ? '这只股票有 ' + selectedUnassignedCount + ' 笔未分轮次成交：在下方卡片点「新建一轮并归入」把历史成交收成一轮；或者点「＋ 开一轮」从现在开始新一轮。'
                          : '这只股票当前没有进行中的轮次：在下方卡片点「＋ 开一轮」；或者这笔先记为未分轮次。'),
            hiddenStocks.length
              ? h('details', { style: collapsedSections.wave ? { display: 'none' } : { marginTop: 10 } },
                  h('summary', { style: { cursor: 'pointer', fontSize: 12, color: '#667085' } }, '已从本页移除 ' + hiddenStocks.length + ' 只（点击展开恢复）'),
                  h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 } },
                    hiddenStocks.map((s) => h('button', {
                      key: s.name,
                      className: 'pos-mini',
                      disabled: busy,
                      onClick: () => restoreDividendStock(s.name)
                    }, '恢复 ' + s.name))
                  )
                )
              : null,
            h('div', { style: collapsedSections.wave ? { display: 'none' } : { marginTop: 12 } }, stocksSection.length ? stocksSection : h('div', { className: 'pos-muted' }, '还没有股票。可以在上方输入股票名称直接记一笔，或去持仓成本台新增。'))
          ),

          h('div', { className: 'pos-card pos-div-section' },
            h('div', { className: 'pos-div-section-head' },
              h('div', null,
                h('h3', { className: 'pos-div-h3' }, '② 实时持有表'),
                h('p', { className: 'pos-note', style: { margin: '2px 0 0' } },
                  '年份列 = 当年结束的轮次赚出的浮盈数量（直接改会变成手填）；黄底 = 手填，清空或填回自动值可恢复自动；预计分红收入 = 浮盈数量合计 × 每10股预计分红 ÷ 10。')
              ),
              h('div', { className: 'pos-div-actions' },
                h('label', { className: 'pos-div-check', style: collapsedSections.year ? { display: 'none' } : undefined },
                  h('input', { type: 'checkbox', checked: hideZero, onChange: (e) => setHideZero(e.target.checked) }),
                  '隐藏没有数据的股票'
                ),
                h('div', { className: 'pos-div-range', style: collapsedSections.year ? { display: 'none' } : undefined },
                  h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '年份'),
                  h('input', {
                    className: 'pos-input', type: 'number', value: range.start,
                    onChange: (e) => setRange(Object.assign({}, range, { start: e.target.value }))
                  }),
                  h('span', { className: 'pos-muted' }, '—'),
                  h('input', {
                    className: 'pos-input', type: 'number', value: range.end,
                    onChange: (e) => setRange(Object.assign({}, range, { end: e.target.value }))
                  }),
                  h('button', { className: 'pos-mini', onClick: applyRange, disabled: busy }, '应用')
                ),
                h('button', { className: 'pos-mini', onClick: () => toggleSection('year') }, collapsedSections.year ? '展开' : '收起')
              )
            ),
            h('div', { className: 'pos-table-wrap', style: collapsedSections.year ? { display: 'none' } : undefined },
              h('table', { className: 'pos-table pos-div-table' },
                h('thead', null, h('tr', null,
                  h('th', { className: 'pos-div-sticky' }, '名称'),
                  h('th', null, '每10股预计分红'), h('th', null, '预计分红收入'), h('th', null, '浮盈数量合计'),
                  years.map((y) => h('th', { key: y }, y + '年'))
                )),
                h('tbody', null,
                  yearTableRows.length
                    ? yearTableRows.concat([h('tr', { key: '__total', className: 'pos-div-total', style: { background: '#f8fafc', fontWeight: 600 } },
                        h('td', { className: 'pos-div-sticky' }, '合计'),
                        h('td', null, ''),
                        h('td', null, fmtAmount(totalIncome)),
                        h('td', null, fmtQty(totalFloat)),
                        years.map((y) => h('td', { key: y }, fmtQty(yearTotals[y])))
                      )])
                    : [h('tr', { key: '__empty' }, h('td', { colSpan: 5 + years.length, className: 'pos-muted' }, '没有可显示的股票'))]
                )
              )
            )
          ),

          h('div', { className: 'pos-card pos-div-section' },
            h('div', { className: 'pos-div-section-head' },
              h('div', null,
                h('h3', { className: 'pos-div-h3' }, '③ 年度汇总表'),
                h('p', { className: 'pos-note', style: { margin: '2px 0 0' } },
                  '默认分红 = 当年「分红」记录的入账金额合计；默认红利税 = 当年「红利税」记录合计（股息红利差异扣税）。只列出有分红/红利税记录、有手填值，或填了每10股预计分红且有年末持股的股票。分红、红利税可直接改：黄底 = 已保存的手填值，清空或改回默认值恢复默认。扣税占比 = 该股当年红利税 ÷ 该股当年分红。')
              ),
              h('div', { className: 'pos-div-actions' },
                h('button', { className: 'pos-mini', onClick: () => toggleSection('annual') }, collapsedSections.annual ? '展开' : '收起')
              )
            ),
            h('div', { style: collapsedSections.annual ? { display: 'none' } : undefined }, annualTable)
          ),

          h('p', { className: 'pos-note' },
            '浮盈数量口径：剩余股数 − 未回本金额 ÷ 买入均价；现金盈利和未回本金额按同一个现金净额的正负拆分，期初结转的现金盈利或未回本都会继续参与后面的轮次；「盈亏抵扣：否」时本轮只按本轮买入/卖出单独算，期初结转留到后续。只有归到轮次的买入/卖出参与计算，未分轮次成交和分红、红利税记录不进入轮次；年份范围外的轮次/手填不计入表格。年度汇总表按当年「分红」「红利税」记录汇总；手填值会保存，清空或改回默认值后继续用记录合计。')
        ),
        waveModal,
        stockDeleteModal
      )
    }

    function Page(props) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [priceMsg, setPriceMsg] = useState('')
      const [note, setNote] = useState('')
      const [net, setNet] = useState(readNet)
      const [netOpen, setNetOpen] = useState(false)
      const [expanded, setExpanded] = useState('')
      const [calcFor, setCalcFor] = useState('')
      const [groupOpen, setGroupOpen] = useState(false)
      const [feeOpen, setFeeOpen] = useState(false)
      const [headerOpen, setHeaderOpen] = useState(false)
      const [archiveOpen, setArchiveOpen] = useState(false)
      const [busy, setBusy] = useState(false)
      const [form, setForm] = useState({ name: '', date: today(), side: '买入', price: '', qty: '', fee: '' })
      const [noteFor, setNoteFor] = useState('')
      const [entryOpen, setEntryOpen] = useState(false)
      const [chartFor, setChartFor] = useState('')
      const [dataOpen, setDataOpen] = useState(false)
      const [selected, setSelected] = useState([])
      const toggleSelect = (name) => setSelected((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : prev.concat([name])))
      const removeSelected = () => {
        if (!selected.length) return
        if (!window.confirm('删除选中的 ' + selected.length + ' 只股票及其全部成交？不可恢复。')) return
        selected.forEach((name) => act('deleteStock', { name }))
        setSelected([])
      }
      const [entrySeed, setEntrySeed] = useState(null)

      const load = () => {
        fetch(API + '/state', { cache: 'no-store' })
          .then((res) => res.json())
          .then((json) => {
            if (!json.ok) throw new Error(json.error || '读取失败')
            setData(json)
            setError('')
          })
          .catch((err) => setError(String(err.message || err)))
      }

      useEffect(() => { load() }, [])

      useEffect(() => {
        const onState = (event) => {
          if (!event || !event.detail) return
          setData((prev) => (prev ? Object.assign({}, prev, { state: event.detail }) : prev))
        }
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener(STATE_EVENT, onState)
        return () => {
          if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener(STATE_EVENT, onState)
        }
      }, [])

      useEffect(() => {
        const onPaste = (e) => {
          if (entryOpen) return
          const items = Array.from((e.clipboardData && e.clipboardData.items) || [])
          const img = items.find((i) => i.type && i.type.startsWith('image/'))
          if (!img) return
          e.preventDefault()
          setEntrySeed({ file: img.getAsFile() })
          setEntryOpen(true)
        }
        const onDrop = (e) => {
          if (entryOpen) return
          const file = (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) || null
          if (!file) return
          e.preventDefault()
          setEntrySeed({ file })
          setEntryOpen(true)
        }
        const onDragOver = (e) => { if (e.dataTransfer && e.dataTransfer.types && e.dataTransfer.types.includes('Files')) e.preventDefault() }
        window.addEventListener('paste', onPaste)
        window.addEventListener('drop', onDrop)
        window.addEventListener('dragover', onDragOver)
        return () => {
          window.removeEventListener('paste', onPaste)
          window.removeEventListener('drop', onDrop)
          window.removeEventListener('dragover', onDragOver)
        }
      }, [entryOpen])

      const act = async (type, payload) => {
        setBusy(true)
        try {
          const res = await fetch(API + '/action', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ type, payload })
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '操作失败')
          setData((prev) => Object.assign({}, prev, { state: json.state }))
          broadcastState(json.state)
          return json
        } catch (err) {
          setError(String(err.message || err))
        } finally {
          setBusy(false)
        }
      }

      // 股票搜索（东财公开接口）：输入名字 → 选一个带代码的，避免同名重复
      const [stockHits, setStockHits] = useState([])
      const [stockPickOpen, setStockPickOpen] = useState(false)
      const searchTimer = useRef(null)
      const searchStock = (q) => {
        const query = String(q || '').trim()
        if (searchTimer.current) clearTimeout(searchTimer.current)
        if (query.length < 2) { setStockHits([]); setStockPickOpen(false); return }
        searchTimer.current = setTimeout(async () => {
          try {
            const res = await fetch(API + '/action', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ type: 'searchStocks', payload: { q: query } })
            })
            const json = await res.json()
            if (!json.ok) return
            setStockHits((json.results || []).slice(0, 8))
            setStockPickOpen(true)
          } catch { /* ignore */ }
        }, 250)
      }

      // 联网更新所有持仓的现价
      const updatePrices = async () => {
        setPriceMsg('取价中…')
        const res = await act('refreshPrices')
        if (!res) { setPriceMsg('更新失败：服务端可能还没重启（要彻底退出 DSH 再启动）'); return }
        const info = res.prices || {}
        const failed = (info.failed || []).slice(0, 3)
        setPriceMsg('已更新 ' + (info.updated || 0) + ' 只现价'
          + (info.failed && info.failed.length ? '；未更新：' + failed.join('、') + (info.failed.length > 3 ? ' 等' : '') : ''))
      }
      const state = data && data.state
      const rule = state ? state.feeRules.find((r) => r.id === state.activeFeeRule) || state.feeRules[0] : DEFAULT_RULE

      const view = useMemo(() => {
        if (!state) return null
        const stocks = state.stocks.map((s) => {
          const category = resolveCategory(rule, s)
          const rawRecords = s.records
          const records = calcRecords(s.records, category)
          const last = records.length ? records[records.length - 1] : null
          const cumQty = last ? last.cumQty : 0
          const cumInvest = last ? last.cumInvest : 0
          const mv = Number(s.price || 0) * cumQty
          return Object.assign({}, s, { records, rawRecords, cumQty, cumInvest, last, mv, category })
        })
        const visible = stocks.filter((s) => !s.archived)
        const totalMv = visible.reduce((sum, s) => sum + s.mv, 0)
        const groups = []
        const index = new Map()
        visible.forEach((s) => {
          const name = s.group || '未分组'
          if (!index.has(name)) { index.set(name, { name, stocks: [], mv: 0, pnl: 0 }); groups.push(index.get(name)) }
          const group = index.get(name)
          group.stocks.push(s)
          group.mv += s.mv
          group.pnl += Number(s.dayPnl || 0)
        })
        const groupOrder = state.groupOrder || []
        groups.sort((a, b) => {
          const ia = groupOrder.indexOf(a.name)
          const ib = groupOrder.indexOf(b.name)
          return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib)
        })
        groups.forEach((g) => {
          g.stocks.sort((a, b) => (a.order || 0) - (b.order || 0))
          g.pos = totalMv > 0 ? (g.mv / totalMv) * 100 : null
        })
        return { stocks, visible, archived: stocks.filter((s) => s.archived), groups, totalMv, names: stocks }
      }, [state, rule])

      if (error && !data) {
        return h('div', { className: 'pos-root' }, h('style', null, CSS),
          h('div', { className: 'pos-empty' }, h('p', null, '读取失败：' + error), h('button', { className: 'pos-btn', onClick: load }, '重试')))
      }
      if (!data || !view) {
        return h('div', { className: 'pos-root' }, h('style', null, CSS), h('div', { className: 'pos-empty' }, '加载中…'))
      }

      const columns = state.columns
      const shownColumns = columns.filter((c) => c.visible !== false)
      const colSpan = shownColumns.length + 1
      const customColumns = columns.filter((c) => !c.builtin).map((c) => {
        const field = ((state && state.positionsFields) || []).find((f) => f.key === c.key)
        return Object.assign({}, c, { expr: field ? field.expr : '', unit: field ? field.unit : '' })
      })
      const calcStock = calcFor ? view.stocks.find((s) => s.name === calcFor) : null

      const addTrade = async () => {
        if (!form.name.trim() || !form.price || !form.qty) return
        const dividend = form.side === '分红' || form.side === '红利税'
        const date = form.date || today()
        const time = form.time
          ? String(form.time).slice(0, 8)
          : (date === localToday() ? new Date().toTimeString().slice(0, 8) : '')
        const payload = dividend
          ? { name: form.name.trim(), date, time, side: form.side, amount: form.fee, code: form.code || '' }
          : { name: form.name.trim(), date, time, side: form.side, price: form.price, qty: form.qty, code: form.code || '' }
        if (!dividend && form.fee !== '') payload.feeOverride = form.fee
        await act('addTrade', payload)
        setForm(Object.assign({}, form, { price: '', qty: '', fee: '', time: '' }))
      }

      const saveGroups = async (draft) => {
        for (const name of Object.keys(draft)) {
          const stock = state.stocks.find((s) => s.name === name)
          if (!stock) continue
          const next = draft[name]
          if ((stock.group || '') !== (next.group || '').trim()) await act('setGroup', { name, group: next.group })
          if (String(stock.price ?? '') !== String(next.price)) await act('setPrice', { name, price: next.price })
          if (String(stock.dayPnl ?? '') !== String(next.dayPnl)) await act('setDayPnl', { name, dayPnl: next.dayPnl })
        }
        setGroupOpen(false)
      }

      const removeStock = (name) => {
        if (!window.confirm('删除「' + name + '」及其全部成交记录？此操作不可恢复。')) return
        act('deleteStock', { name })
      }

      const ledgerProps = (s) => ({
        stock: s,
        category: s.category,
        savedRows: state.calc[s.name],
        customColumns,
        onSetField: (name, key, value) => act('setField', { name, key, value }),
        onChart: (name) => setChartFor(name),
        colorSides: state.ui ? state.ui.colorSides !== false : true,
        onToggleColor: (on) => act('setUi', { colorSides: on }),
        onMoveRecord: (name, index, dir) => act('moveRecord', { name, index, dir }),
        onToggleExcluded: (name, index, excluded) => act('toggleExcluded', { name, index, excluded }),
        onUpdateRecord: (name, index, patch) => act('updateRecord', { name, index, patch }),
        onSetRecordColor: (name, index, color) => act('setRecordColor', { name, index, color }),
        onSetGroupColor: (name, groupLabel, color) => act('setGroupColor', { name, groupLabel, color }),
        onSetRecordTimes: (name, items) => act('setRecordsTime', { name, items }),
        ledgerLimit: state.ui ? state.ui.ledgerLimit : 50,
        onMarkGroup: (name, indexes, label) => act('setRecordsGroup', { name, indexes, groupId: 'g' + Date.now(), groupLabel: label, chartRule: true }),
        onClearGroup: (name, indexes) => act('clearRecordsGroup', { name, indexes }),
        onSetLedgerLimit: (n) => act('setUi', { ledgerLimit: n }),
        onSave: (rows) => act('saveCalc', { name: s.name, rows }),
        onDeleteRecord: (name, row, index) => act('deleteRecord', { name, index: typeof index === 'number' ? index : rawIndexOf(state, name, row), match: { date: row.date, time: row.time || '', side: row.side, price: row.price, qty: row.qty, amount: row.amount } })
      })

      const opsCell = (s) => h('td', null,
        s.archived
          ? h('button', { className: 'pos-link', onClick: (e) => { e.stopPropagation(); setArchiveOpen(true) } }, '查看')
          : h('button', { className: 'pos-link', onClick: (e) => { e.stopPropagation(); setCalcFor(s.name) } }, '测算'),

        s.archived ? null : h('button', { className: 'pos-link', onClick: (e) => { e.stopPropagation(); act('archiveStock', { name: s.name }) } }, '归档'),
        h('button', { className: 'pos-link danger', onClick: (e) => { e.stopPropagation(); removeStock(s.name) } }, '删除')
      )

      return h('div', { className: 'pos-root' },
        h('style', null, CSS),
        netOpen ? h(NetModal, {
          net,
          onChange: (next) => { setNet(next); writeNet(next) },
          onClose: () => setNetOpen(false)
        }) : null,
        h('div', { className: 'pos-wrap' },

          h('div', { className: 'pos-head' },
            h('div', null,
              h(PageTabs, { tab: 'positions', onChange: props && props.onTab }),
              h('p', { className: 'pos-sub' }, '只记你自己的持仓与成交，不含行情 · 数据目录 ' + (data.dataDir || ''))
            ),
            h('div', { className: 'pos-head-actions' },
              h('button', { className: 'pos-icon-btn', title: '联网设置', onClick: () => setNetOpen(true) }, '⚙'),
              h('button', { className: 'pos-btn', onClick: () => setFeeOpen(true) }, '费率'),
              h('button', { className: 'pos-btn', onClick: () => setDataOpen(true) }, '数据互通'),
              h('button', { className: 'pos-btn', onClick: load, disabled: busy }, '重新读取')
            )
          ),

          error ? h('div', { className: 'pos-error' }, error) : null,
          note ? h('div', { className: 'pos-note' }, note) : null,

          h('div', { className: 'pos-card pos-form' },
            h('span', { className: 'pos-muted' }, '记一笔'),
            h('div', { style: { position: 'relative' } },
              h('input', {
                className: 'pos-input', placeholder: '股票名称 / 代码', value: form.name, list: 'pos-names',
                onChange: (e) => {
                  setForm(Object.assign({}, form, { name: e.target.value, code: '' }))
                  searchStock(e.target.value)
                },
                onBlur: () => setTimeout(() => setStockPickOpen(false), 150)
              }),
              stockPickOpen && stockHits.length
                ? h('div', {
                    style: {
                      position: 'absolute', top: 34, left: 0, zIndex: 40, background: '#fff',
                      border: '1px solid #d0d5dd', borderRadius: 8, minWidth: 220, maxHeight: 220, overflow: 'auto',
                      boxShadow: '0 8px 20px rgba(16,24,40,.12)'
                    }
                  },
                  stockHits.map((hit) => h('button', {
                    key: hit.quoteId || hit.code,
                    className: 'pos-link',
                    style: { display: 'flex', width: '100%', textAlign: 'left', padding: '6px 10px', fontSize: 12, gap: 8, alignItems: 'center' },
                    onClick: () => {
                      setForm(Object.assign({}, form, { name: hit.name, code: hit.code }))
                      setStockPickOpen(false)
                      setStockHits([])
                    }
                  }, h('span', null, hit.name), h('span', { className: 'pos-muted', style: { fontSize: 11 } }, hit.code))))
                : null),
            h('datalist', { id: 'pos-names' }, view.names.map((s) => h('option', { key: s.name, value: s.name }))),
            h('input', { className: 'pos-input', type: 'date', value: form.date,
              onChange: (e) => setForm(Object.assign({}, form, { date: e.target.value })) }),
            h('input', { className: 'pos-input', type: 'time', step: '1', style: { width: 104 }, title: '成交时间（可空，今天的自动补）', value: form.time || '',
              onChange: (e) => setForm(Object.assign({}, form, { time: e.target.value })) }),
            h('select', { className: 'pos-select', value: form.side,
              onChange: (e) => setForm(Object.assign({}, form, { side: e.target.value })) },
              h('option', { value: '买入' }, '买入'), h('option', { value: '卖出' }, '卖出'), h('option', { value: '分红' }, '分红'), h('option', { value: '红利税' }, '红利税')),
            form.side === '分红' || form.side === '红利税'
              ? h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '金额', value: form.fee,
                  onChange: (e) => setForm(Object.assign({}, form, { fee: e.target.value })) })
              : h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '价格', value: form.price,
                  onChange: (e) => setForm(Object.assign({}, form, { price: e.target.value })) }),
            form.side === '分红' || form.side === '红利税'
              ? h('span', { className: 'pos-muted', style: { fontSize: 11 } }, form.side === '分红' ? '分红到账金额（会摊薄成本）' : '红利税金额（会增加成本）')
              : h('input', { className: 'pos-input num', type: 'number', step: '1', placeholder: '数量', value: form.qty,
                  onChange: (e) => setForm(Object.assign({}, form, { qty: e.target.value })) }),
            form.side === '分红' || form.side === '红利税'
              ? null
              : h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '费用(可空)', value: form.fee,
                  onChange: (e) => setForm(Object.assign({}, form, { fee: e.target.value })) }),
            h('button', { className: 'pos-btn primary', onClick: addTrade, disabled: busy }, '新增'),
            h('button', { className: 'pos-btn', onClick: () => { setEntrySeed(null); setEntryOpen(true) } }, '录入 (文件/截图)'),
          ),

          h('div', { className: 'pos-filters' },
            h('div', { className: 'pos-card pos-filter' },
              h('div', { className: 'pos-filter-head' },
                h('span', null, '分组管理'),
                h('button', { className: 'pos-mini', onClick: () => setGroupOpen(true) }, '编辑分组')
              ),
              h('div', { className: 'pos-chips' },
                view.groups.map((g) => h('span', { key: g.name, className: 'pos-chip' },
                  g.name, h('span', { className: 'n' }, String(g.stocks.length))))
              )
            ),
            h('div', { className: 'pos-card pos-filter' },
              h('div', { className: 'pos-filter-head' },
                h('span', null, '表头管理'),
                h('button', { className: 'pos-mini', onClick: updatePrices, title: '按股票代码去东财取最新价（需要联网）' }, '更新现价'),
                h('button', { className: 'pos-mini', onClick: () => setHeaderOpen(true) }, '管理表头'),
                priceMsg ? h('span', { className: 'pos-muted', style: { fontSize: 11, marginLeft: 8 } }, priceMsg) : null
              ),
              h('div', { className: 'pos-chips' },
                shownColumns.map((col) => h('span', { key: col.key, className: 'pos-chip' }, col.label))
              )
            )
          ),

          selected.length
            ? h('div', { className: 'pos-bulk' },
                h('span', null, '已选 ' + selected.length + ' 只'),
                h('button', { className: 'pos-btn', style: { color: '#b42318', borderColor: '#fecdca' }, onClick: removeSelected }, '删除所选'),
                h('button', { className: 'pos-btn', onClick: () => setSelected([]) }, '取消'))
            : null,

          h('div', { className: 'pos-table-wrap' },
            h('table', { className: 'pos-table' },
              h('thead', null, h('tr', null,
                shownColumns.map((col) => h('th', { key: col.key, title: col.desc || '' }, col.label)),
                h('th', null, '操作')
              )),
              h('tbody', null,
                view.groups.map((group) => [
                  h('tr', { key: 'g-' + group.name, className: 'pos-group' },
                    h('td', { colSpan: colSpan },
                      h('div', { className: 'pos-group-inner' },
                        h('span', { className: 'pos-tag', style: { color: '#b42318', borderColor: '#fecdca' } }, group.name || '未分组'),
                        h('span', null, '市值 ' + money(group.mv)),
                        h('span', { className: group.pnl >= 0 ? 'pos-up' : 'pos-down' }, signed(group.pnl)),
                        h('span', null, '仓位 ' + (group.pos === null ? '—' : group.pos.toFixed(2) + '%')),
                        h('span', { className: 'pos-muted' }, group.stocks.length + ' 只')
                      )
                    )
                  ),
                  ...group.stocks.map((s) => {
                    const isOpen = expanded === s.name
                    const rows = []
                    rows.push(h('tr', { key: 's-' + s.name, className: 'pos-row', onClick: () => setExpanded(isOpen ? '' : s.name) },
                      shownColumns.map((col) => {
                        if (col.key === 'note') {
                          return h('td', {
                            key: col.key,
                            className: 'pos-note-cell',
                            title: s.note || '点击添加备注',
                            onClick: (e) => { e.stopPropagation(); setNoteFor(s.name) }
                          }, s.note ? s.note : h('span', { className: 'pos-muted' }, '添加'))
                        }
                        if (col.key === 'stock') {
                          return h('td', { key: col.key },
                            h('input', {
                              type: 'checkbox', checked: selected.includes(s.name),
                              style: { marginRight: 6, verticalAlign: 'middle' },
                              onClick: (e) => e.stopPropagation(),
                              onChange: () => toggleSelect(s.name)
                            }),
                            s.name)
                        }
                        if (col.source) {
                          const value = s.published && s.published[col.key]
                          return h('td', { key: col.key }, value === undefined || value === '' ? h('span', { className: 'pos-muted' }, '—') : value)
                        }
                        return h('td', { key: col.key }, cellValue(s, col.key))
                      }),
                      opsCell(s)
                    ))
                    if (isOpen && !s.archived) {
                      rows.push(h('tr', { key: 'd-' + s.name, className: 'pos-detail' },
                        h('td', { colSpan: colSpan }, h('div', { className: 'pos-detail-box' }, h(Ledger, ledgerProps(s))))
                      ))
                    }
                    return rows
                  })
                ]),

                view.archived.length
                  ? h('tr', { key: 'archived-head', className: 'pos-group' },
                      h('td', { colSpan: colSpan },
                        h('div', { className: 'pos-group-inner' },
                          h('span', { className: 'pos-tag', style: { color: '#667085', borderColor: '#d0d5dd' } }, '已归档 ' + view.archived.length + ' 只'),
                          h('button', { className: 'pos-mini', onClick: () => setArchiveOpen(true) }, '查看归档持仓')
                        )))
                  : null
              )
            )
          ),

          view.visible.length === 0 ? h('div', { className: 'pos-empty' }, '还没有持仓，用上方的「记一笔」开始。') : null,

          h('p', { className: 'pos-note' },
            '费用按「费率」里的规则计算（默认东方财富：佣金万 2.5、最低 5 元；卖出印花税 0.05%；过户费 0.001%）。历史里写了费用就优先用记录值（* 号标注）。分红账本里有进行中的轮次时，新成交会自动归入该波。')
        ),

        noteFor ? h(NoteModal, {
          stock: view.stocks.find((s) => s.name === noteFor) || { name: noteFor, note: '' },
          onClose: () => setNoteFor(''),
          onSave: async (note) => { await act('setNote', { name: noteFor, note }); setNoteFor('') }
        }) : null,
        dataOpen ? h(DataModal, {
          onClose: () => setDataOpen(false),
          onImported: (nextState) => setData((prev) => Object.assign({}, prev, { state: nextState }))
        }) : null,
        chartFor ? h(ChartModal, {
          stock: view.stocks.find((s) => s.name === chartFor),
          state,
          onClose: () => setChartFor(''),
          onPatch: act
        }) : null,
        entryOpen ? h(EntryPanel, {
          stocks: view.stocks.filter((s) => !s.archived),
          state,
          seed: entrySeed,
          netAllowed: net.positions,
          onClose: () => { setEntryOpen(false); setEntrySeed(null) },
          onPatch: act,
          onImport: async (rows) => {
            const okRows = rows.filter((row) => !row.duplicate && !row.invalid)
            for (const r of okRows) {
              const dividend = r.side === '分红' || r.side === '红利税'
              const amountFallback = r.amount != null && r.amount !== ''
                ? r.amount
                : (Number(r.price) > 0 && Number(r.qty) > 0 ? Number(r.price) * Number(r.qty) : r.amount)
              const payload = dividend
                ? { name: r.name, date: r.date, time: r.time || '', side: r.side, amount: amountFallback }
                : { name: r.name, date: r.date, time: r.time || '', side: r.side, price: r.price, qty: r.qty }
              if (!dividend && r.fee !== '') payload.feeOverride = r.fee
              await act('addTrade', payload)
            }
            const names = Array.from(new Set(okRows.map((x) => x.name)))
            for (const name of names) await act('sortRecords', { name })
            const skipped = rows.length - okRows.length
            setNote('已导入 ' + okRows.length + ' 条' + (skipped ? '，跳过 ' + skipped + ' 条重复/无效' : ''))
            setEntryOpen(false)
            setEntrySeed(null)
          }
        }) : null,
        groupOpen ? h(GroupModal, {
          stocks: view.stocks,
          groupNames: Array.from(new Set(view.stocks.map((s) => s.group || ''))),
          groupOrder: state.groupOrder || [],
          categories: rule.categories || [],
          onVariant: (name, variant) => act('setVariant', { name, variant }),
          onMoveGroup: (order) => act('setGroupOrder', { order }),
          onMoveStock: (name, dir) => act('moveStock', { name, dir }),
          onClose: () => setGroupOpen(false),
          onSave: saveGroups
        }) : null,
        headerOpen ? h(HeaderModal, { state, onClose: () => setHeaderOpen(false), onPatch: act }) : null,
        feeOpen ? h(FeeModal, { state, onClose: () => setFeeOpen(false), onPatch: act }) : null,
        archiveOpen ? h(ArchiveModal, {
          stocks: view.archived,
          rule,
          state,
          customColumns,
          onSetField: (name, key, value) => act('setField', { name, key, value }),
        onChart: (name) => setChartFor(name),
          onClose: () => setArchiveOpen(false),
          onAct: act
        }) : null,

        calcStock ? h(Modal, { title: calcStock.name + ' · 历史记录与测算', onClose: () => setCalcFor('') },
          h(Ledger, ledgerProps(calcStock))
        ) : null
      )
    }

    /* ------------------------------------------------------------ 页签 */

    function PageTabs(props) {
      const { tab, onChange } = props
      const [visibleTabs] = useTabs()
      return h('div', { className: 'pos-tabs' },
        TAB_ITEMS.filter((item) => visibleTabs[item.key]).map((item) => h('button', {
          key: item.key,
          className: 'pos-tab' + (tab === item.key ? ' active' : ''),
          onClick: () => onChange && onChange(item.key)
        }, item.label))
      )
    }

    /* ------------------------------------------------------------ 理论库 */

    const THEORY_LABELS = { term: '名词解释', idea: '想法', strategy: '策略' }
    const RULE_OPS = ['>', '>=', '<', '<=', '==', '!=']

    // 处理规则弹窗的「快速补列」清单（group: common=常用，adv=进阶）
    const CALC_COLS = [
      { group: 'common', label: '量均20', hint: '过去 20 根总手均量', params: { op: 'volavg', source: '总手', period: 20, out: '量均20' } },
      { group: 'common', label: '量比', hint: '当前分钟量 ÷ 前 5 日同一分钟均量', params: { op: 'volratio', source: '总手', mode: 'sameMinute', days: 5, out: '量比' } },
      { group: 'common', label: 'RSI6', hint: '按收盘价算 RSI（周期 6；分时口径：每日重置、09:32 起出值）', params: { op: 'rsi', source: '收盘', period: 6, out: 'RSI6' } },
      { group: 'common', label: '均价线', hint: '当日累计成交额 ÷ 累计成交量', params: { op: 'vwap', amount: '金额', volume: '总手', unit: '手', out: '均价线' } },
      { group: 'common', label: '前低', hint: '当天此前的最低价', params: { op: 'lowest', source: '最低', mode: 'today', out: '前低' } },
      { group: 'common', label: 'MA5', hint: '收盘价 5 期均线', params: { op: 'ma', source: '收盘', period: 5, out: 'MA5' } },
      { group: 'common', label: 'MA10', hint: '收盘价 10 期均线', params: { op: 'ma', source: '收盘', period: 10, out: 'MA10' } },
      { group: 'common', label: 'MA20', hint: '收盘价 20 期均线', params: { op: 'ma', source: '收盘', period: 20, out: 'MA20' } },
      { group: 'common', label: 'MA60', hint: '收盘价 60 期均线', params: { op: 'ma', source: '收盘', period: 60, out: 'MA60' } },
      { group: 'common', label: '当日开盘价', hint: '当天第一根开盘价（逐日重复）', params: { op: 'dayopen', source: '开盘', out: '当日开盘价' } },
      { group: 'common', label: '日内开涨幅', hint: '（收盘−当日开盘）/当日开盘×100', params: { op: 'openchg', source: '开盘', target: '收盘', out: '日内开涨幅' } },
    ]

    // 每个快速补列字段的默认释义 / 公式（扳手弹窗里没存过释义时用它兜底）
    const CALC_META = {
      量均20: { desc: '过去 20 根「总手」的平均成交量，用来判断当前这根放量还是缩量', formula: '量均20 = 前 20 根总手的算术平均（不足 20 根留空）' },
      量比: { desc: '当前分钟成交量 ÷ 过去 5 个交易日同一分钟的平均量（分时量比口径）', formula: '量比 = 当前总手 / 同一分钟前 5 日均量；没有同分钟历史时留空' },
      RSI6: { desc: '分时：每日重置、初始为 0，09:32 起出值；日线：连续计算（东财 / 通达信口径）', formula: 'RSI6 = SMA(MAX(收盘−前收,0),6,1) / SMA(ABS(收盘−前收),6,1) × 100' },
      均价线: { desc: '当日累计成交额 ÷ 累计成交量（总手按「手」×100 变股）；金额是万元时会用收盘价自动校准', formula: '均价线 = Σ金额 / Σ(总手×100)，每天开盘重置' },
      前低: { desc: '当天此前出现过的最低价（当天第一根用昨天的低点）', formula: '前低 = min(最低)，逐日重置' },
      MA5: { desc: '收盘价 5 期简单均线（分钟表就是 5 分钟）', formula: 'MA5 = 前 5 根收盘的算术平均' },
      MA10: { desc: '收盘价 10 期简单均线', formula: 'MA10 = 前 10 根收盘的算术平均' },
      MA20: { desc: '收盘价 20 期简单均线', formula: 'MA20 = 前 20 根收盘的算术平均' },
      MA60: { desc: '收盘价 60 期简单均线', formula: 'MA60 = 前 60 根收盘的算术平均' },
      当日开盘价: { desc: '当天第一根的开盘价，同一天每根都一样；日K表就是当天开盘', formula: '当日开盘价 = 每天第一根的开盘' },
      日内开涨幅: { desc: '（收盘 − 当日开盘价）/ 当日开盘价 × 100，按每天第一根开盘为基准', formula: '(收盘 − 当日开盘价) / 当日开盘价 × 100' },
      每日开涨幅: { desc: '（收盘 − 当日开盘价）/ 当日开盘价 × 100，按每天第一根开盘为基准', formula: '(收盘 − 当日开盘价) / 当日开盘价 × 100' },
      分钟号: { desc: '当天第几根 K 线（从 1 开始，跨日重置）', formula: '分钟号 = 当天累计根数' }
    }
    const COND_UNIT_OPTIONS = ['', '%', '元', '手', '股', '根', '数量', '次']
    const CONDITION_DEFAULT_UNITS = {
      涨幅: '%', 振幅: '%', '换手%': '%', 日内开涨幅: '%', 每日开涨幅: '%',
      持仓涨幅: '%', 持仓跌幅: '%', 最高浮盈: '%', 最大浮亏: '%', 回撤: '%',
      开盘: '元', 最高: '元', 最低: '元', 收盘: '元', 现价: '元', 成本价: '元', 持仓成本: '元',
      入场价: '元', 持仓最高价: '元', 持仓最低价: '元', 当日开盘价: '元', 均价线: '元',
      MA5: '元', MA10: '元', MA20: '元', MA60: '元', 总手: '手', 量均20: '手',
      持有根数: '根', 成交次数: '次'
    }
    const condDefaultUnit = (field) => CONDITION_DEFAULT_UNITS[String(field || '').trim()] || ''

    function evalStrategy(strategy, values) {
      if (!strategy || !Array.isArray(strategy.rules)) return strategy && strategy.otherwise ? strategy.otherwise : ''
      const vals = values || {}
      const eq = (a, b) => {
        const na = Number(a)
        const nb = Number(b)
        if (Number.isFinite(na) && Number.isFinite(nb)) return na === nb
        return String(a) === String(b)
      }
      const cmp = (left, op, right) => {
        if (left === undefined || left === null || left === '') return false
        const a = Number(left)
        const b = Number(right)
        const numeric = Number.isFinite(a) && Number.isFinite(b)
        if (op === '==') return eq(left, right)
        if (op === '!=') return !eq(left, right)
        if (!numeric) return false
        if (op === '>') return a > b
        if (op === '>=') return a >= b
        if (op === '<') return a < b
        if (op === '<=') return a <= b
        return false
      }
      for (const rule of strategy.rules) {
        const when = Array.isArray(rule.when) ? rule.when : []
        if (when.length && when.every((c) => cmp(vals[c.key], c.op, c.value))) return rule.output
      }
      return strategy.otherwise || ''
    }

    /* ------------------------------------------------ 27 组合评价（量比/换手/振幅） */

    function bandOf(value, low, mid) {
      const n = value === undefined || value === null || value === '' ? NaN : Number(value)
      if (!Number.isFinite(n)) return ''
      if (n <= low) return '低'
      if (n <= mid) return '中'
      return '高'
    }

    function eval27Row(rules, values) {
      const r = rules || {}
      const vol = r.volume || { low: 0.8, mid: 3 }
      const list = r.industries || []
      const ind = list.find((i) => i.name === values.f_industry) ||
        list.find((i) => i.name === '默认') ||
        { name: '默认', turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 4 }
      const volBand = bandOf(values.f_vol, Number(vol.low), Number(vol.mid))
      const turnBand = bandOf(values.f_turn, Number(ind.turnLow), Number(ind.turnMid))
      const ampBand = bandOf(values.f_amp, Number(ind.ampLow), Number(ind.ampMid))
      const combo = (r.combos || []).find((c) => c.vol === volBand && c.turn === turnBand && c.amp === ampBand) || null
      return { volBand, turnBand, ampBand, combo, industry: ind.name }
    }

    // 字段引擎：按标准依赖递归计算（band 标准依赖数值/行业，combo 标准依赖三个 band 标准）
    function computeStandard(standards, id, values, seen) {
      const list = standards || []
      const std = list.find((s) => s.id === id)
      if (!std) return {}
      const guard = seen || []
      if (guard.includes(id)) return {}
      const ctx = Object.assign({}, values)
      for (const input of std.inputs || []) {
        if (input.type === 'standard' && input.ref) {
          const sub = computeStandard(list, input.ref, values, guard.concat(id))
          ctx[input.key] = sub.band !== undefined ? sub.band : ''
        }
      }
      if (std.kind === 'band') {
        const first = (std.inputs || []).find((i) => i.type !== 'standard') || { key: '' }
        const n = values[first.key] === undefined || values[first.key] === '' ? NaN : Number(values[first.key])
        const engine = std.engine || {}
        let low = 0.8
        let mid = 3
        if (engine.mode === 'industry') {
          const inds = engine.industries || []
          const name = values[engine.industryInput || 'industry']
          const hit = inds.find((i) => i.name === name) || inds.find((i) => i.name === '默认')
          if (hit) { low = Number(hit.low); mid = Number(hit.mid) }
        } else if (engine.thresholds) {
          low = Number(engine.thresholds.low)
          mid = Number(engine.thresholds.mid)
        }
        const band = !Number.isFinite(n) ? '' : n <= low ? '低' : n <= mid ? '中' : '高'
        return { band }
      }
      if (std.kind === 'combo') {
        const combos = (std.engine && std.engine.combos) || []
        const c = combos.find((x) => x.vol === ctx.volBand && x.turn === ctx.turnBand && x.amp === ctx.ampBand) || null
        return c ? { id: c.id, meaning: c.meaning, value: c.value, score: c.score } : {}
      }
      return {}
    }

    function eval27ViaStandards(standards, comboId, values) {
      const vol = computeStandard(standards, 'std-band-vol', values)
      const turn = computeStandard(standards, 'std-band-turn', values)
      const amp = computeStandard(standards, 'std-band-amp', values)
      const combo = computeStandard(standards, comboId || 'std-27', Object.assign({}, values, {
        volBand: vol.band || '', turnBand: turn.band || '', ampBand: amp.band || ''
      }))
      return {
        volBand: vol.band || '',
        turnBand: turn.band || '',
        ampBand: amp.band || '',
        combo: combo.id ? { id: combo.id, meaning: combo.meaning, value: combo.value, score: combo.score } : null
      }
    }

    function TheoryIcon(props) {
      const size = props?.size || 16
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M2.5 3.2c2-.6 4-.6 5.5.4v9c-1.5-1-3.5-1-5.5-.4v-9Z', stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'M13.5 3.2c-2-.6-4-.6-5.5.4v9c1.5-1 3.5-1 5.5-.4v-9Z', stroke: 'currentColor', strokeWidth: 1.2 })
      )
    }

    const BEFORE = ['冷静', 'FOMO', '恐慌', '犹豫']
    const AFTER = ['踏实', '焦虑', '后悔']
    const STAGES = ['突破期', '回踩期', '震荡期']

    // 灵感卡片分类（避雷 = 亏钱/踩坑后记下的「别再这样」）
    const INBOX_TAGS = [
      { key: 'idea', label: '想法', bg: '#fff7e6', border: '#f3d19e', fg: '#b45309' },
      { key: 'term', label: '名词', bg: '#eef4ff', border: '#c7d2fe', fg: '#2457d6' },
      { key: 'avoid', label: '避雷', bg: '#fee2e2', border: '#fecaca', fg: '#b42318' }
    ]

    // 策略卡的量化动作：买入 / 卖出 / 等待（与持仓页一致：买入红、卖出绿）
    const CARD_ACTIONS = [
      { key: 'buy', label: '买入', color: '#b42318' },
      { key: 'sell', label: '卖出', color: '#047857' },
      { key: 'wait', label: '等待', color: '#667085' }
    ]
    const actionOf = (key) => CARD_ACTIONS.find((a) => a.key === key) || CARD_ACTIONS[2]
    // 情景：单根（conditions）或时序（steps：锚点 offset=0 + 后续偏移）
    const cardEntryGroups = (card) => (Array.isArray(card && card.entryGroups) && card.entryGroups.length
      ? card.entryGroups
      : [{ logic: 'and', conditions: (card && card.conditions) || [] }])
    const cardExitGroups = (card) => (Array.isArray(card && card.exitGroups) && card.exitGroups.length
      ? card.exitGroups
      : [{ logic: (card && card.exitLogic) === 'or' ? 'or' : 'and', conditions: (card && card.exitConditions) || [] }])
    const scenarioStepsOf = (g) => (Array.isArray(g && g.steps) && g.steps.length ? g.steps : null)
    const scenarioCondCount = (g) => {
      const steps = scenarioStepsOf(g)
      if (steps) return steps.reduce((n, s) => n + ((s && s.conditions) || []).length, 0)
      return ((g && g.conditions) || []).length
    }
    const scenarioHasOffsets = (g) => (Array.isArray(g && g.steps) && g.steps.some((s) => Number(s.offset) > 0))
    // 历史测算的规则列：直接显示保存下来的规则快照文本（不是摘要）
    const condDisplayText = (c) => {
      const lagText = (n) => (Number(n) > 0 ? '前' + Number(n) + '根' : '')
      const unit = !c.refField
        ? (c.valueUnit !== undefined && c.valueUnit !== null ? c.valueUnit : condDefaultUnit(c.field))
        : ''
      const right = c.calcExpr
        ? '计算类（' + c.calcExpr + '）'
        : (c.refField
            ? lagText(c.refOffset) + c.refField + ' × ' + (c.refFactor === undefined || c.refFactor === null ? 1 : c.refFactor)
            : ((String(c.value === undefined || c.value === null ? '' : c.value) || '—') + (unit && String(c.value === undefined || c.value === null ? '' : c.value).trim() !== '' ? unit : '')))
      return lagText(c.fieldOffset) + (c.field || '—') + ' ' + (c.op || '') + ' ' + right + (c.enabled === false ? '（不应用）' : '')
    }
    const stepDisplayText = (s) => (Number(s.offset) === 0 ? '锚点（+0根，' : '锚点后+' + s.offset + '根（') + (s.logic === 'or' ? '或' : '且') + '）：' + (s.conditions || []).map(condDisplayText).join(s.logic === 'or' ? ' 或 ' : ' 且 ')
    const scenarioDisplayText = (g) => {
      const steps = scenarioStepsOf(g)
      return steps ? steps.map(stepDisplayText).join('；') : (g.conditions || []).map(condDisplayText).join(g.logic === 'or' ? ' 或 ' : ' 且 ')
    }
    const ruleSnapshotOfRun = (run) => {
      let s = run && run.ruleSnapshot
      if (typeof s === 'string') {
        try { s = JSON.parse(s) } catch { s = null }
      }
      return s && typeof s === 'object' ? s : null
    }
    const ruleBaseSnapshotOfRun = (run) => {
      let s = run && run.ruleBaseSnapshot
      if (typeof s === 'string') {
        try { s = JSON.parse(s) } catch { s = null }
      }
      return s && typeof s === 'object' ? s : null
    }
    const ruleTextsOfRun = (run) => {
      const s = ruleSnapshotOfRun(run)
      if (!s) return null
      const filters = (s.filters || []).map(condDisplayText).filter(Boolean).join(' 且 ')
      const groupText = (groups) => {
        const list = (Array.isArray(groups) ? groups : []).map(scenarioDisplayText).filter(Boolean)
        return list.length ? list.map((t, i) => (list.length > 1 ? '情景' + (i + 1) + '：' : '') + t).join('；') : ''
      }
      const stopList = (s.stopConditions || []).map(condDisplayText).filter(Boolean)
      if (s.noOvernight) stopList.push('当日结束')
      return {
        filters: filters || '无',
        entry: groupText(s.entryGroups) || '无',
        exit: groupText(s.exitGroups) || '无',
        stop: stopList.length ? stopList.join(' 或 ') : '无'
      }
    }
    // 策略卡的「类型」：按有没有入场/出场条件推导（不再依赖 action 下拉）
    const cardTypeLabel = (card) => {
      if (card.action === 'sell') return '信号测试-卖出'
      const hasIn = cardEntryGroups(card).some((g) => scenarioCondCount(g) > 0)
      const hasOut = cardExitGroups(card).some((g) => scenarioCondCount(g) > 0)
      if (hasIn && hasOut) return '实盘策略'
      if (hasIn) return '信号测试-买入'
      if (hasOut) return '信号测试-卖出'
      return '空策略'
    }
    const CARD_TYPE_FILTERS = [
      { key: 'real', label: '实盘策略', color: '#2457d6' },
      { key: 'buy', label: '买入', color: '#b42318' },
      { key: 'sell', label: '卖出', color: '#047857' },
      { key: 'wait', label: '空策略', color: '#667085' }
    ]
    const MAIN_TYPE_OPTIONS = ['游资', '机构', '量化', '散户', '混合']
    // 同花顺导出数据的固定字段顺序（无论什么周期都是这 11 个）
    const THS_FIELDS = ['时间', '开盘', '最高', '最低', '收盘', '涨幅', '振幅', '总手', '金额', '换手%', '成交次数']
    // 策略卡里的「持仓计算类」动态字段（回测时按每笔持仓临时计算，不是数据表列）
    const HOLDING_CALC_FIELDS = [
      { label: '现价', type: 'number', unit: '', desc: '当前 K 线的价格（取回测表单里自动识别的价格列）', formula: '现价 = 当前根的价格列值' },
      { label: '成本价', type: 'number', unit: '', desc: '本次入场成本：入场成交价加滑点，再乘（1 + 买入佣金 + 买入印花税 + 过户费 + 其他费率）', formula: '成本价 =（入场成交价 + 单边滑点）×（1 + 买入侧费率合计）' },
      { label: '入场价', type: 'number', unit: '', desc: '本次实际成交价（不含滑点、手续费）', formula: '入场价 = 入场那根的成交价（按持仓周期里的买入时点）' },
      { label: '持仓涨幅', type: 'number', unit: '%', desc: '现价相对成本价的涨幅', formula: '（现价 ÷ 成本价 − 1）× 100' },
      { label: '持仓跌幅', type: 'number', unit: '%', desc: '现价相对成本价的跌幅', formula: '（1 − 现价 ÷ 成本价）× 100' },
      { label: '持有根数', type: 'number', unit: '根', desc: '入场后经过了几根 K 线（入场那根为 0）', formula: '持有根数 = 当前根序号 − 入场根序号' },
      { label: '持仓最高价', type: 'number', unit: '', desc: '入场以来出现过的最高价（优先用表里的「最高」列）', formula: '持仓最高价 = max(入场以来每根的最高价)' },
      { label: '持仓最低价', type: 'number', unit: '', desc: '入场以来出现过的最低价（优先用表里的「最低」列）', formula: '持仓最低价 = min(入场以来每根的最低价)' },
      { label: '最高浮盈', type: 'number', unit: '%', desc: '入场以来最高价相对成本价的涨幅', formula: '（持仓最高价 ÷ 成本价 − 1）× 100' },
      { label: '最大浮亏', type: 'number', unit: '%', desc: '入场以来最低价相对成本价的跌幅', formula: '（1 − 持仓最低价 ÷ 成本价）× 100' },
      { label: '回撤', type: 'number', unit: '%', desc: '从入场以来最高价回落了多少', formula: '（1 − 现价 ÷ 持仓最高价）× 100' }
    ]
    const TIME_SLOT_OPTIONS = ['早盘（9:35-10:30）', '上午（10:30-11:30）', '午后（13:00-14:30）', '尾盘（14:30-15:00）', '全天（9:30-15:00）']
    const TIME_PERIOD_OPTIONS = ['分时', '日线', '周线', '月线']
    const toggleInList = (list, value) => {
      const arr = Array.isArray(list) ? list.slice() : []
      const at = arr.indexOf(value)
      if (at >= 0) arr.splice(at, 1)
      else arr.push(value)
      return arr
    }
    // 适用时间类别：勾「全天」= 早盘/上午/午后/尾盘全部勾上；四个都勾上时自动带上「全天」
    const toggleTimeSlot = (list, value) => {
      const arr = Array.isArray(list) ? list.slice() : []
      const all = TIME_SLOT_OPTIONS[TIME_SLOT_OPTIONS.length - 1]
      if (value === all) return arr.includes(all) ? [] : TIME_SLOT_OPTIONS.slice()
      const at = arr.indexOf(value)
      if (at >= 0) arr.splice(at, 1)
      else arr.push(value)
      const parts = TIME_SLOT_OPTIONS.filter((v) => v !== all)
      const complete = parts.every((v) => arr.includes(v))
      return complete ? TIME_SLOT_OPTIONS.slice() : arr.filter((v) => v !== all)
    }
    // 策略卡编辑器里这几段说明收进「标题」旁边的 ⓘ 弹窗（原来直接铺在表单里占地方）
    const CARD_EDITOR_HELP = [
      '字段下拉里的「持仓计算类」是回测时按每笔持仓临时算的（现价 / 成本价 / 入场价 / 持有根数 / 最高浮盈 / 回撤…），不是数据库「持仓」表或持仓页的列。',
      '条件行里的「字段取前 / 比较列取前」：以这条条件所在的那一根为基准，0/空=本根，1=前1根；它只读那个字段/比较列的历史值，不是这一根的序号（序号写在上面的「锚点后第 N 根」）。例：字段[均价线] > 比较列[均价线]、比较列取前=1 → 本根均价线 > 前1根均价线。持仓计算类字段不支持取前N根，跨日/跨午休按上一根有效K线算。',
      '一条条件 = 字段 + 字段取前，比较符，取值。取值用「取值方式」下拉切固定值 / 比较列×系数 / 计算类，只显示当前方式；固定值可标单位（% / 元 / 手 / 股 / 根 / 数量 / 次，只标明口径、不自动换算），比较列可填取前根数和 ×倍数。百分比条件请选百分比字段（如日内开涨幅）再写固定值。取消勾选「应用」后这条条件保留，但回测时暂时跳过。',
      '「计算类」可直接写字段和数字的算式（+ - * / 和括号），例如 入场价 + 0.6 表示比入场价高 6 毛卖出、成本价 × 1.05 表示比成本高 5%、(最高 + 最低) / 2。持仓计算类字段（现价 / 成本价 / 入场价 / 持仓涨幅 / 持有根数 / 回撤…）和其他表字段都能写进算式；写错字段名回测时会报错。'
    ]
    const checkRow = (label, options, values, onToggle) => h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' } },
      h('strong', { style: { fontSize: 12, whiteSpace: 'nowrap', minWidth: 92 } }, label),
      options.map((v) => h('label', { key: v, style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: (values || []).includes(v), onChange: () => onToggle(v) }),
        h('span', null, v))))
    const cardTypeKey = (card) => {
      const label = cardTypeLabel(card)
      if (label === '实盘策略') return 'real'
      if (label === '信号测试-买入') return 'buy'
      if (label === '信号测试-卖出') return 'sell'
      return 'wait'
    }

    // 规则来源：区分 手动 / 导入 / AI / 联网
    const STD_SOURCES = [
      { key: 'manual', label: '手动编辑' },
      { key: 'import', label: '导入' },
      { key: 'ai', label: 'AI 识别' },
      { key: 'web', label: '联网获取' }
    ]
    const sourceLabel = (mode) => (STD_SOURCES.find((s) => s.key === mode) || STD_SOURCES[0]).label

    // 数据库：自定义数据集，字段类型 + 行 + 标签，全部本地手动录入（不联网取数）
    const DB_TYPES = [
      { key: 'text', label: '文本' },
      { key: 'number', label: '数值' },
      { key: 'date', label: '日期' },
      { key: 'enum', label: '单选' }
    ]
    const uid = (prefix) => prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6)

    // 简易 CSV/TSV 行解析（支持双引号包裹）
    function splitCsvLine(line, delim) {
      const out = []
      let cur = ''
      let quoted = false
      for (let i = 0; i < line.length; i++) {
        const ch = line[i]
        if (quoted) {
          if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
          else if (ch === '"') quoted = false
          else cur += ch
        } else if (ch === '"') quoted = true
        else if (ch === delim) { out.push(cur); cur = '' }
        else cur += ch
      }
      out.push(cur)
      return out
    }

    function cardStats(card, logs) {
      const mine = (logs || []).filter((l) => l.cardId === card.id)
      const wins = mine.filter((l) => Number(l.pnl) > 0).length
      const ratios = mine.map((l) => Number(l.pnlRatio)).filter((n) => Number.isFinite(n))
      const plannedCount = mine.filter((l) => l.planned === true).length
      const lastDate = mine.map((l) => String(l.date || '')).sort().slice(-1)[0] || ''
      return {
        refs: mine.length,
        wins,
        winrate: mine.length ? Math.round((wins / mine.length) * 100) : null,
        avgRatio: ratios.length ? (ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(2) : '—',
        plannedRate: mine.length ? Math.round((plannedCount / mine.length) * 100) : null,
        lastDate
      }
    }

    function backtestCardStats(card, runs) {
      const mine = (runs || []).filter((r) => r && r.cardId === card.id)
      let samples = 0
      let wins = 0
      let weightedPayoff = 0
      let payoffWeight = 0
      for (const run of mine) {
        const sum = (run && run.summary) || {}
        const nRaw = sum.trades !== undefined ? sum.trades : (sum.signals !== undefined ? sum.signals : sum.computed)
        const n = Number(nRaw)
        const count = Number.isFinite(n) && n > 0 ? n : 0
        samples += count
        const w = Number(sum.wins)
        wins += Number.isFinite(w) ? w : (count && Number.isFinite(Number(sum.winRate)) ? Math.round(Number(sum.winRate) * count) : 0)
        const p = Number(sum.payoff)
        if (Number.isFinite(p) && count > 0) {
          weightedPayoff += p * count
          payoffWeight += count
        }
      }
      return {
        refs: mine.length,
        samples,
        wins,
        winRate: samples ? wins / samples : null,
        payoff: payoffWeight ? weightedPayoff / payoffWeight : null
      }
    }
    const CARD_METRIC_TIPS = {
      回测验证: '关联的回测记录数（最多保留最近 500 次）；括号内是这些回测的总样本笔数',
      回测胜率: '所有关联回测的胜场 ÷ 总样本（交易笔数或信号次数），括号为 胜场/样本',
      回测盈亏比: '各次回测的平均盈利 ÷ 平均亏损，按各次回测样本数加权',
      交易验证: '关联的交易日志条数',
      交易胜率: '交易日志里盈利笔数 ÷ 总笔数',
      交易盈亏比: '交易日志的平均盈亏比'
    }

    // 回测得时间显示：分时表显示到分钟（YYYY-MM-DD HH:MM），日线只显示日期
    function fmtWhen(value) {
      const s = String(value || '').trim()
      if (!s) return '—'
      const hit = s.match(/^\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T](\d{1,2}:\d{2})/)
      if (hit) return s.slice(0, 10) + ' ' + hit[1].padStart(5, '0')
      return s.length >= 16 ? s.slice(0, 16) : s
    }

    // ISO 时间（服务端存的是 UTC）→ 本地 YYYY-MM-DD HH:MM
    function fmtLocal(value) {
      const s = String(value || '').trim()
      if (!s) return '—'
      const d = new Date(s)
      if (Number.isNaN(d.getTime())) return s.slice(0, 16).replace('T', ' ')
      const p = (n) => String(n).padStart(2, '0')
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
    }
    function fmtBatchTime(value) {
      const s = String(value || '').trim()
      if (!s) return '—'
      const d = new Date(s)
      if (Number.isNaN(d.getTime())) return s.slice(0, 19).replace('T', ' ')
      const p = (n) => String(n).padStart(2, '0')
      return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
    }

    // 一笔回测附近的 K 线（买 / 卖 / 条件命中），纯 SVG，不依赖图表库
    function TradeChart(props) {
      const [pickIdx, setPickIdx] = useState(-1)
      const [hoverIdx, setHoverIdx] = useState(-1)
      const win = props && props.win
      if (!win || !Array.isArray(win.bars) || !win.bars.length) return null
      const bars = win.bars
      const step = 14
      const padL = 10
      const padR = 58
      const padT = 30
      const padB = 36
      const W = Math.max(420, padL + bars.length * step + padR)
      const H = 300
      const highs = bars.map((b) => Number(b.h)).filter((n) => Number.isFinite(n))
      const lows = bars.map((b) => Number(b.l)).filter((n) => Number.isFinite(n))
      const vwalks = bars.map((b) => Number(b.vwap)).filter((n) => Number.isFinite(n))
      const hasVwap = vwalks.length > 0
      if (!highs.length || !lows.length) return null
      const max = Math.max.apply(null, highs.concat(vwalks))
      const min = Math.min.apply(null, lows.concat(vwalks))
      const span = max - min || Math.max(0.01, Math.abs(max) * 0.01)
      const yOf = (p) => padT + (max - p) / span * (H - padT - padB)
      const xOf = (i) => padL + i * step + step / 2
      const nodes = []
      const entryBar = win.entry >= 0 ? bars[win.entry] : null
      const exitBar = win.exit >= 0 ? bars[win.exit] : null
      bars.forEach((b, i) => {
        if (!b.hit) return
        nodes.push(h('rect', { key: 'hit' + i, x: xOf(i) - step / 2, y: padT, width: step, height: H - padT - padB, fill: '#eef4ff' }))
      })
      const priceLine = (bar, color, key) => {
        if (!bar) return null
        const price = Number(bar.c)
        if (!Number.isFinite(price)) return null
        return h('g', { key: 'pl' + key },
          h('line', {
            x1: padL, x2: W - padR, y1: yOf(price), y2: yOf(price),
            stroke: color, strokeWidth: 1, strokeDasharray: '4 3', opacity: 0.55
          }),
          h('text', { x: W - padR + 4, y: yOf(price) + 3, fontSize: 9, fill: color }, price.toFixed(2)))
      }
      nodes.push(priceLine(entryBar, '#b42318', 'buy'))
      nodes.push(priceLine(exitBar, '#047857', 'sell'))
      bars.forEach((b, i) => {
        const o = Number(b.o)
        const c = Number(b.c)
        const hi = Number(b.h)
        const lo = Number(b.l)
        if (![o, c, hi, lo].every(Number.isFinite)) return
        const up = c >= o
        const color = up ? '#b42318' : '#047857'
        nodes.push(h('line', { key: 'w' + i, x1: xOf(i), x2: xOf(i), y1: yOf(hi), y2: yOf(lo), stroke: color, strokeWidth: 1 }))
        nodes.push(h('rect', {
          key: 'b' + i, x: xOf(i) - 4, y: yOf(Math.max(o, c)), width: 8,
          height: Math.max(1, Math.abs(yOf(o) - yOf(c))),
          fill: up ? '#fff' : color, stroke: color, strokeWidth: 1
        }))
      })
      const marker = (bar, isBuy) => {
        if (!bar) return null
        const price = Number(bar.c)
        const x = xOf(bars.indexOf(bar))
        const color = isBuy ? '#b42318' : '#047857'
        const y = isBuy
          ? Math.min(H - padB - 2, yOf(Number(bar.l)) + 16)
          : Math.max(padT + 2, yOf(Number(bar.h)) - 16)
        return h('g', { key: 'mk' + (isBuy ? 'b' : 's') },
          h('text', { x, y: y + 4, textAnchor: 'middle', fontSize: 11, fill: color }, isBuy ? '▲' : '▼'),
          h('text', {
            x, y: isBuy ? y + 15 : y - 7, textAnchor: 'middle', fontSize: 10, fill: color, fontWeight: 600
          }, (isBuy ? '买 ' : '卖 ') + (Number.isFinite(price) ? price.toFixed(2) : '')))
      }
      // 当天分时均价线（和数据库「均价线」同口径：当日累计成交额 ÷ 累计成交量，逐日重置）
      const vwPoints = []
      bars.forEach((b, i) => {
        const v = Number(b.vwap)
        if (!Number.isFinite(v)) return
        vwPoints.push(xOf(i) + ',' + yOf(v))
      })
      if (vwPoints.length > 1) {
        nodes.push(h('polyline', {
          key: 'vwap-line', points: vwPoints.join(' '), fill: 'none',
          stroke: '#d4a017', strokeWidth: 1.6, strokeLinejoin: 'round', opacity: 0.95
        }))
        const lastBar = bars[bars.length - 1]
        const lastV = Number(lastBar.vwap)
        if (Number.isFinite(lastV)) {
          nodes.push(h('text', {
            x: xOf(bars.length - 1) + 6, y: yOf(lastV) + 3, fontSize: 9, fill: '#b07d00'
          }, '均价 ' + lastV.toFixed(2)))
        }
      }
      nodes.push(marker(entryBar, true))
      nodes.push(marker(exitBar, false))
      const multiDay = new Set(bars.map((b) => String(b.t || '').slice(0, 10))).size > 1
      const every = Math.max(1, Math.ceil(bars.length / 8))
      bars.forEach((b, i) => {
        if (i % every !== 0 && i !== bars.length - 1) return
        const raw = String(b.t || '')
        const hm = raw.match(/(\d{1,2}:\d{2})/)
        const label = multiDay
          ? (raw.slice(5, 10).replace('-', '/') + (hm ? ' ' + hm[1].padStart(5, '0') : ''))
          : (hm ? hm[1].padStart(5, '0') : raw.slice(5, 10))
        nodes.push(h('text', {
          key: 'tx' + i, x: xOf(i), y: H - padB + 14, textAnchor: 'middle', fontSize: 9, fill: '#98a2b3'
        }, label))
      })
      nodes.push(h('line', { x1: padL, x2: W - padR, y1: H - padB, y2: H - padB, stroke: '#eef1f6', strokeWidth: 1 }))
      nodes.push(h('text', { x: W - padR + 4, y: yOf(max) + 4, fontSize: 9, fill: '#98a2b3' }, max.toFixed(2)))
      nodes.push(h('text', { x: W - padR + 4, y: yOf(min) + 4, fontSize: 9, fill: '#98a2b3' }, min.toFixed(2)))
      const first = bars[0] ? fmtWhen(bars[0].t) : ''
      const last = bars[bars.length - 1] ? fmtWhen(bars[bars.length - 1].t) : ''
      const idxAt = (e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        const ratio = rect.width ? (e.clientX - rect.left) / rect.width : 0
        const raw = (ratio * W - padL - step / 2) / step
        return Math.max(0, Math.min(bars.length - 1, Math.round(raw)))
      }
      const showIdx = pickIdx >= 0 && pickIdx < bars.length ? pickIdx : (hoverIdx >= 0 && hoverIdx < bars.length ? hoverIdx : -1)
      const showBar = showIdx >= 0 ? bars[showIdx] : null
      if (showIdx >= 0) {
        nodes.push(h('line', { key: 'cross', x1: xOf(showIdx), x2: xOf(showIdx), y1: padT, y2: H - padB, stroke: '#94a3b8', strokeWidth: 1, strokeDasharray: '4 3' }))
        nodes.push(h('circle', { key: 'crossc', cx: xOf(showIdx), cy: yOf(Number(showBar.c)), r: 3, fill: '#2457d6' }))
      }
      const infoText = showBar
        ? String(showBar.t || '').slice(0, 16) +
          '  开 ' + Number(showBar.o).toFixed(2) + ' 高 ' + Number(showBar.h).toFixed(2) + ' 低 ' + Number(showBar.l).toFixed(2) + ' 收 ' + Number(showBar.c).toFixed(2) +
          (showBar.v != null ? '  量 ' + Number(showBar.v).toFixed(0) : '') +
          (showBar.rsi6 != null ? '  RSI6 ' + Number(showBar.rsi6).toFixed(2) : '') +
          (showBar.rsi12 != null ? ' / ' + Number(showBar.rsi12).toFixed(2) : '')
        : '点击 K 线查看该根的时间 / 价格'

      // 成交量副图
      const vMax = Math.max.apply(null, bars.map((b) => Number(b.v) || 0).concat([0])) || 1
      const volH = 72
      const volNodes = [h('text', { key: 'vl', x: padL, y: 11, fontSize: 10, fill: '#667085' }, '成交量')]
      bars.forEach((b, i) => {
        const v = Number(b.v)
        if (!Number.isFinite(v)) return
        const hh = Math.max(1, (v / vMax) * (volH - 22))
        const up = Number(b.c) >= Number(b.o)
        volNodes.push(h('rect', { key: 'v' + i, x: xOf(i) - 4, y: volH - 4 - hh, width: 8, height: hh, fill: up ? '#b42318' : '#047857', opacity: 0.72 }))
      })

      // RSI 副图
      const rsiH = 92
      const rsiTop = 16
      const rsiBot = rsiH - 8
      const ry = (v) => rsiBot - (Number(v) / 100) * (rsiBot - rsiTop)
      const rsiNodes = [
        h('text', { key: 'rl', x: padL, y: 12, fontSize: 10, fill: '#667085' }, 'RSI6 / RSI12'),
        h('line', { key: 'r30', x1: padL, x2: W - padR, y1: ry(30), y2: ry(30), stroke: '#e5e7eb', strokeDasharray: '3 3' }),
        h('line', { key: 'r70', x1: padL, x2: W - padR, y1: ry(70), y2: ry(70), stroke: '#e5e7eb', strokeDasharray: '3 3' })
      ]
      const rsiLine = (key, color) => {
        const pts = bars.map((b, i) => (Number.isFinite(Number(b[key])) ? [xOf(i), ry(Number(b[key]))] : null)).filter(Boolean)
        if (pts.length < 2) return null
        return h('polyline', { key: key + 'line', points: pts.map((pt) => pt[0] + ',' + pt[1]).join(' '), fill: 'none', stroke: color, strokeWidth: 1.4 })
      }
      rsiNodes.push(rsiLine('rsi6', '#2457d6'))
      rsiNodes.push(rsiLine('rsi12', '#b45309'))

      // MACD 副图
      const macdH = 96
      const macdTop = 16
      const macdBot = macdH - 10
      const mvals = bars.map((b) => [b.dif, b.dea, b.hist]).flat().map(Number).filter(Number.isFinite)
      const mMax = Math.max.apply(null, mvals.concat([0])) || 1
      const mMin = Math.min.apply(null, mvals.concat([0])) || -1
      const my = (v) => macdBot - ((Number(v) - mMin) / (mMax - mMin)) * (macdBot - macdTop)
      const macdNodes = [
        h('text', { key: 'ml', x: padL, y: 12, fontSize: 10, fill: '#667085' }, 'MACD(12,26,9)'),
        h('line', { key: 'm0', x1: padL, x2: W - padR, y1: my(0), y2: my(0), stroke: '#e5e7eb' })
      ]
      bars.forEach((b, i) => {
        const hv = Number(b.hist)
        if (!Number.isFinite(hv)) return
        const y0 = my(0)
        const y1 = my(hv)
        macdNodes.push(h('rect', { key: 'mh' + i, x: xOf(i) - 3, y: Math.min(y0, y1), width: 6, height: Math.max(1, Math.abs(y1 - y0)), fill: hv >= 0 ? '#b42318' : '#047857', opacity: 0.6 }))
      })
      const macdLine = (key, color) => {
        const pts = bars.map((b, i) => (Number.isFinite(Number(b[key])) ? [xOf(i), my(Number(b[key]))] : null)).filter(Boolean)
        if (pts.length < 2) return null
        return h('polyline', { key: key + 'line', points: pts.map((pt) => pt[0] + ',' + pt[1]).join(' '), fill: 'none', stroke: color, strokeWidth: 1.3 })
      }
      macdNodes.push(macdLine('dif', '#2457d6'))
      macdNodes.push(macdLine('dea', '#b45309'))

      return h('div', { style: { marginTop: 10, border: '1px solid #eef1f6', borderRadius: 10, padding: 8 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 } },
          h('strong', { style: { fontSize: 12 } }, 'K 线 · 第 ' + (win.index + 1) + ' 笔'),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } },
            '▲ 买  ▼ 卖  ·  浅蓝底 = 入场条件命中  ·  ' + (hasVwap ? '黄线 = 均价线  ·  ' : '') + first + ' → ' + last +
            (entryBar && exitBar ? '  ·  买 ' + Number(entryBar.c).toFixed(2) + ' → 卖 ' + Number(exitBar.c).toFixed(2) : '')),
          h('button', { className: 'pos-link', style: { marginLeft: 'auto', fontSize: 11 }, onClick: props.onClose }, '收起')),
        h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 4, minHeight: 16 } }, infoText),
        h('div', { style: { overflowX: 'auto' } },
          h('svg', {
            width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, style: { display: 'block', cursor: 'crosshair' },
            onClick: (e) => setPickIdx(idxAt(e)),
            onMouseMove: (e) => setHoverIdx(idxAt(e)),
            onMouseLeave: () => setHoverIdx(-1)
          }, nodes),
          h('svg', { width: W, height: volH, viewBox: '0 0 ' + W + ' ' + volH, style: { display: 'block', marginTop: 2 } }, volNodes),
          h('svg', { width: W, height: rsiH, viewBox: '0 0 ' + W + ' ' + rsiH, style: { display: 'block', marginTop: 2 } }, rsiNodes),
          h('svg', { width: W, height: macdH, viewBox: '0 0 ' + W + ' ' + macdH, style: { display: 'block', marginTop: 2 } }, macdNodes)),
        hasVwap ? null : h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 4 } },
          '均价线没取到：要么插件还没重启（服务端是旧版），要么这张表没有「均价线」列 —— 可以先到数据库 → 该表 → 处理规则 →「重算所有加工列」'))
    }

    function TheoryPage(props) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [view, setView] = useState(() => {
        try {
          const v = sessionStorage.getItem('pos.theory.view') || 'backtest'
          return v === 'cards' ? 'backtest' : v
        } catch { return 'backtest' }
      })
      const [expanded, setExpanded] = useState('')
      const [inboxText, setInboxText] = useState('')
      const [inboxTag, setInboxTag] = useState('idea')
      const [inboxDraft, setInboxDraft] = useState(null)
      const [standardDraft, setStandardDraft] = useState(null)
      // 新建字段（AI 对话）：先讨论，点「保存字段」前不写任何数据
      const [fieldAiOpen, setFieldAiOpen] = useState(false)
      const [fieldAiMsgs, setFieldAiMsgs] = useState([])
      const [fieldAiInput, setFieldAiInput] = useState('')
      const [fieldAiBusy, setFieldAiBusy] = useState(false)
      const [fieldAiDraft, setFieldAiDraft] = useState(null)
      const [fieldAiWarning, setFieldAiWarning] = useState('')
      const [fieldAiEdit, setFieldAiEdit] = useState(false)
      const [fieldAiEditText, setFieldAiEditText] = useState('')
      const [fieldAiPreview, setFieldAiPreview] = useState(null)
      const [fieldShareOpen, setFieldShareOpen] = useState(false)
      const [fieldShareDoc, setFieldShareDoc] = useState({ name: '', text: '', fileName: '' })
      const [fieldImportOpen, setFieldImportOpen] = useState(false)
      const [fieldImportText, setFieldImportText] = useState('')
      const [fieldImportBusy, setFieldImportBusy] = useState(false)
      const [cardDraft, setCardDraft] = useState(null)
      const [cardHelpOpen, setCardHelpOpen] = useState(false)
      const [logDraft, setLogDraft] = useState(null)
      const [filterCard, setFilterCard] = useState('')
      const [filterFrom, setFilterFrom] = useState('')
      const [filterTo, setFilterTo] = useState('')
      const [filterSymbol, setFilterSymbol] = useState('')
      const [note, setNote] = useState('')
      const [backToCard, setBackToCard] = useState('')
      const [cardFilter, setCardFilter] = useState('')
      const [stdOpen, setStdOpen] = useState('')
      const [posFieldLabel, setPosFieldLabel] = useState('')
      const [posFieldFor, setPosFieldFor] = useState('')
      const [posFieldDraft, setPosFieldDraft] = useState({ desc: '', formula: '', expr: '', unit: '' })
      const [posFieldBusy, setPosFieldBusy] = useState('')
      const [stdPanelOpen, setStdPanelOpen] = useState(false)
      const [dbDraft, setDbDraft] = useState(null)
      const [dbDirty, setDbDirty] = useState(false)
      const [dbFilter, setDbFilter] = useState('')
      const [dbImportOpen, setDbImportOpen] = useState(false)
      const [dbDir, setDbDir] = useState('')
      const [dbSql, setDbSql] = useState('SELECT * FROM datasets LIMIT 20')
      const [outputStd, setOutputStd] = useState('')
      const [chatText, setChatText] = useState('')
      const [chatBusy, setChatBusy] = useState(false)
      const [dbLimit, setDbLimit] = useState(10)
      const [saveMsg, setSaveMsg] = useState('')
      const [apiOpen, setApiOpen] = useState(false)
      const [toast, setToast] = useState('')
      const [fieldsFor, setFieldsFor] = useState(null)
      const [fieldsOpen, setFieldsOpen] = useState(false)
      const [rulesFor, setRulesFor] = useState(null)
      const [ruleDraft, setRuleDraft] = useState(null)
      const [ruleMsg, setRuleMsg] = useState('')
      const [ruleBusy, setRuleBusy] = useState(false)
      const [execBusy, setExecBusy] = useState('')
      const [fixPeriod, setFixPeriod] = useState(1)
      const [fixMarket, setFixMarket] = useState('a')
      const [syncBusy, setSyncBusy] = useState('')
      const [fileBusy, setFileBusy] = useState('')
      const [dataBusy, setDataBusy] = useState('')
      const [btStd, setBtStd] = useState('')
      const [btDs, setBtDs] = useState('')
      const [btMap, setBtMap] = useState({})
      const [btBusy, setBtBusy] = useState(false)
      const [btView, setBtView] = useState('')
      const [btMode, setBtMode] = useState('card')
      const [btCard, setBtCard] = useState('')
      const [btConds, setBtConds] = useState([{ field: '', op: '>', value: '' }])
      const [btPrice, setBtPrice] = useState('')
      const [btDir, setBtDir] = useState('sell')
      // 持有周期可多选；默认不限制持有（'至清仓'）
      const [btHolds, setBtHolds] = useState([0])
      const [btHoldCustom, setBtHoldCustom] = useState('')
      const [holdEditorOpen, setHoldEditorOpen] = useState(false)
      const [hiddenHoldPresets, setHiddenHoldPresets] = useState(() => {
        try {
          const raw = JSON.parse(localStorage.getItem('pos.hiddenHoldPresets') || '[]')
          return Array.isArray(raw) ? raw.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0) : []
        } catch { return [] }
      })
      // 旧的单边手续费字段保留兼容历史记录；新回测使用 btFeeModel（股票类型/券商/佣金/印花税/过户/其他费率）
      const [btFeePct, setBtFeePct] = useState(0.00601)
      const [btSlip, setBtSlip] = useState(0.001)
      const [btFeeModel, setBtFeeModel] = useState(() => defaultFeeModel('A股'))
      const [btEntry, setBtEntry] = useState('next')
      const [btStockCol, setBtStockCol] = useState('')
      const [btStock, setBtStock] = useState('')
      const [btRange, setBtRange] = useState('all')
      const [btFrom, setBtFrom] = useState('')
      const [btTo, setBtTo] = useState('')
      const [btRowFrom, setBtRowFrom] = useState('')
      const [btRowTo, setBtRowTo] = useState('')
      const [aiParseBusy, setAiParseBusy] = useState(false)
      const [btEdit, setBtEdit] = useState(null)
      const [cardSaving, setCardSaving] = useState(false)
      const [cardOpen, setCardOpen] = useState('')
      const [histOpen, setHistOpen] = useState(false)
      const [histRun, setHistRun] = useState(null)
      const [histRuleEdit, setHistRuleEdit] = useState(null)
      const [histSize, setHistSize] = useState(null)
      const [histHoldFilter, setHistHoldFilter] = useState('')
      const [histDataFilter, setHistDataFilter] = useState('')
      const [histBatchFilter, setHistBatchFilter] = useState('')
      const [collapsedBatches, setCollapsedBatches] = useState([])
      const [tradeSort, setTradeSort] = useState(null)
      const [btStockEdit, setBtStockEdit] = useState(null)
      const [runFull, setRunFull] = useState(null)
      const [tradeWin, setTradeWin] = useState(null)
      // 处理规则弹窗：删掉的加工列（可恢复）、字段释义弹窗、删依赖列的二次确认
      const [deletedCols, setDeletedCols] = useState([])
      const [metaFor, setMetaFor] = useState('')
      const [metaStdId, setMetaStdId] = useState('')
      const [metaDraft, setMetaDraft] = useState({ desc: '', formula: '' })
      const [localTplDraft, setLocalTplDraft] = useState(null)
      const [calcParams, setCalcParams] = useState({ op: '', above: '3', band: '0.002', pierce: '0', lowBound: '25', highBound: '30', confirm: '2', trendMode: 'each' })
      const [colConfirm, setColConfirm] = useState('')
      const [confirmKey, setConfirmKey] = useState('')
      const [btDrafts, setBtDrafts] = useState([])
      const [btIndex, setBtIndex] = useState(0)
      const [btTranspose, setBtTranspose] = useState(false)
      const [btMetricsOpen, setBtMetricsOpen] = useState(false)
      const [btFeeOpen, setBtFeeOpen] = useState(false)
      const [btPair, setBtPair] = useState(false)
      const [btOpenCard, setBtOpenCard] = useState('')
      const [btCloseCard, setBtCloseCard] = useState('')
      const toastTimer = useRef(null)
      const cardClickTimer = useRef(null)
      const showToast = (msg) => {
        setToast(msg)
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(''), 2800)
      }
      const [dbImportText, setDbImportText] = useState('')
      const pickInput = useRef(null)
      const [stdEdit, setStdEdit] = useState(null)
      const [ruleImportOpen, setRuleImportOpen] = useState(false)
      const [ruleImportText, setRuleImportText] = useState('')
      const [aiBusy, setAiBusy] = useState(false)
      const [promptOpen, setPromptOpen] = useState(false)
      const [promptText, setPromptText] = useState('')
      const [net, setNet] = useState(readNet)
      const [netOpen, setNetOpen] = useState(false)
      const [evalTrial, setEvalTrial] = useState({ industry: '', vol: '', turn: '', amp: '' })

      // 把一条「回测条目」装回上面的表单（回测页切换条条目 / 套用历史参数都用它）
      const applyDraft = (d) => {
        setBtCard(d.cardId || '')
        setBtDs(d.datasetId || '')
        setBtStockCol(d.stockField || '')
        setBtStock(d.stockValue || '')
        setBtRange(d.rangeMode || 'all')
        setBtFrom(d.dateFrom || '')
        setBtTo(d.dateTo || '')
        setBtRowFrom(d.rowStart || '')
        setBtRowTo(d.rowEnd === 1000000 ? '' : d.rowEnd || '')
        setBtPrice(d.priceField || '')
        setBtDir(d.direction || 'sell')
        {
          const rawList = Array.isArray(d.holdDaysList) && d.holdDaysList.length ? d.holdDaysList : [d.holdDays === undefined ? 30 : d.holdDays]
          const list = Array.from(new Set(rawList.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 0).map((n) => Math.round(n))))
          setBtHolds(list.length ? list.sort((a, b) => a - b) : [0])
          setBtHoldCustom('')
        }
        setBtEntry(d.entryMode === 'same' || d.entryMode === 'nextClose' ? d.entryMode : 'next')
        if (d.feeSide !== undefined && d.feeSide !== null && Number.isFinite(Number(d.feeSide))) setBtFeePct(Number(d.feeSide) * 100)
        if (d.slip !== undefined && d.slip !== null && Number.isFinite(Number(d.slip))) setBtSlip(Number(d.slip))
        {
          const fm = normalizeFeeModelUi(d.feeModel) || defaultFeeModel('A股')
          setBtFeeModel(fm)
          setBtFeePct(fm.commissionPct)
        }
        setBtConds((d.conditions || []).map((c) => Object.assign({}, c)))
        setBtPair(Boolean(d.pairOpenCardId && d.pairCloseCardId))
        setBtOpenCard(d.pairOpenCardId || '')
        setBtCloseCard(d.pairCloseCardId || '')
      }

      const load = () => {
        fetch('/theory/state', { cache: 'no-store' })
          .then((r) => r.json())
          .then((j) => {
            if (!j.ok) throw new Error(j.error || '读取失败')
            setData(j.theory)
            setError('')
          })
          .catch((e) => setError(String(e.message || e)))
      }
      useEffect(() => { load() }, [])
      const BT_SELECT_KEY = 'pos.theory.btSelect'
      const readBtSelect = () => {
        try {
          const raw = JSON.parse(sessionStorage.getItem(BT_SELECT_KEY) || 'null')
          return raw && typeof raw === 'object' ? raw : null
        } catch { return null }
      }
      const writeBtSelect = (patch) => {
        try {
          const prev = readBtSelect() || {}
          sessionStorage.setItem(BT_SELECT_KEY, JSON.stringify(Object.assign({}, prev, patch || {})))
        } catch { /* ignore */ }
      }
      const rememberBtDraft = (d, index) => writeBtSelect({
        draftId: (d && d.id) || '',
        cardId: (d && d.cardId) || '',
        index: Number.isFinite(Number(index)) ? Number(index) : 0
      })
      useEffect(() => {
        try { sessionStorage.setItem('pos.theory.view', view) } catch { /* ignore */ }
      }, [view])
      useEffect(() => {
        if (!btDs || btPrice) return
        const ds = dedupeDatasets(datasets).find((d) => d.id === btDs)
        if (!ds || !Array.isArray(ds.fields)) return
        const hit = ds.fields.find((f) => /收盘|close/i.test(f.label))
          || ds.fields.find((f) => /现价|价格|price/i.test(f.label))
        if (hit) setBtPrice(hit.key)
      }, [btDs, btPrice])
      useEffect(() => {
        if (!note) return
        const timer = setTimeout(() => setNote(''), 4000)
        return () => clearTimeout(timer)
      }, [note])
      useEffect(() => {
        if (!data || btDrafts.length) return
        const list = (data.drafts && data.drafts.length)
          ? data.drafts.map((d) => Object.assign({}, d))
          : [{
              id: '', cardId: '', datasetId: '', stockField: '', stockValue: '', rangeMode: 'all',
              dateFrom: '', dateTo: '', rowStart: 1, rowEnd: 1000000, priceField: '',
              direction: 'sell', holdDays: 30, conditions: [], pairOpenCardId: '', pairCloseCardId: ''
        }]
        setBtDrafts(list)
        const saved = readBtSelect()
        let picked = -1
        if (saved && saved.draftId) {
          const hit = list.findIndex((d) => d.id === saved.draftId)
          if (hit >= 0) picked = hit
        }
        if (picked < 0 && saved && saved.cardId) {
          const hit = list.findIndex((d) => d.cardId === saved.cardId)
          if (hit >= 0) picked = hit
        }
        if (picked < 0 && saved && Number.isInteger(saved.index) && saved.index >= 0 && saved.index < list.length) picked = saved.index
        if (picked < 0) picked = 0
        setBtIndex(picked)
        // 装回上次选中的条目：蓝格子、下拉、条件才对得上
        if (list[picked]) {
          applyDraft(list[picked])
          rememberBtDraft(list[picked], picked)
        }
      }, [data])
      useEffect(() => {
        if (view === 'db' && data && !Array.isArray(data.datasets)) act('refreshDatasets')
      }, [view])

      const act = async (type, payload) => {
        try {
          const res = await fetch('/theory/action', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
          })
          const json = await res.json()
          if (!json.ok) {
            if (json.error === '未知操作') throw new Error('当前插件还是旧版本：请在「插件管理」里关掉再打开')
            throw new Error(json.error || '操作失败')
          }
          setData(json.theory)
          setError('')
          return json
        } catch (e) { setError(String(e.message || e)); return null }
      }

      const inbox = data ? data.inbox : []
      const standards = data ? data.standards : []
      const cards = data ? data.cards : []
      const logs = data ? data.logs : []
      const datasets = data ? (data.datasets || []) : []
      const eval27 = data ? (data.eval27 || null) : null
      const hasFieldEngine = standards.some((s) => s.kind === 'combo')
      const runEval = (values) => hasFieldEngine
        ? eval27ViaStandards(standards, (dbDraft && dbDraft.standardId) || 'std-27', {
            vol: values.f_vol, turn: values.f_turn, amp: values.f_amp, industry: values.f_industry
          })
        : eval27Row(eval27, values)
      const cardName = (id) => {
        const c = cards.find((x) => x.id === id)
        return c ? c.name : '(已删除)'
      }

      const saveInbox = async () => {
        if (!inboxText.trim()) return
        await act('addInbox', { text: inboxText.trim(), tag: inboxTag })
        setInboxText('')
      }
      const convert = async (id, to) => {
        await act('convertInbox', { id, to })
        setNote(to === 'card' ? '已在「策略卡」生成草稿' : '已在「字段标准」生成草稿')
      }

      const newStandard = () => setStandardDraft({ id: '', name: '', tag: '', logic: '', note: '', source: { mode: 'manual', note: '', url: '', updatedAt: '' } })
      const saveStandard = async () => {
        if (!standardDraft || !standardDraft.name.trim()) { setNote('标准名称不能为空'); return }
        await act('saveStandard', { standard: standardDraft })
        setStandardDraft(null)
        setNote('字段标准已保存')
      }
      const openFieldAi = () => {
        setFieldAiOpen(true)
        setFieldAiMsgs([{ role: 'ai', text: '说说你想要什么字段（比如：量比按行业分档成低/中/高；或者用当前表某列按阈值分档）。我先问清楚再给草稿，你点「保存字段」之后才会真正写入。' }])
        setFieldAiInput('')
        setFieldAiDraft(null)
        setFieldAiWarning('')
        setFieldAiEdit(false)
        setFieldAiEditText('')
        setFieldAiPreview(null)
        setFieldAiBusy(false)
      }
      const closeFieldAi = () => {
        setFieldAiOpen(false)
        setFieldAiMsgs([])
        setFieldAiDraft(null)
        setFieldAiWarning('')
        setFieldAiEdit(false)
        setFieldAiEditText('')
        setFieldAiPreview(null)
        setFieldAiBusy(false)
      }
      const sendFieldAi = async () => {
        const text = String(fieldAiInput || '').trim()
        if (!text || fieldAiBusy) return
        const nextMsgs = fieldAiMsgs.concat([{ role: 'user', text }])
        setFieldAiMsgs(nextMsgs)
        setFieldAiInput('')
        setFieldAiBusy(true)
        setFieldAiWarning('')
        setFieldAiPreview(null)
        try {
          const resp = await fetch('/theory/action', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ type: 'aiFieldChat', payload: {
              datasetId: rulesFor ? rulesFor.id : '',
              messages: nextMsgs.map((m) => ({ role: m.role === 'ai' ? 'assistant' : 'user', text: m.text })),
              draft: fieldAiDraft || null
            } })
          })
          const json = await resp.json()
          if (!json.ok) throw new Error(json.error || '操作失败')
          if (json.theory) setData(json.theory)
          const out = (json.theory && json.theory.lastFieldChat) || null
          if (!out) throw new Error('AI 没有返回内容')
          let reply = out.reply || '（AI 没有回复）'
          if (out.warning) reply += '（草稿未通过校验：' + out.warning + '）'
          setFieldAiMsgs(nextMsgs.concat([{ role: 'ai', text: reply }]))
          if (out.draft) {
            setFieldAiDraft(out.draft)
            setFieldAiEdit(false)
            setFieldAiEditText(JSON.stringify(out.draft, null, 2))
          }
          setFieldAiWarning(out.warning || '')
        } catch (err) {
          setFieldAiMsgs(nextMsgs.concat([{ role: 'ai', text: 'AI 调用失败：' + String((err && err.message) || err) }]))
        } finally { setFieldAiBusy(false) }
      }
      const previewFieldAi = async () => {
        if (!fieldAiDraft || fieldAiBusy || !rulesFor) return
        setFieldAiBusy(true)
        setFieldAiPreview(null)
        try {
          const res = await act('previewStandard', { datasetId: rulesFor.id, standard: fieldAiDraft })
          const pv = res && res.theory && res.theory.lastFieldPreview
          setFieldAiPreview(pv || { ok: false, message: '试算没有返回结果（看页面顶部错误提示）' })
        } catch (err) {
          setFieldAiPreview({ ok: false, message: String((err && err.message) || err) })
        } finally { setFieldAiBusy(false) }
      }
      const saveFieldAi = async () => {
        if (!fieldAiDraft || fieldAiBusy) return
        setFieldAiBusy(true)
        try {
          const draft = Object.assign({}, fieldAiDraft)
          delete draft.id
          const res = await act('saveStandard', { standard: draft })
          if (!res) { setFieldAiWarning('保存失败（看页面顶部错误提示）'); return }
          showToast('已保存字段：' + draft.name + '；点 ③ 里的名字可算进当前表')
          closeFieldAi()
        } catch (err) {
          setFieldAiWarning('保存失败：' + String((err && err.message) || err))
        } finally { setFieldAiBusy(false) }
      }
      const applyFieldAiEdit = () => {
        try {
          const d = JSON.parse(fieldAiEditText || '{}')
          if (!d || typeof d !== 'object' || !String(d.name || '').trim()) throw new Error('字段名称不能为空')
          setFieldAiDraft(d)
          setFieldAiEdit(false)
          setFieldAiPreview(null)
          setFieldAiWarning('')
        } catch (err) {
          showToast('草稿 JSON 不对：' + String((err && err.message) || err))
        }
      }
      const collectFieldStandards = (std) => {
        const list = []
        const visit = (x) => {
          if (!x || list.some((y) => y.id === x.id)) return
          for (const inp of x.inputs || []) if (inp.type === 'standard' && inp.ref) visit((standards || []).find((y) => y.id === inp.ref))
          list.push(x)
        }
        visit(std)
        return list
      }
      const safeFileName = (name) => String(name || '字段').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)
      const buildStdShare = (std) => {
        const list = collectFieldStandards(std)
        const pkg = { format: 'dsh-positions-field-package', version: 1, exportedAt: new Date().toISOString(), plugin: '@zhangxij/dsh-positions', name: std.name, standards: list }
        const lines = [
          '# 字段分享：' + std.name,
          '',
          '- 类型：' + stdKindLabel(std.kind),
          '- 标签：' + (std.tag || '—'),
          '- 版本：v' + (std.version || 1) + (std.effectiveFrom ? ' · 生效 ' + std.effectiveFrom : ''),
          '- 输入字段：' + (((std.inputs || []).map((i) => i.label || i.key).join('、')) || '—'),
          '- 输出字段：' + (((std.outputs || []).map((o) => o.label || o.key).join('、')) || std.output || '—'),
          '- 规则摘要：' + (std.kind === 'text' ? (std.logic || '—') : stdRuleText(std)),
          '- 内容说明：' + (std.content || '—'),
          list.length > 1 ? '- 一起带上引用的字段：' + list.filter((x) => x.id !== std.id).map((x) => x.name).join('、') : null,
          '',
          '## 怎么导入',
          '在「持仓成本台 → 数据库 → 某张表 → 处理规则 → ③ 本地字段」点「导入字段规则」，选这个 .md 文件，或把下面 JSON 代码块粘进去。',
          '导入后点 ③ 里的字段名，就会把它算进当前表；点 ⚙ 可看字段释义/改规则。',
          '',
          '## 机器可读内容（导入用这段）',
          '\u0060\u0060\u0060json',
          JSON.stringify(pkg, null, 2),
          '\u0060\u0060\u0060',
          ''
        ].filter((x) => x !== null).join('\n')
        return { name: std.name, text: lines, fileName: safeFileName(std.name) + '-字段分享.md' }
      }
      const buildTmplShare = (t) => {
        const clone = { name: t.name, description: t.description || '', desc: t.desc || '', formula: t.formula || '', tag: t.tag || '', version: t.version || 1, effectiveFrom: t.effectiveFrom || '', source: t.source || { mode: 'manual', note: '', updatedAt: '' }, content: t.content || '', note: t.note || '', steps: t.steps || [] }
        const refs = []
        for (const st of clone.steps) for (const k of ['source', 'amount', 'volume', 'vwap', 'low', 'open', 'target']) if (typeof st[k] === 'string' && st[k] && !refs.includes(st[k])) refs.push(st[k])
        const outs = clone.steps.map((st) => st.out).filter(Boolean)
        const pkg = { format: 'dsh-positions-field-package', version: 1, exportedAt: new Date().toISOString(), plugin: '@zhangxij/dsh-positions', name: clone.name, standards: [], localTemplates: [clone] }
        const lines = [
          '# 字段分享：' + clone.name,
          '',
          '- 类型：本机模板',
          '- 标签：' + (clone.tag || '—'),
          '- 版本：v' + clone.version + (clone.effectiveFrom ? ' · 生效 ' + clone.effectiveFrom : ''),
          '- 输入字段：' + (refs.join('、') || '—'),
          '- 输出字段：' + (outs.join('、') || clone.name),
          '- 规则摘要：' + (clone.description || '—'),
          '',
          '## 怎么导入',
          '在「持仓成本台 → 数据库 → 某张表 → 处理规则 → ③ 本地字段」点「导入字段规则」，选这个 .md 文件，或把下面 JSON 代码块粘进去。',
          '本机模板只存在本机数据目录，不随插件发布。',
          '',
          '## 机器可读内容（导入用这段）',
          '\u0060\u0060\u0060json',
          JSON.stringify(pkg, null, 2),
          '\u0060\u0060\u0060',
          ''
        ].join('\n')
        return { name: clone.name, text: lines, fileName: safeFileName(clone.name) + '-字段分享.md' }
      }
      const openShareDoc = (doc) => { setFieldShareDoc(doc); setFieldShareOpen(true) }
      const openStdShare = (std) => openShareDoc(buildStdShare(std))
      const openTmplShare = (t) => openShareDoc(buildTmplShare(t))
      const copyShareDoc = async () => {
        try {
          if (!navigator || !navigator.clipboard || !navigator.clipboard.writeText) throw new Error('浏览器不支持剪贴板')
          await navigator.clipboard.writeText(fieldShareDoc.text || '')
          showToast('已复制分享文档')
        } catch (err) {
          showToast('复制失败，请手动全选复制')
        }
      }
      const downloadShareDoc = () => {
        try {
          const blob = new Blob([fieldShareDoc.text || ''], { type: 'text/markdown;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = fieldShareDoc.fileName || '字段分享.md'
          document.body.appendChild(a)
          a.click()
          a.remove()
          setTimeout(() => URL.revokeObjectURL(url), 1500)
          showToast('已下载：' + (fieldShareDoc.fileName || '字段分享.md'))
        } catch (err) {
          showToast('下载失败，请用「复制内容」')
        }
      }
      const parseFieldPackageText = (text) => {
        const raw = String(text || '').trim()
        if (!raw) throw new Error('内容为空')
        let obj = null
        const fences = raw.match(/\u0060\u0060\u0060(?:json)?\s*([\s\S]*?)\u0060\u0060\u0060/gi) || []
        for (const block of fences) {
          const body = block.replace(/^\u0060\u0060\u0060(?:json)?/i, '').replace(/\u0060\u0060\u0060$/, '').trim()
          try {
            const parsed = JSON.parse(body)
            if (parsed && typeof parsed === 'object' && (Array.isArray(parsed.standards) || Array.isArray(parsed.localTemplates))) { obj = parsed; break }
          } catch { /* next */ }
        }
        if (!obj) { try { obj = JSON.parse(raw) } catch { obj = null } }
        if (!obj) {
          const m = raw.match(/\{[\s\S]*\}/)
          if (m) { try { obj = JSON.parse(m[0]) } catch { obj = null } }
        }
        if (!obj || typeof obj !== 'object') throw new Error('找不到可导入的字段内容（请选分享生成的 .md 或 .json）')
        if (obj.format && obj.format !== 'dsh-positions-field-package') throw new Error('这不是持仓成本台的字段分享文档')
        if (!Array.isArray(obj.standards) && !Array.isArray(obj.localTemplates)) throw new Error('文档里没有字段内容')
        return obj
      }
      const openFieldImport = () => { setFieldImportOpen(true); setFieldImportText(''); setFieldImportBusy(false) }
      const closeFieldImport = () => { setFieldImportOpen(false); setFieldImportText(''); setFieldImportBusy(false) }
      const doFieldImport = async () => {
        if (fieldImportBusy) return
        let pkg
        try { pkg = parseFieldPackageText(fieldImportText) } catch (err) { showToast(String((err && err.message) || err)); return }
        setFieldImportBusy(true)
        try {
          const res = await act('importFieldPackage', { package: pkg })
          if (!res) { showToast('导入失败（看页面顶部错误提示）'); return }
          const info = (res.theory && res.theory.lastFieldImport) || { added: [], updated: [], templates: [], skipped: [] }
          const parts = []
          if (info.added && info.added.length) parts.push('新增 ' + info.added.join('、'))
          if (info.updated && info.updated.length) parts.push('覆盖 ' + info.updated.join('、'))
          if (info.templates && info.templates.length) parts.push('本机模板 ' + info.templates.join('、'))
          showToast('已导入：' + (parts.join('；') || '完成'))
          closeFieldImport()
        } catch (err) {
          showToast('导入失败：' + String((err && err.message) || err))
        } finally { setFieldImportBusy(false) }
      }

      const newCard = () => setCardDraft({ id: '', name: '', tag: '', action: 'wait', ifText: '', thenText: '', elseText: '' })
      const editCard = (card) => {
        if (cardClickTimer.current) { clearTimeout(cardClickTimer.current); cardClickTimer.current = null }
        setCardDraft(JSON.parse(JSON.stringify(card)))
      }
      const saveCard = async () => {
        if (!cardDraft || !cardDraft.name.trim()) { setNote('策略卡名称不能为空'); return }
        for (const [kind, groups] of [['入场', cardDraft.entryGroups || []], ['出场', cardDraft.exitGroups || []]]) {
          for (const g of (Array.isArray(groups) ? groups : [])) {
            if (!g || !Array.isArray(g.steps) || !g.steps.length) continue
            let anchor = false
            for (let si = 0; si < g.steps.length; si += 1) {
              const s = g.steps[si]
              const offset = Number(s.offset)
              if (!Number.isFinite(offset) || offset < 0 || offset > 1000 || Math.round(offset) !== offset) {
                setNote(kind + '时序情景的偏移要填 0~1000 的整数')
                return
              }
              if (si === 0 ? offset !== 0 : offset < 1) {
                setNote(kind + '时序情景第1根必须是锚点（偏移 0），后面的偏移至少为 1')
                return
              }
              if (!(s.conditions || []).some((c) => c && String(c.field || '').trim())) {
                setNote(kind + '时序情景的每一根都要至少有一条条件')
                return
              }
              if (offset === 0) anchor = true
            }
            if (!anchor) { setNote(kind + '时序情景缺第1根（锚点）'); return }
          }
        }
        await act('saveCard', { card: cardDraft })
        setCardDraft(null)
        setNote('策略卡已保存')
      }

      /* ---------------------------------------------------- 数据库（数据集） */

      const mapAt = (list, index, patch) => list.map((x, i) => (i === index ? Object.assign({}, x, patch) : x))
      const patchDb = (patch) => { setDbDraft(Object.assign({}, dbDraft, patch)); setDbDirty(true) }
      const patchField = (index, patch) => patchDb({ fields: mapAt(dbDraft.fields, index, patch) })
      const setRowValue = (index, key, value) => {
        const values = Object.assign({}, dbDraft.rows[index].values)
        if (value === '') delete values[key]
        else values[key] = value
        patchDb({ rows: mapAt(dbDraft.rows, index, { values }) })
      }
      const setRowTags = (index, text) => {
        const tags = String(text).split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean)
        patchDb({ rows: mapAt(dbDraft.rows, index, { tags }) })
      }
      const setFieldOptions = (index, text) => {
        const options = String(text).split(/[,，]/).map((t) => t.trim()).filter(Boolean)
        patchField(index, { options })
      }
      const addField = () => {
        const used = new Set(dbDraft.fields.map((f) => f.key))
        let key = 'f' + (dbDraft.fields.length + 1)
        while (used.has(key)) key += 'x'
        patchDb({ fields: dbDraft.fields.concat([{ key, label: '新字段', type: 'text', unit: '', options: [] }]) })
      }
      const removeField = (index) => {
        const field = dbDraft.fields[index]
        const used = dbDraft.rows.filter((r) => r.values[field.key] !== undefined && r.values[field.key] !== '').length
        if (used && !window.confirm('删除字段「' + field.label + '」会清掉 ' + used + ' 行的数据，确定？')) return
        patchDb({ fields: dbDraft.fields.filter((_, i) => i !== index) })
      }
      const addRow = () => patchDb({ rows: dbDraft.rows.concat([{ id: uid('row'), date: today(), values: {}, tags: [] }]) })
      const removeRow = (index) => patchDb({ rows: dbDraft.rows.filter((_, i) => i !== index) })
      const setRowDate = (index, value) => patchDb({ rows: mapAt(dbDraft.rows, index, { date: value }) })

      const patchDerived = (index, patch) => patchDb({ derived: mapAt(dbDraft.derived || [], index, patch) })
      const addDerived = () => patchDb({
        derived: (dbDraft.derived || []).concat([{
          key: uid('d'),
          label: '判断',
          rules: [{ when: [{ key: (dbDraft.fields[0] || {}).key || '', op: '>', value: '' }], output: '' }],
          otherwise: ''
        }])
      })
      const removeDerived = (index) => patchDb({ derived: (dbDraft.derived || []).filter((_, i) => i !== index) })
      const patchDerivedRule = (di, ri, patch) => patchDerived(di, { rules: mapAt(dbDraft.derived[di].rules, ri, patch) })
      const setDerivedCondition = (di, ri, patch) => {
        const rule = dbDraft.derived[di].rules[ri]
        const when = [Object.assign({ key: '', op: '>', value: '' }, (rule.when || [])[0], patch)]
        patchDerivedRule(di, ri, { when })
      }
      const addDerivedRule = (di) => patchDerived(di, {
        rules: dbDraft.derived[di].rules.concat([{ when: [{ key: (dbDraft.fields[0] || {}).key || '', op: '>', value: '' }], output: '' }])
      })
      const removeDerivedRule = (di, ri) => patchDerived(di, { rules: dbDraft.derived[di].rules.filter((_, i) => i !== ri) })

      const importRows = () => {
        const text = dbImportText.trim()
        if (!text) { setNote('先粘贴内容'); return }
        const lines = text.split(/\r?\n/).filter((l) => l.trim())
        if (lines.length < 2) { setNote('至少要有一行表头 + 一行数据'); return }
        const delim = lines[0].includes('\t') ? '\t' : ','
        const header = splitCsvLine(lines[0], delim).map((x) => x.trim())
        const byLabel = {}
        for (const f of dbDraft.fields) byLabel[f.label] = f.key
        const map = header.map((h) => (h === '日期' || h === 'date') ? '__date__' : (byLabel[h] || null))
        const unknown = header.filter((h, k) => !map[k])
        if (unknown.length) { setNote('这些表头没有对应字段，先加字段或改字段名：' + unknown.join('、')); return }
        const rows = []
        for (const line of lines.slice(1)) {
          const cells = splitCsvLine(line, delim)
          const row = { id: uid('row'), date: '', values: {}, tags: [] }
          map.forEach((key, k) => {
            const cell = (cells[k] || '').trim()
            if (key === '__date__') row.date = /^\d{4}-\d{2}-\d{2}$/.test(cell) ? cell : ''
            else if (key && cell) row.values[key] = cell
          })
          if (row.date || Object.keys(row.values).length) rows.push(row)
        }
        if (!rows.length) { setNote('没有可导入的行'); return }
        if (!window.confirm('将追加 ' + rows.length + ' 行（表头：' + header.join(' / ') + '），继续？')) return
        patchDb({ rows: dbDraft.rows.concat(rows) })
        setDbImportOpen(false)
        setDbImportText('')
        setNote('已导入 ' + rows.length + ' 行，记得点「保存数据集」')
      }

      const openDataset = async (ds) => {
        if (dbDirty && !window.confirm('当前数据集有未保存改动，切换会丢掉，继续？')) return
        let full = ds
        if ((!full.rows || full.rows.length === 0) && (full.rowCount || 0) > 0) {
          const res = await act('getDataset', { id: ds.id })
          if (res && res.theory && res.theory.dataset) full = res.theory.dataset
        }
        setDbDraft(JSON.parse(JSON.stringify(full)))
        setDbDirty(false)
        setDbFilter('')
        setDbLimit(full.id === FIELD_DICT_ID ? 500 : 10)
      }
      const newDataset = (template) => {
        if (dbDirty && !window.confirm('当前数据集有未保存改动，新建会丢掉，继续？')) return
        setDbLimit(10)
        if (template === 'profile') {
          setDbDraft({
            id: uid('ds'), kind: 'table', name: '股票档案',
            note: '每只股票一行：游资/机构分类，按周或按月复核（行日期=复核日期）',
            fields: [
              { key: 'f_code', label: '代码', type: 'text', unit: '', options: [] },
              { key: 'f_name', label: '名称', type: 'text', unit: '', options: [] },
              { key: 'f_type', label: '分类', type: 'enum', unit: '', options: ['游资', '机构', '混合', '待定'] },
              { key: 'f_note', label: '依据', type: 'text', unit: '', options: [] }
            ],
            derived: [], rows: []
          })
        } else if (template === 'eval27') {
          const names = eval27 ? eval27.industries.map((i) => i.name) : ['默认']
          setDbDraft({
            id: uid('ds'), kind: 'eval27', standardId: 'std-27', name: '27组合评价',
            note: '量比/换手率/振幅 → 27 组合编号与含义；行业阈值在「评价规则」里改',
            fields: [
              { key: 'f_stock', label: '股票', type: 'text', unit: '', options: [] },
              { key: 'f_industry', label: '行业', type: 'enum', unit: '', options: names },
              { key: 'f_vol', label: '量比', type: 'number', unit: '', options: [] },
              { key: 'f_turn', label: '换手率', type: 'number', unit: '%', options: [] },
              { key: 'f_amp', label: '振幅', type: 'number', unit: '%', options: [] }
            ],
            derived: [], rows: []
          })
        } else {
          setDbDraft({ id: uid('ds'), kind: 'table', name: '', note: '', fields: [], derived: [], rows: [] })
        }
        setDbDirty(false)
        setDbFilter('')
      }

      /* 字段规则编辑：规则属于字段，不属于数据库 */
      const buildSearchPrompt = (std) => {
        const names = ((std.engine && std.engine.industries) || []).map((i) => i.name).filter((n) => n && n !== '默认')
        return [
          '请联网搜索并核对 A 股【全部行业】的「' + std.name + '」分档阈值（单位：%）。',
          '分档规则：低 = 不超过 X；中 = 大于 X 且不超过 Y；高 = 大于 Y。X 必须小于 Y。',
          '覆盖范围：按东方财富/申万行业分类的**全部一级行业**（约 30 个），不要只给下面这些；下列已有行业必须包含：' + names.join('、'),
          '参考来源优先：交易所/券商研报/通达信或同花顺公式说明。',
          '只输出 JSON，不要解释：{"industries":[{"name":"证券","low":2,"mid":4},{"name":"其他行业","low":..,"mid":..}]}'
        ].join('\n')
      }

      const copyPrompt = async () => {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(promptText)
          setNote('提示词已复制，粘到有联网的 AI 里跑，再把 JSON 贴回「导入规则」')
        } catch {
          setNote('复制失败，请手动选中上面的文字复制')
        }
      }

      const startStdEdit = (std) => {
        setStdEdit({ id: std.id, draft: JSON.parse(JSON.stringify(std)) })
        setStdOpen(std.id)
        setRuleImportOpen(false)
        setRuleImportText('')
        setPromptOpen(false)
        setPromptText('')
      }
      const patchStdEngine = (patch) => setStdEdit({
        id: stdEdit.id,
        draft: Object.assign({}, stdEdit.draft, { engine: Object.assign({}, stdEdit.draft.engine, patch) })
      })
      const patchStdThreshold = (patch) => patchStdEngine({ thresholds: Object.assign({}, (stdEdit.draft.engine || {}).thresholds, patch) })
      const patchStdIndustry = (index, patch) => patchStdEngine({
        industries: ((stdEdit.draft.engine || {}).industries || []).map((x, i) => (i === index ? Object.assign({}, x, patch) : x))
      })
      const addStdIndustry = () => patchStdEngine({
        industries: ((stdEdit.draft.engine || {}).industries || []).concat([{ name: '新行业', low: 3, mid: 7 }])
      })
      const removeStdIndustry = (index) => patchStdEngine({
        industries: ((stdEdit.draft.engine || {}).industries || []).filter((_, i) => i !== index)
      })
      const patchStdCombo = (index, patch) => patchStdEngine({
        combos: ((stdEdit.draft.engine || {}).combos || []).map((c, i) => (i === index ? Object.assign({}, c, patch) : c))
      })

      const patchInput = (ii, patch) => setStdEdit({
        id: stdEdit.id,
        draft: Object.assign({}, stdEdit.draft, {
          inputs: (stdEdit.draft.inputs || []).map((x, i) => (i === ii ? Object.assign({}, x, patch) : x))
        })
      })
      const addInput = () => setStdEdit({
        id: stdEdit.id,
        draft: Object.assign({}, stdEdit.draft, {
          inputs: (stdEdit.draft.inputs || []).concat([{ key: 'in' + Date.now().toString(36), label: '新输入', type: 'text', ref: '', refOutput: '' }])
        })
      })
      const removeInput = (ii) => setStdEdit({
        id: stdEdit.id,
        draft: Object.assign({}, stdEdit.draft, {
          inputs: (stdEdit.draft.inputs || []).filter((_, i) => i !== ii)
        })
      })
      const patchOutput = (oi, patch) => setStdEdit({
        id: stdEdit.id,
        draft: Object.assign({}, stdEdit.draft, {
          outputs: (stdEdit.draft.outputs || []).map((x, i) => (i === oi ? Object.assign({}, x, patch) : x))
        })
      })
      const addOutput = () => setStdEdit({
        id: stdEdit.id,
        draft: Object.assign({}, stdEdit.draft, {
          outputs: (stdEdit.draft.outputs || []).concat([{ key: 'out' + Date.now().toString(36), label: '新输出', type: 'text', options: [] }])
        })
      })
      const removeOutput = (oi) => setStdEdit({
        id: stdEdit.id,
        draft: Object.assign({}, stdEdit.draft, {
          outputs: (stdEdit.draft.outputs || []).filter((_, i) => i !== oi)
        })
      })
      const inputLocked = (std, inp) => {
        if (inp.type === 'standard') return true
        if (std.kind === 'band') return ['vol', 'turn', 'amp', 'industry'].includes(inp.key)
        return false
      }
      const outputLocked = (std, out) => ['band', 'id', 'meaning', 'value', 'score'].includes(out.key)
      const saveStdRules = async () => {
        if (!stdEdit) return
        await act('saveStandards', { standards: [stdEdit.draft] })
        setStdEdit(null)
        setNote('字段规则已保存，引用它的表立即生效')
      }

      const applyImportedEngine = (enginePatch, summary) => {
        setStdEdit({
          id: stdEdit.id,
          draft: Object.assign({}, stdEdit.draft, {
            engine: Object.assign({}, stdEdit.draft.engine, enginePatch),
            source: Object.assign({}, stdEdit.draft.source, {
              mode: 'import',
              note: '导入于 ' + localToday(),
              updatedAt: new Date().toISOString()
            })
          })
        })
        setRuleImportOpen(false)
        setRuleImportText('')
        setNote(summary)
      }

      const parseRuleImport = () => {
        const std = stdEdit && stdEdit.draft
        if (!std) return
        const raw = String(ruleImportText || '').trim()
        if (!raw) { setNote('先粘贴规则 JSON'); return }
        let data
        try { data = JSON.parse(raw) } catch (e) { setNote('JSON 解析失败：' + e.message); return }
        if (std.kind === 'band') {
          if (Array.isArray(data)) {
            const industries = data.map((x) => ({
              name: String((x && (x.name || x['行业'])) || '').trim(),
              low: Number(x && (x.low !== undefined ? x.low : x['低'])),
              mid: Number(x && (x.mid !== undefined ? x.mid : x['中']))
            })).filter((x) => x.name && Number.isFinite(x.low) && Number.isFinite(x.mid))
            if (!industries.length) { setNote('没解析到行业（需要 name/low/mid）'); return }
            const bad = industries.filter((x) => x.low > x.mid)
            applyImportedEngine({ mode: 'industry', industries }, '已导入 ' + industries.length + ' 个行业' + (bad.length ? '；有 ' + bad.length + ' 行低>中，请检查' : ''))
            return
          }
          if (data && typeof data === 'object') {
            const patch = {}
            const notes = []
            if (data.thresholds) {
              const low = Number(data.thresholds.low)
              const mid = Number(data.thresholds.mid)
              if (!Number.isFinite(low) || !Number.isFinite(mid) || low > mid) { setNote('阈值不合法：需要 low ≤ mid 的数字'); return }
              patch.thresholds = { low, mid }
              notes.push('量比阈值 ' + low + ' / ' + mid)
            }
            if (Array.isArray(data.industries)) {
              const industries = data.industries.map((x) => ({
                name: String(x.name || '').trim(), low: Number(x.low), mid: Number(x.mid)
              })).filter((x) => x.name && Number.isFinite(x.low) && Number.isFinite(x.mid))
              if (!industries.length) { setNote('industries 里没有合法行'); return }
              patch.mode = 'industry'
              patch.industries = industries
              notes.push(industries.length + ' 个行业')
            }
            if (!Object.keys(patch).length) { setNote('JSON 里没有 thresholds 或 industries'); return }
            applyImportedEngine(patch, '已导入：' + notes.join('，'))
            return
          }
          setNote('该字段需要 {"thresholds":{low,mid}} 或行业数组')
          return
        }
        if (std.kind === 'combo') {
          const list = Array.isArray(data) ? data : (data && Array.isArray(data.combos) ? data.combos : null)
          if (!list) { setNote('JSON 里没有 combos 数组'); return }
          const combos = []
          let skipped = 0
          list.forEach((c, index) => {
            const vol = ['低', '中', '高'].includes(c && c.vol) ? c.vol : ''
            const turn = ['低', '中', '高'].includes(c && c.turn) ? c.turn : ''
            const amp = ['低', '中', '高'].includes(c && c.amp) ? c.amp : ''
            if (!vol || !turn || !amp) { skipped++; return }
            combos.push({
              id: Number.isFinite(Number(c.id)) ? Number(c.id) : index + 1,
              vol, turn, amp,
              meaning: String(c.meaning || '').slice(0, 100),
              value: String(c.value || '').slice(0, 40),
              score: Number.isFinite(Number(c.score)) ? Number(c.score) : 1
            })
          })
          if (!combos.length) { setNote('没有合法组合（vol/turn/amp 要是 低/中/高）'); return }
          const seen = new Set()
          let dup = 0
          combos.forEach((c) => {
            const k = c.vol + '/' + c.turn + '/' + c.amp
            if (seen.has(k)) dup++
            seen.add(k)
          })
          const parts = ['已导入 ' + combos.length + ' 条组合']
          if (skipped) parts.push(skipped + ' 条档位不合法已跳过')
          if (dup) parts.push('重复 ' + dup + ' 条')
          if (combos.length !== 27) parts.push('应为 27 条')
          applyImportedEngine({ combos }, parts.join('；'))
          return
        }
        setNote('文档标准不需要导入规则')
      }

      const stdWarnings = () => {
        const std = stdEdit && stdEdit.draft
        if (!std) return []
        const engine = std.engine || {}
        const out = []
        if (std.kind === 'band' && engine.mode === 'industry') {
          (engine.industries || []).forEach((x) => {
            if (!(Number(x.low) <= Number(x.mid))) out.push('行业「' + x.name + '」低 > 中')
          })
        }
        if (std.kind === 'band' && engine.mode !== 'industry') {
          if (!(Number((engine.thresholds || {}).low) <= Number((engine.thresholds || {}).mid))) out.push('量比阈值需要 低 ≤ 中')
        }
        if (std.kind === 'combo') {
          const n = (engine.combos || []).length
          if (n !== 27) out.push('组合数 ' + n + '（应为 27）')
        }
        return out
      }

      const stdOutputsOf = (ds) => {
        const std = standards.find((s) => s.id === (ds && ds.standardId))
        return std && Array.isArray(std.outputs) ? std.outputs : []
      }
      const stdRowValue = (ds, row, outputKey) => {
        const std = standards.find((s) => s.id === (ds && ds.standardId))
        if (!std) return ''
        const values = {}
        for (const input of std.inputs || []) {
          const fieldKey = (ds.inputMap || {})[input.key]
          if (fieldKey) values[input.key] = (row.values || {})[fieldKey]
        }
        const out = computeStandard(standards, std.id, values)
        return out[outputKey] === undefined ? '' : out[outputKey]
      }
      const createOutputDataset = (std) => {
        if (!std) { setNote('先选一个可执行字段'); return }
        const fields = [{ key: 'f_stock', label: '股票', type: 'text', unit: '', options: [] }]
        const inputMap = {}
        for (const input of std.inputs || []) {
          if (input.type === 'standard') continue
          const key = 'in_' + input.key
          inputMap[input.key] = key
          fields.push({
            key,
            label: input.label,
            type: input.type === 'enum' ? 'enum' : (input.type === 'number' ? 'number' : 'text'),
            unit: '',
            options: []
          })
        }
        setDbDraft({
          id: uid('ds'),
          kind: 'standard',
          standardId: std.id,
          inputMap,
          name: std.name + '输出表',
          note: '由字段「' + std.name + '」生成；最后一列是它的输出，持仓表头可引用',
          fields,
          derived: [], rows: []
        })
        setDbDirty(true)
        setDbFilter('')
      }

      const evalToLog = (row, ev) => {
        if (!cards.length) { setNote('先建一张策略卡，再记验证'); return }
        const c = ev.combo
        setLogDraft(Object.assign(emptyLog(), {
          date: row.date || today(),
          symbol: String(row.values.f_stock || ''),
          cardId: cards[0].id,
          review: c ? ('组合#' + c.id + ' ' + c.meaning + '（' + c.value + '，评分 ' + c.score + '）') : '来自 27 组合评价'
        }))
        setBackToCard('')
        setView('logs')
        setNote('')
      }

      const ruleMatrix = (combos) => {
        const cell = (vol, turn, amp) => {
          const c = (combos || []).find((x) => x.vol === vol && x.turn === turn && x.amp === amp)
          if (!c) return h('div', { key: vol + turn + amp, style: { padding: 6, border: '1px dashed #dde3ee', borderRadius: 8, fontSize: 11, color: '#98a2b3' } }, '—')
          const bg = c.score >= 4 ? '#fee2e2' : c.score >= 3 ? '#fff7e6' : '#e8f7f0'
          const fg = c.score >= 4 ? '#b42318' : c.score >= 3 ? '#b45309' : '#047857'
          return h('div', { key: vol + turn + amp, style: { padding: 6, borderRadius: 8, background: bg, color: fg, fontSize: 11, lineHeight: 1.35 } },
            h('div', { style: { fontWeight: 600 } }, '#' + c.id + ' ' + c.vol + '/' + c.turn + '/' + c.amp),
            h('div', null, c.meaning || '—'),
            h('div', { style: { opacity: 0.85 } }, c.value + ' · ' + c.score + '分'))
        }
        return h('div', null,
          ['低', '中', '高'].map((vol) => h('div', { key: vol, style: { marginBottom: 10 } },
            h('div', { className: 'pos-muted', style: { fontSize: 12, fontWeight: 600, marginBottom: 4 } }, '量比 ' + vol + '（列=振幅，行=换手）'),
            h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 } },
              ['低', '中', '高'].map((amp) => h('div', { key: amp, style: { display: 'grid', gap: 6 } },
                ['低', '中', '高'].map((turn) => cell(vol, turn, amp))))))),
          h('div', { className: 'pos-muted', style: { fontSize: 11 } }, '色阶：红=4分以上 · 黄=3分 · 绿=2分以下'))
      }

      const stdRuleEditor = () => {
        const std = stdEdit.draft
        const engine = std.engine || {}
        if (std.kind === 'band') {
          if (engine.mode === 'industry') {
            return h('div', null,
              h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 6 } }, '每行一个行业：不超过「低≤」算低档，介于两者算中档，再高就是高档。'),
              h('div', { className: 'pos-table-wrap', style: { maxHeight: 280 } },
                h('table', { className: 'pos-table' },
                  h('thead', null, h('tr', null, ['行业', '低', '中', '高（只读）', '操作'].map((t, k) => h('th', { key: k }, t)))),
                  h('tbody', null, (engine.industries || []).map((ind, i) => h('tr', { key: i },
                    h('td', null, h('input', { className: 'pos-input', style: { width: 130 }, value: ind.name, onChange: (e) => patchStdIndustry(i, { name: e.target.value }) })),
                    h('td', null, h('input', { className: 'pos-input num', value: ind.low, onChange: (e) => patchStdIndustry(i, { low: e.target.value }) })),
                    h('td', null, h('input', { className: 'pos-input num', value: ind.mid, onChange: (e) => patchStdIndustry(i, { mid: e.target.value }) })),
                    h('td', { className: 'pos-muted' }, '>' + ind.mid),
                    h('td', null, ind.name === '默认'
                      ? h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '兜底')
                      : h('button', { className: 'pos-link danger', onClick: () => removeStdIndustry(i) }, '删除'))))))),
              h('button', { className: 'pos-mini', style: { marginTop: 6 }, onClick: addStdIndustry }, '+ 新增行业'))
          }
          return h('div', { className: 'pos-row-inline' },
            h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '低 ≤'),
            h('input', { className: 'pos-input num', value: (engine.thresholds || {}).low, onChange: (e) => patchStdThreshold({ low: e.target.value }) }),
            h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '中 ≤'),
            h('input', { className: 'pos-input num', value: (engine.thresholds || {}).mid, onChange: (e) => patchStdThreshold({ mid: e.target.value }) }),
            h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '超过即高（全行业通用）'))
        }
        if (std.kind === 'combo') {
          return h('div', null,
            ruleMatrix(engine.combos || []),
            h('div', { className: 'pos-table-wrap', style: { maxHeight: 300, marginTop: 10 } },
              h('table', { className: 'pos-table' },
                h('thead', null, h('tr', null, ['#', '量比', '换手', '振幅', '市场含义', '实战价值', '评分'].map((t, k) => h('th', { key: k }, t)))),
                h('tbody', null, (engine.combos || []).map((c, ci) => h('tr', { key: c.id },
                  h('td', null, String(c.id)),
                  h('td', null, c.vol),
                  h('td', null, c.turn),
                  h('td', null, c.amp),
                  h('td', null, h('input', { className: 'pos-input', style: { width: '100%', minWidth: 220 }, value: c.meaning, onChange: (e) => patchStdCombo(ci, { meaning: e.target.value }) })),
                  h('td', null, h('input', { className: 'pos-input', style: { width: 150 }, value: c.value, onChange: (e) => patchStdCombo(ci, { value: e.target.value }) })),
                  h('td', null, h('input', { className: 'pos-input num', value: c.score, onChange: (e) => patchStdCombo(ci, { score: e.target.value }) }))))))))
        }
        return null
      }

      const renderEvalTrial = () => {
        const ev = runEval({
          f_industry: evalTrial.industry, f_vol: evalTrial.vol, f_turn: evalTrial.turn, f_amp: evalTrial.amp
        })
        const c = ev.combo
        return h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
          h('div', { className: 'pos-linked-head' }, '试算：不写数据，直接看会命中哪一条'),
          h('div', { className: 'pos-row-inline' },
            h('select', { className: 'pos-select', value: evalTrial.industry, onChange: (e) => setEvalTrial(Object.assign({}, evalTrial, { industry: e.target.value })) },
              h('option', { value: '' }, '选行业'),
              (eval27 ? eval27.industries : []).map((i) => h('option', { key: i.name, value: i.name }, i.name))),
            h('input', { className: 'pos-input num', placeholder: '量比', value: evalTrial.vol, onChange: (e) => setEvalTrial(Object.assign({}, evalTrial, { vol: e.target.value })) }),
            h('input', { className: 'pos-input num', placeholder: '换手%', value: evalTrial.turn, onChange: (e) => setEvalTrial(Object.assign({}, evalTrial, { turn: e.target.value })) }),
            h('input', { className: 'pos-input num', placeholder: '振幅%', value: evalTrial.amp, onChange: (e) => setEvalTrial(Object.assign({}, evalTrial, { amp: e.target.value })) }),
            h('span', { className: 'pos-muted', style: { fontSize: 12 } },
              c ? ('# ' + c.id + ' · ' + c.meaning + ' · ' + c.value + ' · 评分 ' + c.score + '（' + ev.volBand + '/' + ev.turnBand + '/' + ev.ampBand + '）')
                : '填齐行业 + 三个数，自动出结果')
          )
        )
      }

      const saveDataset = async () => {
        if (!dbDraft) return
        if (!String(dbDraft.name || '').trim()) { setNote('数据集名称不能为空'); setSaveMsg('名称不能为空'); return }
        setSaveMsg('保存中…')
        try {
          const res = await act('saveDataset', { dataset: dbDraft })
          const saved = res && res.theory ? (res.theory.datasets || []).find((d) => d.id === dbDraft.id) : null
          if (saved) {
            setDbDraft(Object.assign({}, dbDraft, {
              createdAt: saved.createdAt,
              rowCount: dbDraft.rows.length,
              updatedAt: saved.updatedAt
            }))
          }
          setDbDirty(false)
          setNote('数据集已保存')
          setSaveMsg('已保存 ' + new Date().toLocaleTimeString() + '（' + dbDraft.rows.length + ' 行）')
        } catch (error) {
          setSaveMsg('保存失败：' + (error && error.message ? error.message : error))
        }
      }
      const importScanned = async (file) => {
        if (fileBusy) return
        setFileBusy(file.name)
        try {
          const dirPath = (data && data.lastScan && data.lastScan.dir) || ''
          const full = dirPath + (dirPath.endsWith('\\') ? '' : '\\') + file.name
          const res = await act('createFileDataset', { path: full, name: file.name })
          const created = res && res.theory && (res.theory.datasets || []).find((d) => d.name === file.name)
          if (created) await openDataset(created)
          showToast('已导入：' + file.name)
        } finally {
          setFileBusy('')
        }
      }
      // 数据库页直接选文件：浏览器读到内容 → 发服务端 → 存进数据文件夹 → 建表
      const importPickedFiles = async (fileList) => {
        const list = Array.from(fileList || [])
        for (const f of list) {
          if (fileBusy) return
          setFileBusy('pick:' + f.name)
          try {
            const dataUrl = await new Promise((resolvePromise, rejectPromise) => {
              const reader = new FileReader()
              reader.onload = () => resolvePromise(String(reader.result || ''))
              reader.onerror = () => rejectPromise(new Error('读不到这个文件'))
              reader.readAsDataURL(f)
            })
            const res = await act('importPickedFile', { name: f.name, data: dataUrl })
            if (!res) continue
            const info = res.theory && res.theory.lastImport
            const ds = info && info.datasetId
              ? (res.theory.datasets || []).find((d) => d.id === info.datasetId)
              : null
            if (ds) await openDataset(ds)
            showToast('已导入：' + ((info && info.name) || f.name))
          } catch (error) {
            showToast('导入失败（' + f.name + '）：' + (error && error.message ? error.message : error))
          } finally {
            setFileBusy('')
          }
        }
      }

      const deleteDataset = async () => {        if (!dbDraft || !String(dbDraft.id || '').trim()) return
        if (!window.confirm('删除数据集「' + (dbDraft.name || '未命名') + '」及其全部行？不可恢复。')) return
        await act('deleteDataset', { id: dbDraft.id })
        setDbDraft(null)
        setDbDirty(false)
      }

      const emptyLog = () => ({
        id: '', date: today(), symbol: '', stage: STAGES[0], cardId: cards[0] ? cards[0].id : '',
        entryReason: '', emotionBefore: BEFORE[0], emotionAfter: AFTER[0], planned: true, deviation: '',
        pnl: '', pnlRatio: '', review: ''
      })
      const newLog = () => { if (!cards.length) { setNote('先建一张策略卡'); return } setLogDraft(emptyLog()) }
      const startLogForCard = (card) => {
        setLogDraft(Object.assign(emptyLog(), { cardId: card.id, date: today() }))
        setBackToCard(card.id)
        setView('logs')
        setNote('')
      }
      const openLog = (log) => {
        setLogDraft(JSON.parse(JSON.stringify(log)))
        setBackToCard('')
        setView('logs')
        setNote('')
      }
      const saveLog = async () => {
        if (!logDraft) return
        if (logDraft.planned === false && !String(logDraft.deviation || '').trim()) {
          setNote('未按计划执行时，偏离原因必填')
          return
        }
        await act('saveLog', { log: logDraft })
        setLogDraft(null)
        setNote('日志已保存')
        if (backToCard) {
          setExpanded(backToCard)
          setView('backtest')
          setBackToCard('')
        }
      }

      const filteredLogs = logs.filter((l) =>
        (!filterCard || l.cardId === filterCard) &&
        (!filterSymbol || l.symbol.includes(filterSymbol)) &&
        (!filterFrom || l.date >= filterFrom) &&
        (!filterTo || l.date <= filterTo)
      ).sort((a, b) => String(b.date).localeCompare(String(a.date)))

      const linkedCard = logDraft ? cards.find((c) => c.id === logDraft.cardId) : null
      const looseLogs = logs.filter((l) => !cards.some((c) => c.id === l.cardId))
      const untestedCards = cards.filter((c) =>
        !logs.some((l) => l.cardId === c.id) &&
        !(((data && data.backtests) || []).some((r) => r.cardId === c.id))
      ).length
      const dedupeDatasets = (list) => {
        const byPath = new Map()
        const out = []
        for (const ds of list) {
          const path = ds.fileSource && ds.fileSource.path
          if (!path) { out.push(ds); continue }
          const prev = byPath.get(path)
          if (!prev) { byPath.set(path, ds); out.push(ds); continue }
          if ((ds.rowCount || 0) > (prev.rowCount || 0)) {
            const at = out.indexOf(prev)
            if (at >= 0) out[at] = ds
            byPath.set(path, ds)
          }
        }
        return out
      }

      const btStdDef = standards.find((s) => s.id === btStd)
      const btDsDef = dedupeDatasets(datasets).find((d) => d.id === btDs)
      const btInputs = btStdDef ? (btStdDef.inputs || []).filter((i) => i.type !== 'standard') : []
      const btRuns = (data && data.backtests) ? data.backtests : []
      // 策略卡条件字段：同花顺原字段（固定顺序）→ 快速补列 → 用户本地字段 → 持仓计算类（回测临时字段）
      const fieldGroups = (() => {
        const list = dedupeDatasets(datasets).filter((d) => d.id !== 'ds-positions')
        const groups = []
        groups.push({ label: '同花顺原字段', options: THS_FIELDS.map((v) => ({ value: v, text: v })) })
        const quick = CALC_COLS.map((c) => c.label).concat(['分钟号'])
        groups.push({ label: '快速补列', options: quick.map((v) => ({ value: v, text: v })) })
        const local = []
        const addLocal = (v) => {
          if (!v || THS_FIELDS.includes(v) || quick.includes(v) || local.includes(v)) return
          local.push(v)
        }
        for (const t of (data && data.localTemplates) || []) addLocal(t && t.name)
        for (const std of standards || []) {
          const outs = Array.isArray(std.outputs) ? std.outputs.filter((o) => o && o.key) : []
          if (!outs.length) { if (std.kind !== 'text') addLocal(std.name); continue }
          if (outs.length === 1) addLocal(std.name)
          else outs.forEach((o) => addLocal(std.name + '·' + (o.label || o.key)))
        }
        for (const d of list) for (const st of d.appliedColumns || []) addLocal(st && st.out)
        if (local.length) groups.push({ label: '用户本地字段', options: local.map((v) => ({ value: v, text: v })) })
        // 持仓计算类 = 回测时按每笔持仓临时算的字段，不是数据库「持仓」表的列
        groups.push({
          label: '持仓计算类',
          options: HOLDING_CALC_FIELDS.map((f) => ({ value: f.label, text: f.label }))
        })
        return groups
      })()
      const fieldSelect = (value, onChange, placeholder, width) => {
        const known = fieldGroups.some((g) => g.options.some((o) => o.value === value))
        return h('select', { className: 'pos-select', style: { width: width || 170 }, value: value || '', onChange: (e) => onChange(e.target.value) },
          h('option', { value: '' }, placeholder || '选列'),
          value && !known ? h('option', { value }, value + '（库里没有）') : null,
          fieldGroups.map((g) => h('optgroup', { key: g.label, label: g.label },
            g.options.map((o) => h('option', { key: o.value, value: o.value }, o.text)))))
      }

      const lagField = (label, title, value, onChange) => h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } },
        h('span', { style: { fontSize: 11, color: '#475467', whiteSpace: 'nowrap' } }, label),
        h('input', {
          className: 'pos-input', style: { width: 46 }, type: 'number', min: 0, max: 1000, placeholder: '0',
          title, value, onChange
        }),
        h('span', { style: { fontSize: 11, color: '#667085', whiteSpace: 'nowrap' } }, '根'))
      const slotEditor = (list, apply) => h('div', null,
        (list || []).map((c, ci) => {
          const update = (patch) => apply((list || []).map((x, i) => (i === ci ? Object.assign({}, x, patch) : x)))
          const unitValue = c.valueUnit !== undefined && c.valueUnit !== null ? c.valueUnit : condDefaultUnit(c.field)
          const unitOptions = COND_UNIT_OPTIONS.includes(unitValue) ? COND_UNIT_OPTIONS : COND_UNIT_OPTIONS.concat([unitValue])
          const changeField = (v) => {
            const autoUnit = !c.valueUnit || c.valueUnit === condDefaultUnit(c.field)
            update(Object.assign({ field: v }, autoUnit ? { valueUnit: condDefaultUnit(v) } : {}))
          }
          const enabled = c.enabled !== false
          const mode = ['fixed', 'ref', 'calc'].includes(c.valueMode)
            ? c.valueMode
            : (c.calcExpr ? 'calc' : (c.refField ? 'ref' : 'fixed'))
          const changeMode = (next) => {
            if (next === 'ref') update({ valueMode: 'ref', value: '', valueUnit: '', calcExpr: '' })
            else if (next === 'calc') update({ valueMode: 'calc', value: '', valueUnit: '', refField: '', refOffset: 0, refFactor: 1 })
            else update({ valueMode: 'fixed', refField: '', refOffset: 0, refFactor: 1, calcExpr: '' })
          }
          return h('div', { key: ci, className: 'pos-cond-row' + (enabled ? '' : ' off') },
            h('div', { className: 'pos-cond-side' },
              fieldSelect(c.field, changeField),
              lagField('字段取前', '字段取前 N 根的值（0/空=本根，1=前1根）；持仓计算类字段不支持取前 N 根',
                Number(c.fieldOffset) > 0 ? c.fieldOffset : '', (e) => update({ fieldOffset: e.target.value }))),
            h('select', { className: 'pos-select', style: { width: 64 }, value: c.op, onChange: (e) => update({ op: e.target.value }) },
              ['>', '<', '>=', '<=', '==', '!='].map((o) => h('option', { key: o, value: o }, o))),
            h('div', { className: 'pos-cond-side' },
              h('select', {
                className: 'pos-select', style: { width: 104 },
                title: '右边取值方式：固定值 / 比较列（可取前N根、×系数） / 计算类',
                value: mode,
                onChange: (e) => changeMode(e.target.value)
              },
                h('option', { value: 'fixed' }, '固定值'),
                h('option', { value: 'ref' }, '比较列×系数'),
                h('option', { value: 'calc' }, '计算类')),
              mode === 'fixed'
                ? h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
                    h('input', {
                      className: 'pos-input', style: { width: 82 }, placeholder: '值',
                      value: c.value,
                      onChange: (e) => update({
                        value: e.target.value,
                        valueMode: 'fixed',
                        valueUnit: c.valueUnit || condDefaultUnit(c.field),
                        refField: '', refOffset: 0, refFactor: 1,
                        calcExpr: ''
                      })
                    }),
                    h('select', {
                      className: 'pos-select', style: { width: 72 },
                      title: '固定值单位（只标明口径，不会自动换算）',
                      value: unitValue || '',
                      onChange: (e) => update({ valueUnit: e.target.value, valueMode: 'fixed' })
                    },
                      unitOptions.map((u) => h('option', { key: u || '-', value: u }, u || '单位'))))
                : mode === 'ref'
                  ? h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
                      fieldSelect(c.refField, (v) => {
                        const patch = { valueMode: 'ref', refField: v }
                        if (v) {
                          patch.value = ''
                          patch.valueUnit = ''
                          patch.calcExpr = ''
                          if (!c.refField) { patch.refOffset = 0; patch.refFactor = 1 }
                        }
                        update(patch)
                      }, '比较列', 145),
                      lagField('取前', '比较列取前 N 根的值（0/空=本根，1=前1根）；持仓计算类字段不支持取前 N 根',
                        c.refField && Number(c.refOffset) > 0 ? c.refOffset : '', (e) => update({ refOffset: e.target.value, valueMode: 'ref' })),
                      h('span', { style: { fontSize: 11, color: '#475467', whiteSpace: 'nowrap' } }, '×'),
                      h('input', {
                        className: 'pos-input', style: { width: 62 }, type: 'number', step: '0.001', placeholder: '1',
                        title: '比较列的倍数（可小数，如 0.997）',
                        value: c.refField ? (c.refFactor === undefined || c.refFactor === null ? '' : c.refFactor) : '',
                        onChange: (e) => update({ refFactor: e.target.value, valueMode: 'ref' })
                      }))
                  : h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
                      h('input', {
                        className: 'pos-input', style: { width: 165, fontFamily: 'Consolas, monospace' }, placeholder: '入场价 + 0.6',
                        title: '计算类：字段名/数字 + - * / 和括号，例如 入场价 + 0.6（比入场价高 6 毛）、成本价 × 1.05',
                        value: c.calcExpr || '',
                        onChange: (e) => update({
                          valueMode: 'calc',
                          calcExpr: e.target.value,
                          value: '',
                          valueUnit: '',
                          refField: '', refOffset: 0, refFactor: 1
                        })
                      }))),
            h('button', { className: 'pos-mini', style: { marginBottom: 0 }, onClick: () => apply((list || []).concat([{ field: '', op: '>', value: '', valueMode: 'fixed', enabled: true, valueUnit: '', refField: '', calcExpr: '' }])) }, '+ 条件'),
            h('label', {
              title: '取消勾选后保留这条条件，但回测时暂不使用',
              style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#475467', whiteSpace: 'nowrap' }
            },
              h('input', { type: 'checkbox', checked: enabled, onChange: (e) => update({ enabled: e.target.checked }) }),
              '应用'),
            h('button', { className: 'pos-link danger', onClick: () => apply((list || []).filter((_, i) => i !== ci)) }, '删除'))
        }),
        (list || []).length ? null : h('button', { className: 'pos-mini', onClick: () => apply((list || []).concat([{ field: '', op: '>', value: '', valueMode: 'fixed', enabled: true, valueUnit: '', refField: '', calcExpr: '' }])) }, '+ 条件',))

      // 一个情景的编辑器：单根（当前根）或时序（锚点 + 偏移根）
      const scenarioEditor = (g, gi, title, groups, setGroups) => {
        const group = g || { logic: 'and', conditions: [] }
        const steps = Array.isArray(group.steps) && group.steps.length ? group.steps : null
        const mode = steps ? 'seq' : 'single'
        const setGroup = (patch) => setGroups(groups.map((x, i) => (i === gi ? Object.assign({}, x, patch) : x)))
        const writeSteps = (nextSteps) => {
          const anchor = nextSteps.find((s) => Number(s.offset) === 0) || nextSteps[0] || null
          setGroup({
            steps: nextSteps,
            logic: anchor && anchor.logic === 'or' ? 'or' : 'and',
            conditions: (anchor && anchor.conditions) || []
          })
        }
        const switchMode = (nextMode) => {
          if (nextMode === 'seq') {
            if (steps) return
            writeSteps([
              { offset: 0, logic: group.logic === 'or' ? 'or' : 'and', conditions: (group.conditions && group.conditions.length) ? group.conditions : [{ field: '', op: '>', value: '' }] },
              { offset: 1, logic: 'and', conditions: [{ field: '', op: '>', value: '' }] }
            ])
          } else {
            if (!steps) return
            const anchor = steps.find((s) => Number(s.offset) === 0) || steps[0] || null
            setGroups(groups.map((x, i) => {
              if (i !== gi) return x
              const next = Object.assign({}, x, {
                logic: anchor && anchor.logic === 'or' ? 'or' : 'and',
                conditions: (anchor && anchor.conditions) || []
              })
              delete next.steps
              return next
            }))
          }
        }
        const patchStep = (si, patch) => writeSteps(steps.map((s, i) => (i === si ? Object.assign({}, s, patch) : s)))
        const addStep = () => {
          const list = steps || []
          const maxOffset = list.reduce((m, s) => Math.max(m, Number(s.offset) || 0), 0)
          writeSteps(list.concat([{ offset: maxOffset + 1, logic: 'and', conditions: [{ field: '', op: '>', value: '' }] }]))
        }
        const removeStep = (si) => writeSteps(steps.filter((_, i) => i !== si))
        const deleteGroup = () => setGroups(groups.filter((_, i) => i !== gi))
        const stepBlock = (step, si) => {
          const isAnchor = si === 0
          return h('div', { key: 'step-' + si, className: 'pos-scenario-step' },
            h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', marginBottom: 4, flexWrap: 'wrap' } },
              isAnchor
                ? h('strong', { style: { fontSize: 12 } }, '第1根（锚点，偏移 0）')
                : h('strong', { style: { fontSize: 12 } }, '锚点后第'),
              isAnchor ? null : h('input', {
                className: 'pos-input', style: { width: 64 }, type: 'number', min: 1, max: 1000,
                title: '这一步是锚点后第几根；1=下一根',
                value: step.offset === undefined ? '' : step.offset,
                onChange: (e) => patchStep(si, { offset: e.target.value })
              }),
              isAnchor ? null : h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '根'),
              h('select', {
                className: 'pos-select', style: { width: 120 }, title: '这一根内多条条件的关系',
                value: step.logic === 'or' ? 'or' : 'and',
                onChange: (e) => patchStep(si, { logic: e.target.value })
              },
              h('option', { value: 'and' }, '全部满足（且）'),
              h('option', { value: 'or' }, '任一满足（或）')),
              isAnchor ? null : h('button', { className: 'pos-link danger', onClick: () => removeStep(si) }, '删除这一根')),
            slotEditor(step.conditions || [], (list) => patchStep(si, { conditions: list }))
          )
        }
        return h('div', { key: gi, className: 'pos-scenario-box' },
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4, flexWrap: 'wrap' } },
            h('strong', { style: { fontSize: 12 } }, title),
            h('select', {
              className: 'pos-select', style: { width: 170 }, title: '单根=只看当前这一根；时序=第1根锚点后按偏移核对',
              value: mode,
              onChange: (e) => switchMode(e.target.value)
            },
            h('option', { value: 'single' }, '单根（只看当前根）'),
            h('option', { value: 'seq' }, '时序（锚点+偏移）')),
            h('button', { className: 'pos-link danger', onClick: deleteGroup }, '删除情景')),
          steps
            ? h('div', null,
                h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 6 } },
                  '第1根是锚点；后面每根填「锚点后第 N 根」（1=下一根）。偏移按回测所选数据表的 K 线根数计；所有根都核对完才触发，触发根是偏移最大的那根。'
                  + (title.indexOf('出场') === 0 ? ' 出场时序的锚点不能早于入场根，不会用入场前的条件。' : '')),
                steps.map(stepBlock),
                h('button', { className: 'pos-mini', style: { marginBottom: 0 }, onClick: addStep }, '+ 加一根'))
            : h('div', null,
                h('select', {
                  className: 'pos-select', style: { width: 120, marginBottom: 6 }, title: '这个情景内多条条件的关系',
                  value: group.logic === 'or' ? 'or' : 'and',
                  onChange: (e) => setGroup({ logic: e.target.value })
                },
                h('option', { value: 'and' }, '全部满足（且）'),
                h('option', { value: 'or' }, '任一满足（或）')),
                slotEditor(group.conditions || [], (list) => setGroup({ conditions: list })))
        )
      }

      // 卡片规则编辑区（过滤 / 入场 / 出场 / 兜底）；策略卡编辑和测算历史里的规则编辑共用
      const ruleEditorSections = (draft, setDraft) => h('div', null,
        h('strong', { style: { fontSize: 12, display: 'block', marginBottom: 4 } }, '过滤信号（全部满足才允许开仓；可空）'),
        slotEditor(draft.filters || [], (list) => setDraft(Object.assign({}, draft, { filters: list }))),
        h('strong', { style: { fontSize: 12, display: 'block', marginBottom: 4 } }, '入场情景（任一情景满足就入场；每个情景可选单根或时序）'),
        (() => {
          const setGroups = (groups) => setDraft(Object.assign({}, draft, {
            entryGroups: groups,
            conditions: (groups[0] && groups[0].conditions) || []
          }))
          const groups = cardEntryGroups(draft)
          return h('div', null,
            groups.map((g, gi) => scenarioEditor(g, gi, '入场情景 ' + (gi + 1), groups, setGroups)),
            h('button', {
              className: 'pos-mini', style: { marginBottom: 8 },
              onClick: () => setGroups(groups.concat([{ logic: 'and', conditions: [] }]))
            }, '+ 增加入场情景'))
        })(),
        h('strong', { style: { fontSize: 12, display: 'block', marginBottom: 4 } }, '出场情景（任一情景满足就离场；每个情景可选单根或时序）'),
        (() => {
          const setGroups = (groups) => setDraft(Object.assign({}, draft, {
            exitGroups: groups,
            exitConditions: (groups[0] && groups[0].conditions) || [],
            exitLogic: (groups[0] && groups[0].logic) || 'and'
          }))
          const groups = cardExitGroups(draft)
          return h('div', null,
            groups.map((g, gi) => scenarioEditor(g, gi, '出场情景 ' + (gi + 1), groups, setGroups)),
            h('button', {
              className: 'pos-mini', style: { marginBottom: 8 },
              onClick: () => setGroups(groups.concat([{ logic: 'and', conditions: [] }]))
            }, '+ 增加出场情景'))
        })(),
        h('strong', { style: { fontSize: 12, display: 'block', marginBottom: 4 } }, '兜底 / 止损（逐条 OR：下面任一条件满足，或勾了当日结束，任一触发就离场；要「同时满足」的组合请建出场情景；可空）'),
        h('div', { style: { border: '1px solid #b9c8e0', borderRadius: 6, background: '#f8fafc', padding: '8px 10px', marginBottom: 8 } },
          slotEditor(draft.stopConditions || [], (list) => setDraft(Object.assign({}, draft, { stopConditions: list }))),
          h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, marginTop: 4 } },
            h('span', { style: { color: '#4f6ea9', fontWeight: 600 } }, '或'),
            h('label', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
              h('input', { type: 'checkbox', checked: draft.noOvernight === true, onChange: (e) => setDraft(Object.assign({}, draft, { noOvernight: e.target.checked })) }),
              h('span', null, '当日结束（入场当天最后一根强制清仓；不留隔夜）'))))
      )

      const captureDraft = (patch) => Object.assign({
        id: (btDrafts[btIndex] && btDrafts[btIndex].id) || '',
        cardId: btCard, datasetId: btDs, stockField: btStockCol, stockValue: btStock,
        rangeMode: btRange, dateFrom: btFrom, dateTo: btTo, rowStart: btRowFrom, rowEnd: btRowTo,
        priceField: btPrice, direction: btDir, holdDays: btHolds[0] === undefined ? 0 : btHolds[0], holdDaysList: btHolds.slice(), entryMode: btEntry,
        conditions: btConds.filter((c) => c.field),
        feeModel: btFeeModel,
        slip: btSlip,
        pairOpenCardId: btPair ? btOpenCard : '',
        pairCloseCardId: btPair ? btCloseCard : ''
      }, patch || {})
      const selectFeeStockType = (type) => setBtFeeModel((prev) => Object.assign(defaultFeeModel(type), {
        brokerName: (prev && prev.brokerName) || ''
      }))
      const patchFeeModel = (patch) => setBtFeeModel((prev) => Object.assign({}, prev, patch))
      const feeRateField = (label, key, title) => h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } },
        h('span', { className: 'pos-muted', style: { fontSize: 12 } }, label),
        h('input', {
          className: 'pos-input', type: 'number', step: '0.0001', style: { width: 78 }, title,
          value: btFeeModel[key], onChange: (e) => patchFeeModel({ [key]: e.target.value })
        }),
        h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '%'))
      const toggleBtHold = (n) => setBtHolds((prev) => {
        if (prev.includes(n)) {
          return prev.filter((x) => x !== n)
        }
        return prev.concat([Number(n)]).sort((a, b) => a - b)
      })
      const addBtHoldCustom = () => {
        const raw = btHoldCustom.trim()
        if (raw === '') return
        const n = Number(raw)
        if (!Number.isFinite(n) || n < 0) return
        const v = Math.round(n)
        setBtHolds((prev) => (prev.includes(v) ? prev : prev.concat([v]).sort((a, b) => a - b)))
        setBtHoldCustom('')
      }
      const saveHiddenHoldPresets = (next) => {
        setHiddenHoldPresets(next)
        try { localStorage.setItem('pos.hiddenHoldPresets', JSON.stringify(next)) } catch { /* ignore */ }
      }
      const toggleHiddenHoldPreset = (n) => {
        const hidden = hiddenHoldPresets.includes(n)
        const next = hidden ? hiddenHoldPresets.filter((x) => x !== n) : hiddenHoldPresets.concat([n]).sort((a, b) => a - b)
        saveHiddenHoldPresets(next)
        if (!hidden) setBtHolds((prev) => prev.filter((x) => x !== n))
      }
      // 历史测算列表的一行（只在「历史测算」弹窗里用）
      const CUMULATIVE_DD_TIP = '按所有实际成交逐笔复利后的净值曲线，从阶段最高点到之后最低点的最大跌幅；不是单笔最大回撤，也不是把亏损交易简单相加。'
      const BT_METRIC_TIPS = {
        '组 / 时间': '同一次点击开始测算生成的多条回测属于同一组；同一组只改了持有周期。点组标题可展开/收起；组标题只显示组时间、股票和数据表，其他数值不汇总',
        入场信号: '满足入场情景的总次数（不受当前是否持仓限制）；单持仓下这些信号不一定都能成交，旧记录无此字段时显示 —',
        实际成交: '实际完成的成交笔数；配对模式为交易笔数，信号测试模式无成交',
        最大持有K线根数: '用户设置的持有上限：入场后最多持有 N 根；至清仓 = 不设最大持有根数（出场/止损/当日清仓仍会先触发，都没有时才拿到数据末尾）',
        期望值: '平均每笔净收益（已扣手续费 / 滑点）',
        累计净收益率: '每笔实际成交的净收益逐笔复利：∏(1+每笔收益)-1；已扣手续费/滑点。不是实际成交×期望值的简单相加',
        盈利因子: '总盈利 ÷ 总亏损（按每笔净收益）',
        盈亏比: '平均每笔盈利 ÷ 平均每笔亏损',
        最大回撤: '所有交易里单笔持有期最大回撤的最大值',
        累计最大回撤: CUMULATIVE_DD_TIP,
        过滤: '这条回测保存的过滤条件（全部满足才允许开仓）',
        入场: '这条回测保存的入场情景（任一情景满足就入场）',
        出场: '这条回测保存的出场情景（任一情景满足就离场）',
        兜底: '这条回测保存的兜底/止损条件（逐条或）及当日结束设置'
      }
      const metricInfoIcon = (label, meaning) => h('button', {
        type: 'button',
        className: 'pos-link',
        style: { marginLeft: 4, padding: 0, border: 'none', background: 'transparent', cursor: 'help', fontSize: 11, lineHeight: 1.2 },
        title: '点击查看「' + label + '」的含义',
        onClick: (e) => {
          if (e && e.stopPropagation) e.stopPropagation()
          showToast(label + '：' + meaning)
        }
      }, 'ⓘ')
      // 策略卡编辑器的说明图标：点开弹窗显示 CARD_EDITOR_HELP
      const cardHelpIcon = (titleText) => h('button', {
        type: 'button',
        className: 'pos-link',
        style: { marginLeft: 4, padding: 0, border: 'none', background: 'transparent', cursor: 'help', fontSize: 12, lineHeight: 1.2 },
        title: titleText || '填写说明',
        onClick: (e) => {
          if (e && e.stopPropagation) e.stopPropagation()
          setCardHelpOpen(true)
        }
      }, 'ⓘ')
      // 历史测算行的股票名称可改（只改这条记录，不重新回测）
      const saveBacktestStock = async (run, value) => {
        const next = String(value === undefined || value === null ? '' : value).trim()
        setBtStockEdit(null)
        if (next === String(run.stockValue || '')) return
        const res = await act('updateBacktest', { id: run.id, stockValue: next })
        if (res) showToast(next ? '股票名称已改为：' + next : '已改回「全部」')
      }
      const runDraftOf = (run, holds) => {
        const list = (Array.isArray(holds) && holds.length ? holds : [run.holdDays === undefined ? 30 : run.holdDays])
          .map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 0).map((n) => Math.round(n))
        const holdList = list.length ? Array.from(new Set(list)).sort((a, b) => a - b) : [0]
        return {
          id: '', cardId: run.cardId, datasetId: run.datasetId,
          stockField: run.stockField || '', stockValue: run.stockValue || '',
          rangeMode: run.rangeMode || 'all', dateFrom: run.dateFrom || '', dateTo: run.dateTo || '',
          rowStart: run.rowStart || 1, rowEnd: run.rowEnd || 1000000,
          priceField: run.priceField || '', direction: run.direction || 'sell',
          holdDays: holdList[0], holdDaysList: holdList,
          entryMode: run.entryMode === 'same' || run.entryMode === 'nextClose' ? run.entryMode : 'next',
          conditions: run.conditions || [],
          pairOpenCardId: run.pairOpenCardId || '',
          pairCloseCardId: run.pairCloseCardId || '',
          feeModel: normalizeFeeModelUi(run.feeModel) || defaultFeeModel('A股'),
          feeSide: run.feeSide, slip: run.slip
        }
      }
      const ruleChip = (text, changed, key) => h('span', {
        key,
        className: changed ? 'pos-rule-chip pos-rule-changed' : 'pos-rule-chip',
        style: {
          display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap',
          padding: '1px 6px', borderRadius: 4,
          border: '1px solid ' + (changed ? '#fda29b' : '#d0d5dd'),
          background: changed ? '#fef3f2' : '#f8fafc',
          color: changed ? '#b42318' : '#344054',
          fontWeight: changed ? 700 : 400,
          fontSize: 11.5, lineHeight: 1.45
        }
      }, text)
      const ruleDeletedChip = (text, key) => h('span', {
        key,
        className: 'pos-rule-deleted',
        style: {
          display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap',
          padding: '1px 6px', borderRadius: 4,
          border: '1px dashed #f04438', background: '#fff1f0', color: '#b42318',
          fontSize: 11.5, lineHeight: 1.45, textDecoration: 'line-through'
        }
      }, '已删：' + text)
      const ruleLogic = (logic, key) => h('span', {
        key, style: { color: '#667085', fontSize: 11, whiteSpace: 'nowrap' }
      }, logic === 'or' ? '或' : '且')
      const ruleLabel = (text, changed, key) => h('span', {
        key, style: {
          whiteSpace: 'nowrap', fontWeight: 600, fontSize: 11.5,
          color: changed ? '#b42318' : '#475467'
        }
      }, text)
      const ruleLine = (children, key) => h('div', {
        key, style: { display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'nowrap', minWidth: 0 }
      }, children)
      const ruleCondSeq = (conds, prefix, logic, changed) => {
        const out = []
        ;(conds || []).forEach((c, i) => {
          const path = prefix + ':' + i
          if (i) out.push(ruleLogic(logic, path + ':logic'))
          out.push(ruleChip(condDisplayText(c), changed.has(path), path))
        })
        return out
      }
      const ruleSectionNode = (run, section) => {
        const snapshot = ruleSnapshotOfRun(run)
        if (!snapshot) return '历史快照未保存'
        const changed = new Set((run.ruleDiff && run.ruleDiff.changed) || [])
        const base = ruleBaseSnapshotOfRun(run)
        const removed = new Set((run.ruleDiff && run.ruleDiff.removed) || [])
        const line = (children, key) => ruleLine(children, key)
        if (section === 'filters') {
          const conds = snapshot.filters || []
          const parts = ruleCondSeq(conds, 'filters', 'and', changed)
          if (base) (base.filters || []).forEach((c, i) => {
            if (removed.has('filters:' + i)) parts.push(ruleDeletedChip(condDisplayText(c), 'del-filters-' + i))
          })
          return parts.length ? line(parts, 'filters') : '无'
        }
        if (section === 'stop') {
          const conds = snapshot.stopConditions || []
          const parts = []
          conds.forEach((c, i) => {
            if (i) parts.push(ruleLogic('or', 'stop-or-' + i))
            parts.push(ruleChip(condDisplayText(c), changed.has('stop:' + i), 'stop:' + i))
          })
          if (snapshot.noOvernight) {
            if (parts.length) parts.push(ruleLogic('or', 'stop-or-end'))
            parts.push(ruleChip('当日结束', changed.has('stop:noOvernight'), 'stop-overnight'))
          }
          if (base) {
            ;(base.stopConditions || []).forEach((c, i) => {
              if (!removed.has('stop:' + i)) return
              if (parts.length) parts.push(ruleLogic('or', 'stop-del-or-' + i))
              parts.push(ruleDeletedChip(condDisplayText(c), 'del-stop-' + i))
            })
            if (base.noOvernight && removed.has('stop:noOvernight')) {
              if (parts.length) parts.push(ruleLogic('or', 'stop-del-or-end'))
              parts.push(ruleDeletedChip('当日结束', 'del-overnight'))
            }
          }
          return parts.length ? line(parts, 'stop') : '无'
        }
        const groups = Array.isArray(snapshot[section + 'Groups']) ? snapshot[section + 'Groups'] : []
        if (!groups.length) return '无'
        const rows = []
        const deletedForGroup = (gi) => {
          const baseGroups = base && Array.isArray(base[section + 'Groups']) ? base[section + 'Groups'] : []
          const bg = baseGroups[gi]
          if (!bg) return []
          const chips = []
          const bsteps = scenarioStepsOf(bg)
          if (bsteps) {
            bsteps.forEach((step, si) => (step.conditions || []).forEach((c, i) => {
              const p = section + ':' + gi + ':step:' + si + ':c:' + i
              if (removed.has(p)) chips.push(ruleDeletedChip(condDisplayText(c), 'del-' + p))
            }))
          } else {
            (bg.conditions || []).forEach((c, i) => {
              const p = section + ':' + gi + ':c:' + i
              if (removed.has(p)) chips.push(ruleDeletedChip(condDisplayText(c), 'del-' + p))
            })
          }
          return chips
        }
        groups.forEach((g, gi) => {
          const steps = scenarioStepsOf(g)
          const deleted = deletedForGroup(gi)
          const label = ruleLabel('情景' + (gi + 1), changed.has(section + ':' + gi + ':logic'), section + '-' + gi + '-label')
          if (steps) {
            rows.push(line([label, h('span', { key: 'seq', style: { color: '#667085', fontSize: 11 } }, '（时序）')], section + '-g-' + gi))
            steps.forEach((step, si) => {
              const path = section + ':' + gi + ':step:' + si
              const stepLabel = ruleLabel(step.offset === 0 ? '锚点' : '+' + step.offset + '根', changed.has(path + ':meta'), path + '-meta')
              const seq = ruleCondSeq(step.conditions || [], path + ':c', step.logic === 'or' ? 'or' : 'and', changed)
              rows.push(line([stepLabel, ...seq], path + '-row'))
            })
            if (deleted.length) rows.push(line(deleted, section + '-deleted-' + gi))
          } else {
            const seq = ruleCondSeq(g.conditions || [], section + ':' + gi + ':c', g.logic === 'or' ? 'or' : 'and', changed)
            rows.push(line([label, ...seq, ...deleted], section + ':g:' + gi))
          }
        })
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } }, rows)
      }
      const btHistoryRow = (run, inGroup) => {
        const sum = run.summary || {}
        const hasRuleSnapshot = Boolean(ruleSnapshotOfRun(run))
        const expect = sum.expectancy !== undefined ? sum.expectancy : sum.avgReturn
        const holdRaw = run.holdDays !== undefined ? run.holdDays : run.holdMax
        const holdText = holdRaw === undefined || holdRaw === null || !Number.isFinite(Number(holdRaw))
          ? '—'
          : (Number(holdRaw) === 0 ? '至清仓' : Math.round(Number(holdRaw)) + ' 根')
        const entrySignalCount = run.mode === 'pair'
          ? (sum.entrySignals != null ? Number(sum.entrySignals) : null)
          : (sum.signals != null ? Number(sum.signals) : null)
        const actualTradeCount = run.mode === 'pair' && sum.trades != null ? Number(sum.trades) : null
        return h('tr', { key: run.id, style: inGroup ? { background: '#e6eff9' } : undefined },
        h('td', null, fmtLocal(run.at)),
        h('td', null, btStockEdit && btStockEdit.id === run.id
          ? h('input', {
              className: 'pos-input', style: { width: 110 }, autoFocus: true,
              value: btStockEdit.value, placeholder: '全部',
              onChange: (e) => setBtStockEdit({ id: run.id, value: e.target.value }),
              onBlur: () => { saveBacktestStock(run, btStockEdit.value) },
              onKeyDown: (e) => {
                if (e.key === 'Enter') {
                  if (e.target && e.target.blur) e.target.blur()
                  else saveBacktestStock(run, btStockEdit.value)
                }
                if (e.key === 'Escape') setBtStockEdit(null)
              }
            })
          : h('span', {
              style: { cursor: 'pointer', borderBottom: '1px dashed #98a2b3' },
              title: '点击修改股票名称',
              onClick: () => setBtStockEdit({ id: run.id, value: run.stockValue || '' })
            }, run.stockValue || '全部')),
        h('td', null, run.datasetName || '—'),
        h('td', null, holdText),
        h('td', null, entrySignalCount != null && Number.isFinite(entrySignalCount) ? String(entrySignalCount) : '—'),
        h('td', null, actualTradeCount != null && Number.isFinite(actualTradeCount) ? String(actualTradeCount) : '—'),
        h('td', null, sum.winRate != null ? (sum.winRate * 100).toFixed(1) + '%' : '—'),
        h('td', null, expect != null && Number.isFinite(Number(expect)) ? (Number(expect) * 100).toFixed(2) + '%' : '—'),
        h('td', { title: '每笔实际成交净收益逐笔复利；不是实际成交×期望值的简单相加' }, sum.cumulativeReturn != null && Number.isFinite(Number(sum.cumulativeReturn)) ? (Number(sum.cumulativeReturn) * 100).toFixed(2) + '%' : '—'),
        h('td', null, sum.profitFactor == null ? (sum.profitFactor === null ? '∞' : '—') : Number(sum.profitFactor).toFixed(2)),
        h('td', null, sum.payoff == null ? '—' : Number(sum.payoff).toFixed(2)),
        h('td', null, sum.maxDrawdown != null ? (Number(sum.maxDrawdown) * 100).toFixed(2) + '%' : '—'),
        h('td', { title: CUMULATIVE_DD_TIP }, sum.equityMaxDrawdown != null && Number.isFinite(Number(sum.equityMaxDrawdown)) ? (Number(sum.equityMaxDrawdown) * 100).toFixed(2) + '%' : '—'),
        h('td', { style: { whiteSpace: 'nowrap' } },
          h('button', { className: 'pos-link', onClick: () => openRunDetail(run.id) }, '查看详情'),
          h('button', {
            className: 'pos-link',
            style: { marginLeft: 8 },
            title: '把这次回测的参数装回上面的表单，不会自动重跑',
            onClick: () => applyRunDraft(run, [run.holdDays === undefined ? 30 : run.holdDays])
          }, '套用参数'),
          h('button', {
            className: 'pos-link',
            style: { marginLeft: 8, color: hasRuleSnapshot ? undefined : '#98a2b3', cursor: hasRuleSnapshot ? 'pointer' : 'not-allowed' },
            disabled: !hasRuleSnapshot,
            title: hasRuleSnapshot ? '编辑这次回测保存的临时策略卡（不修改原策略卡）' : '历史快照未保存，不能编辑',
            onClick: () => openRuleEditor(run)
          }, '编辑策略卡'),
          h('button', {
            className: 'pos-link',
            style: { marginLeft: 8 },
            title: '导出这一次回测的明细（CSV）',
            onClick: () => exportRunCsv(run)
          }, '导出'),
          h('button', {
            className: 'pos-link danger',
            style: { marginLeft: 8 },
            onClick: async () => {
              if (confirmKey !== 'bt-' + run.id) { setConfirmKey('bt-' + run.id); return }
              setConfirmKey('')
              const res = await act('deleteBacktest', { id: run.id })
              if (res && res.ok) showToast('已删除')
              else showToast('删除失败：' + ((res && res.error) || '未知错误'))
            }
          }, confirmKey === 'bt-' + run.id ? '确认删除' : '删除')),
        hasRuleSnapshot
          ? ['filters', 'entry', 'exit', 'stop'].map((key) => h('td', {
              key,
              style: { minWidth: 230, whiteSpace: 'normal', verticalAlign: 'top', fontSize: 12, lineHeight: 1.45 }
            }, ruleSectionNode(run, key)))
          : h('td', { colSpan: 4, style: { color: '#8a94a6', fontSize: 12 } }, '历史快照未保存'))
      }
      // 老回测只有日期：打开详情时让服务端按 日期+成交价 反查并补上分钟时间
      const fixRunTimes = async (run) => {
        const list = (Array.isArray(run.trades) && run.trades.length) ? run.trades : (run.sample || [])
        if (!list.length) return
        if (list.every((t) => t.openAt || t.at)) return
        try { await act('backfillRunTimes', { runId: run.id }) } catch { /* ignore */ }
      }
      const openRunDetail = async (id) => {
        setTradeSort(null)
        setTradeWin(null)
        setHistRun(id)
        try {
          const res = await act('getBacktest', { id })
          const full = res && res.theory && res.theory.lastRunDetail
          if (full) { setRunFull(full); fixRunTimes(full) }
        } catch { /* ignore */ }
      }
      const startHistResize = (e) => {
        if (!e || (e.button !== undefined && e.button !== 0)) return
        e.preventDefault()
        e.stopPropagation()
        const handle = e.currentTarget
        const modal = handle && handle.closest ? handle.closest('.pos-modal') : null
        if (!modal) return
        const rect = modal.getBoundingClientRect()
        const startX = Number(e.clientX) || 0
        const startY = Number(e.clientY) || 0
        const startW = rect.width
        const startH = rect.height
        const maxW = Math.max(640, (Number(window.innerWidth) || 1440) - 48)
        const maxH = Math.max(360, (Number(window.innerHeight) || 900) - 48)
        const onMove = (ev) => {
          const width = Math.min(maxW, Math.max(640, startW + (Number(ev.clientX) || 0) - startX))
          const height = Math.min(maxH, Math.max(360, startH + (Number(ev.clientY) || 0) - startY))
          setHistSize({ width: Math.round(width), height: Math.round(height) })
        }
        const onUp = () => {
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
      }
      const applyRunDraft = (run, holds, message) => {
        const draft = runDraftOf(run, holds)
        const nextDrafts = btDrafts.concat([draft])
        setBtDrafts(nextDrafts)
        setBtIndex(nextDrafts.length - 1)
        rememberBtDraft(draft, nextDrafts.length - 1)
        applyDraft(draft)
        setHistOpen(false)
        setHistRun(null)
        showToast(message || '已套用这组参数，点「开始测算」重跑')
      }
      const openRuleEditor = (run) => {
        if (run.pairOpenCardId && run.pairCloseCardId) {
          showToast('配对模式（开仓卡+平仓卡）暂时不能在这里改规则')
          return
        }
        const snapshot = ruleSnapshotOfRun(run)
        if (!snapshot) {
          showToast('这条回测没有保存规则快照，不能在这里编辑')
          return
        }
        const draft = JSON.parse(JSON.stringify(Object.assign({
          filters: [], entryGroups: [], exitGroups: [], stopConditions: [], exitLogic: 'and', noOvernight: false
        }, snapshot)))
        const members = run.batchId
          ? btRuns.filter((r) => r.batchId === run.batchId && r.cardId === run.cardId)
          : [run]
        setHistRuleEdit({ run, base: JSON.parse(JSON.stringify(snapshot)), draft, members: members.length ? members : [run] })
      }
      const feePayloadOfRun = (run) => {
        const model = normalizeFeeModelUi(run && run.feeModel)
        if (model) return { feeModel: model }
        if (run && run.feeSide !== undefined && run.feeSide !== null && Number.isFinite(Number(run.feeSide))) {
          return { feeSide: Number(run.feeSide) }
        }
        return { feeModel: btFeeModel }
      }
      const rerunWithRuleEdit = async (scope) => {
        const edit = histRuleEdit
        if (!edit || btBusy) return
        const members = scope === 'group' ? edit.members : [edit.run]
        const usable = (members || []).filter((m) => !(m.pairOpenCardId && m.pairCloseCardId))
        if (!usable.length) { showToast('这些记录是配对模式，暂时不能按此规则重算'); return }
        setBtBusy(true)
        let generated = 0
        try {
          const batchId = 'btg-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 8)
          for (const m of usable) {
            const res = await act('runBacktest', {
              cardId: m.cardId,
              datasetId: m.datasetId,
              stockField: m.stockField || '',
              stockValue: m.stockValue || '',
              rangeMode: m.rangeMode || 'all',
              dateFrom: m.dateFrom || '',
              dateTo: m.dateTo || '',
              rowStart: m.rowStart || 1,
              rowEnd: m.rowEnd || 1000000,
              priceField: m.priceField || '',
              direction: m.direction || 'sell',
              holdDays: m.holdDays !== undefined && m.holdDays !== null ? m.holdDays : 30,
              entryMode: m.entryMode === 'same' || m.entryMode === 'nextClose' ? m.entryMode : 'next',
              batchId,
              conditions: m.conditions || [],
              pairOpenCardId: '',
              pairCloseCardId: '',
              holdMax: 0,
              ...feePayloadOfRun(m),
              slip: m.slip !== undefined && m.slip !== null && Number.isFinite(Number(m.slip))
                ? Number(m.slip) : Number(btSlip || 0),
              ruleSnapshot: edit.draft,
              ruleBaseSnapshot: edit.base
            })
            if (!res || !res.ok) {
              showToast('按新规则重算失败：' + ((res && res.error) || '未知错误') + (generated ? '（已生成 ' + generated + ' 条）' : ''))
              return
            }
            generated += 1
          }
          if (generated) {
            setHistRuleEdit(null)
            setHistBatchFilter('')
            setHistHoldFilter('')
            setHistDataFilter('')
            showToast('已按新规则重算 ' + generated + ' 条，生成新组（旧组保留）')
          }
        } finally {
          setBtBusy(false)
        }
      }
      const writeRuleEditToCard = async () => {
        const edit = histRuleEdit
        if (!edit || cardSaving) return
        const baseCard = (cards || []).find((c) => c.id === edit.run.cardId)
        if (!baseCard) { showToast('原策略卡不存在，不能写回'); return }
        for (const [kind, groups] of [['入场', edit.draft.entryGroups || []], ['出场', edit.draft.exitGroups || []]]) {
          for (const g of (Array.isArray(groups) ? groups : [])) {
            if (!g || !Array.isArray(g.steps) || !g.steps.length) continue
            let anchor = false
            for (let si = 0; si < g.steps.length; si += 1) {
              const s = g.steps[si]
              const offset = Number(s.offset)
              if (!Number.isFinite(offset) || offset < 0 || offset > 1000 || Math.round(offset) !== offset) {
                showToast(kind + '时序情景的偏移要填 0~1000 的整数')
                return
              }
              if (si === 0 ? offset !== 0 : offset < 1) {
                showToast(kind + '时序情景第1根必须是锚点（偏移 0），后面的偏移至少为 1')
                return
              }
              if (!(s.conditions || []).some((c) => c && String(c.field || '').trim())) {
                showToast(kind + '时序情景的每一根都要至少有一条条件')
                return
              }
              if (offset === 0) anchor = true
            }
            if (!anchor) { showToast(kind + '时序情景缺第1根（锚点）'); return }
          }
        }
        if (!window.confirm('把当前规则写回策略卡「' + baseCard.name + '」？只影响以后新回测，历史记录的快照不变。')) return
        const entryGroups = edit.draft.entryGroups || []
        const exitGroups = edit.draft.exitGroups || []
        const nextCard = Object.assign({}, baseCard, {
          filters: edit.draft.filters || [],
          entryGroups,
          exitGroups,
          stopConditions: edit.draft.stopConditions || [],
          noOvernight: edit.draft.noOvernight === true,
          exitLogic: (exitGroups[0] && exitGroups[0].logic) || baseCard.exitLogic || 'and',
          conditions: (entryGroups[0] && entryGroups[0].conditions) || [],
          exitConditions: (exitGroups[0] && exitGroups[0].conditions) || []
        })
        setCardSaving(true)
        try {
          const res = await act('saveCard', { card: nextCard })
          if (!res || !res.ok) {
            showToast('写回失败：' + ((res && res.error) || '未知错误'))
            return
          }
          setHistRuleEdit(null)
          showToast('规则已写回策略卡「' + baseCard.name + '」；历史快照不变')
        } finally {
          setCardSaving(false)
        }
      }
      const rerunGroupRuns = async (members) => {
        if (!members || !members.length) return
        const first = members[0]
        const holds = Array.from(new Set(members.map((r) => Number(r.holdDays) || 0))).sort((a, b) => a - b)
        setBtBusy(true)
        let generated = 0
        try {
          const batchId = 'btg-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 8)
          const pair = Boolean(first.pairOpenCardId && first.pairCloseCardId)
          for (const hold of holds) {
            const res = await act('runBacktest', {
              cardId: first.cardId,
              datasetId: first.datasetId,
              stockField: first.stockField || '',
              stockValue: first.stockValue || '',
              rangeMode: first.rangeMode || 'all',
              dateFrom: first.dateFrom || '',
              dateTo: first.dateTo || '',
              rowStart: first.rowStart || 1,
              rowEnd: first.rowEnd || 1000000,
              priceField: first.priceField || '',
              direction: first.direction || 'sell',
              holdDays: hold,
              entryMode: first.entryMode === 'same' || first.entryMode === 'nextClose' ? first.entryMode : 'next',
              batchId,
              conditions: first.conditions || [],
              pairOpenCardId: pair ? first.pairOpenCardId : '',
              pairCloseCardId: pair ? first.pairCloseCardId : '',
              holdMax: pair ? (hold === 0 ? 0 : hold) : 0,
              ...feePayloadOfRun(first),
              slip: first.slip !== undefined && first.slip !== null && Number.isFinite(Number(first.slip))
                ? Number(first.slip) : Number(btSlip || 0)
            })
            if (!res || !res.ok) {
              showToast('重新测算失败：' + ((res && res.error) || '未知错误') + (generated ? '（已生成 ' + generated + ' 条）' : ''))
              return
            }
            generated += 1
            const runId = res.theory && res.theory.lastBacktest
            if (runId) setBtView(runId)
          }
          if (generated) showToast('已按整组参数重新测算 ' + generated + ' 条（新回测组）')
        } finally {
          setBtBusy(false)
        }
      }
      const applyGroupRun = (members) => {
        if (!members || !members.length) return
        const holds = Array.from(new Set(members.map((r) => Number(r.holdDays) || 0))).sort((a, b) => a - b)
        applyRunDraft(members[0], holds, '已套用整组参数，正在重新测算…')
        rerunGroupRuns(members)
      }
      // 取一笔回测附近的 K 线（点「看K线」）
      const loadTradeWin = async (run, index) => {        try {
          const res = await act('getTradeWindow', { runId: run.id, index, before: 20, after: 12 })
          const win = res && res.theory && res.theory.lastWindow
          if (win && win.bars && win.bars.length) setTradeWin(win)
          else showToast('没有取到这一段 K 线')
        } catch (err) {
          showToast('取 K 线失败：' + (err.message || err))
        }
      }
      const toggleTradeSort = (key) => setTradeSort((prev) => {
        if (!prev || prev.key !== key) return { key, dir: 'asc' }
        if (prev.dir === 'asc') return { key, dir: 'desc' }
        return null
      })
      // 历史回测详情：把明细导出成 CSV 表格（Excel 可直接打开）
      const exportRunCsv = async (run) => {
        try {
          const full = (runFull && runFull.id === run.id) ? runFull : run
          let trades = (Array.isArray(full.trades) && full.trades.length) ? full.trades : []
          let sample = Array.isArray(full.sample) ? full.sample : []
          if (!trades.length && !sample.length) {
            // 列表里不带逐笔，现取一次
            const res = await act('getBacktest', { id: run.id })
            const fetched = res && res.theory && res.theory.lastRunDetail
            if (fetched) {
              trades = Array.isArray(fetched.trades) ? fetched.trades : []
              sample = Array.isArray(fetched.sample) ? fetched.sample : []
            }
          }
          const esc = (v) => {
            const t = String(v === undefined || v === null ? '' : v)
            return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t
          }
          const reasonOf = (t) => t.reasonDetail || ({ stop: '兜底', exit: '出场条件', dayEnd: '当日清仓', maxHold: '到期' }[t.reason] || '')
          let header, rows, comboRows = []
          if (run.mode === 'pair') {
            const list = trades.length ? trades : sample
            if (list.some((r) => r && (r.entryGroup || r.entryDetail))) {
              const map = new Map()
              for (const r of list) {
                const ek = r.entryGroup ? '入场情景 ' + r.entryGroup : (r.entryDetail || '入场')
                let xk = '—'
                if (r.reason === 'exit') xk = r.exitGroup ? '出场情景 ' + r.exitGroup : '出场'
                else if (r.reason === 'stop') xk = '兜底'
                else if (r.reason === 'dayEnd') xk = '当日清仓'
                else if (r.reason === 'maxHold') xk = '到期'
                else xk = r.reason || '—'
                const key = ek + ' → ' + xk
                const cur = map.get(key) || { key, n: 0, wins: 0, sum: 0 }
                const ret = Number(r.ret) || 0
                cur.n += 1
                cur.sum += ret
                if (ret > 0) cur.wins += 1
                map.set(key, cur)
              }
              comboRows = Array.from(map.values()).sort((a, b) => b.n - a.n)
                .map((c) => [c.key, String(c.n), ((c.wins / c.n) * 100).toFixed(1) + '%', ((c.sum / c.n) * 100).toFixed(2) + '%'])
            }
            header = ['序号', '开仓时间', '开仓价', '平仓时间', '平仓价', '持有(根)', '入场情景', '收益%', '本笔最大回撤%', '毛收益%', '离场原因']
            rows = list.map((t, i) => [
              i + 1,
              fmtWhen(t.openAt || t.openDate),
              Number(t.openPrice).toFixed(3),
              fmtWhen(t.closeAt || t.closeDate),
              Number(t.closePrice).toFixed(3),
              t.bars,
              t.entryDetail || (t.entryGroup ? '入场情景 ' + t.entryGroup : ''),
              (Number(t.ret) * 100).toFixed(2),
              t.maxDrawdown === undefined || t.maxDrawdown === null ? '' : (Number(t.maxDrawdown) * 100).toFixed(2),
              t.grossRet === undefined ? '' : (Number(t.grossRet) * 100).toFixed(2),
              reasonOf(t)
            ])
          } else {
            header = ['序号', '时间', '信号价', 'N 根后', '收益%']
            rows = sample.map((t, i) => [i + 1, fmtWhen(t.at || t.date), Number(t.price).toFixed(3), Number(t.next).toFixed(3), (Number(t.ret) * 100).toFixed(2)])
          }
          if (!rows.length && !(run.summary && (run.summary.trades || run.summary.signals))) { showToast('这次没有可导出的内容'); return }
          const sum = run.summary || {}
          const pct = (v, d) => (v === undefined || v === null || !Number.isFinite(Number(v)) ? '—' : (Number(v) * 100).toFixed(d === undefined ? 2 : d) + '%')
          const numf = (v, d) => (v === undefined || v === null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d === undefined ? 2 : d))
          const expect = sum.expectancy !== undefined ? sum.expectancy : sum.avgReturn
          const summaryHeader = ['时间', '策略卡', '数据表', '股票', '样本', '胜率', '期望值', '累计净收益率', '盈利因子', '盈亏比', '最大回撤', '累计最大回撤', '最好', '最差', '行数', '单边手续费%', '单边滑点', '股票类型', '券商', '佣金%', '印花税(买)%', '印花税(卖)%', '过户费%', '其他费率%', '持有上限']
          const summaryRow = [
            fmtLocal(run.at), run.cardName || '', run.datasetName || '', run.stockValue || '全部',
            String(sum.trades || sum.signals || 0),
            pct(sum.winRate, 1), pct(expect), pct(sum.cumulativeReturn),
            sum.profitFactor == null ? (sum.profitFactor === null ? '∞' : '—') : numf(sum.profitFactor),
            numf(sum.payoff), pct(sum.maxDrawdown), pct(sum.equityMaxDrawdown),
            pct(sum.best), pct(sum.worst), sum.rows === undefined ? '' : String(sum.rows),
            run.feeSide === undefined ? '' : (Number(run.feeSide) * 100).toFixed(4),
            run.slip === undefined ? '' : String(run.slip),
            ...(run.feeModel ? [
              run.feeModel.stockType || '', run.feeModel.brokerName || '',
              String(run.feeModel.commissionPct === undefined ? '' : run.feeModel.commissionPct),
              String(run.feeModel.stampBuyPct === undefined ? '' : run.feeModel.stampBuyPct),
              String(run.feeModel.stampSellPct === undefined ? '' : run.feeModel.stampSellPct),
              String(run.feeModel.transferPct === undefined ? '' : run.feeModel.transferPct),
              String(run.feeModel.otherPct === undefined ? '' : run.feeModel.otherPct)
            ] : ['', '', '', '', '', '', '']),
            run.holdDays === 0 ? '至清仓' : (run.holdDays === undefined ? '' : String(run.holdDays))
          ]
          const csvLines = [['回测汇总'], summaryHeader, summaryRow, []]
          if (comboRows.length) {
            csvLines.push(['情景组合统计（入场情景 → 离场）'])
            csvLines.push(['入场情景 → 离场', '笔数（实际成交' + ((sum.trades) || 0) + '笔）', '胜率', '平均收益'])
            comboRows.forEach((r) => csvLines.push(r))
            csvLines.push([])
          }
          csvLines.push(header)
          rows.forEach((r) => csvLines.push(r))
          const csv = csvLines.map((r) => r.map(esc).join(',')).join('\r\n')
          const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = '回测明细_' + String(run.cardName || '回测').replace(/[\\/:*?"<>|]/g, '_') + '_' + today() + '.csv'
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)
          setTimeout(() => URL.revokeObjectURL(url), 1000)
          showToast(rows.length ? '已导出汇总 + ' + rows.length + ' 笔明细（CSV）' : '已导出回测汇总（CSV）')
        } catch (err) {
          showToast('导出失败：' + (err.message || err))
        }
      }
      const exportGroupCsv = async (members, groupLabel) => {
        try {
          if (!members || !members.length) { showToast('这个回测组没有可导出的内容'); return }
          const esc = (v) => {
            const t = String(v === undefined || v === null ? '' : v)
            return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t
          }
          const reasonOf = (t) => t.reasonDetail || ({ stop: '兜底', exit: '出场条件', dayEnd: '当日清仓', maxHold: '到期' }[t.reason] || '')
          const pct = (v, d) => (v === undefined || v === null || !Number.isFinite(Number(v)) ? '—' : (Number(v) * 100).toFixed(d === undefined ? 2 : d) + '%')
          const numf = (v, d) => (v === undefined || v === null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d === undefined ? 2 : d))
          const holdText = (run) => (Number(run.holdDays) === 0 ? '至清仓' : (run.holdDays === undefined ? '' : String(run.holdDays)))
          const fullOf = async (run) => {
            const cached = runFull && runFull.id === run.id ? runFull : null
            if (cached && ((cached.trades && cached.trades.length) || (cached.sample && cached.sample.length))) return cached
            const res = await act('getBacktest', { id: run.id })
            const full = res && res.theory && res.theory.lastRunDetail
            return full || cached || run
          }
          const summaryHeader = ['持有根数', '回测时间', '股票', '数据表', '样本', '胜率', '期望值', '累计净收益率', '盈利因子', '盈亏比', '最大回撤', '累计最大回撤', '入场信号', '实际成交']
          const summaryRows = members.map((run) => {
            const sum = run.summary || {}
            const expect = sum.expectancy !== undefined ? sum.expectancy : sum.avgReturn
            const entrySignals = run.mode === 'pair'
              ? (sum.entrySignals != null ? Number(sum.entrySignals) : null)
              : (sum.signals != null ? Number(sum.signals) : null)
            const actual = run.mode === 'pair' && sum.trades != null ? Number(sum.trades) : null
            return [
              holdText(run), fmtLocal(run.at), run.stockValue || '全部', run.datasetName || '',
              String(sum.trades || sum.signals || 0), pct(sum.winRate, 1), pct(expect), pct(sum.cumulativeReturn),
              sum.profitFactor == null ? (sum.profitFactor === null ? '∞' : '—') : numf(sum.profitFactor),
              numf(sum.payoff), pct(sum.maxDrawdown), pct(sum.equityMaxDrawdown),
              entrySignals == null ? '—' : String(entrySignals),
              actual == null ? '—' : String(actual)
            ]
          })
          const pairRows = []
          const signalRows = []
          for (const run of members) {
            const full = await fullOf(run)
            const trades = Array.isArray(full.trades) ? full.trades : []
            const sample = Array.isArray(full.sample) ? full.sample : []
            if (run.mode === 'pair') {
              const list = trades.length ? trades : sample
              list.forEach((t, i) => pairRows.push([
                holdText(run), i + 1, fmtWhen(t.openAt || t.openDate), Number(t.openPrice).toFixed(3),
                fmtWhen(t.closeAt || t.closeDate), Number(t.closePrice).toFixed(3), t.bars,
                t.entryDetail || (t.entryGroup ? '入场情景 ' + t.entryGroup : ''),
                (Number(t.ret) * 100).toFixed(2),
                t.maxDrawdown === undefined || t.maxDrawdown === null ? '' : (Number(t.maxDrawdown) * 100).toFixed(2),
                t.grossRet === undefined ? '' : (Number(t.grossRet) * 100).toFixed(2),
                reasonOf(t)
              ]))
            } else {
              sample.forEach((t, i) => signalRows.push([
                holdText(run), i + 1, fmtWhen(t.at || t.date), Number(t.price).toFixed(3),
                Number(t.next).toFixed(3), (Number(t.ret) * 100).toFixed(2)
              ]))
            }
          }
          const csvLines = [['回测组导出'], summaryHeader].concat(summaryRows, [[]])
          if (pairRows.length) {
            csvLines.push(['交易明细（配对模式）'])
            csvLines.push(['持有根数', '序号', '开仓时间', '开仓价', '平仓时间', '平仓价', '持有(根)', '入场情景', '收益%', '本笔最大回撤%', '毛收益%', '离场原因'])
            pairRows.forEach((r) => csvLines.push(r))
            csvLines.push([])
          }
          if (signalRows.length) {
            csvLines.push(['信号样本'])
            csvLines.push(['持有根数', '序号', '时间', '信号价', 'N 根后', '收益%'])
            signalRows.forEach((r) => csvLines.push(r))
          }
          if (!pairRows.length && !signalRows.length) {
            const hasSummary = members.some((r) => Number((r.summary && (r.summary.trades || r.summary.signals)) || 0) > 0)
            if (!hasSummary) { showToast('这个回测组没有可导出的明细'); return }
          }
          const csv = csvLines.map((r) => r.map(esc).join(',')).join('\r\n')
          const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          const first = members[0] || {}
          const cardName = String(first.cardName || '回测').replace(/[\\/:*?"<>|]/g, '_')
          const safeGroup = String(groupLabel || fmtBatchTime(first.at)).replace(/[\\/:*?"<>|]/g, '_')
          a.download = '回测组_' + cardName + '_' + safeGroup + '.csv'
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)
          setTimeout(() => URL.revokeObjectURL(url), 1000)
          showToast('已导出整组 ' + members.length + ' 条回测（一个 CSV 文件）')
        } catch (err) {
          showToast('导出失败：' + (err.message || err))
        }
      }
      const btCondRow = (c, ci) => h('div', { key: ci, style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
        h('select', {
          className: 'pos-select', value: c.field,
          onChange: (e) => setBtConds(btConds.map((x, i) => (i === ci ? Object.assign({}, x, { field: e.target.value }) : x)))
        },
        h('option', { value: '' }, '选列'),
        c.field && !(btDsDef ? btDsDef.fields : []).some((f) => f.key === c.field)
          ? h('option', { value: c.field }, c.field + '（表里没有）')
          : null,
        (btDsDef ? btDsDef.fields : []).map((f) => h('option', { key: f.key, value: f.key }, f.label))),
        h('select', {
          className: 'pos-select', style: { width: 70 }, value: c.op,
          onChange: (e) => setBtConds(btConds.map((x, i) => (i === ci ? Object.assign({}, x, { op: e.target.value }) : x)))
        },
        ['>', '<', '>=', '<=', '==', '!='].map((op) => h('option', { key: op, value: op }, op))),
        h('input', {
          className: 'pos-input', style: { width: 100 }, placeholder: '比较值',
          value: c.value,
          onChange: (e) => setBtConds(btConds.map((x, i) => (i === ci ? Object.assign({}, x, { value: e.target.value }) : x)))
        }),
        h('select', {
          className: 'pos-select', style: { width: 130 }, value: c.refField || '',
          onChange: (e) => setBtConds(btConds.map((x, i) => (i === ci ? Object.assign({}, x, { refField: e.target.value }) : x)))
        },
        h('option', { value: '' }, '比较列（可选）'),
        c.refField && !(btDsDef ? btDsDef.fields : []).some((f) => f.key === c.refField)
          ? h('option', { value: c.refField }, c.refField + '（表里没有）')
          : null,
        (btDsDef ? btDsDef.fields : []).map((f) => h('option', { key: f.key, value: f.key }, f.label))),
        h('input', {
          className: 'pos-input', style: { width: 64 }, placeholder: '×倍数',
          value: c.refFactor === undefined ? '' : c.refFactor,
          onChange: (e) => setBtConds(btConds.map((x, i) => (i === ci ? Object.assign({}, x, { refFactor: e.target.value }) : x)))
        }),
        btConds.length > 1
          ? h('button', { className: 'pos-link danger', onClick: () => setBtConds(btConds.filter((_, i) => i !== ci)) }, '删')
          : null)

      const btLatest = btRuns.find((r) => r.id === btView) || btRuns.find((r) => r.cardId === btCard) || btRuns[0]
      const btMatrix = (() => {
        const map = new Map()
        for (const run of btRuns) {
          const stock = run.stockValue || '全部'
          const key = (run.cardName || '—') + '||' + stock
          const acc = map.get(key) || { cardName: run.cardName || '—', stock, runs: 0, signals: 0, wins: 0 }
          acc.runs++
          const sum = run.summary || {}
          acc.signals += Number(sum.signals) || 0
          acc.wins += Number(sum.wins) || 0
          map.set(key, acc)
        }
        return Array.from(map.values()).map((x) => Object.assign({}, x, { winRate: x.signals ? x.wins / x.signals : null }))
      })()
      const btMapValue = (key) => btMap[key] || (btDsDef && btDsDef.inputMap ? btDsDef.inputMap[key] : '') || ''

      const dbQuery = dbFilter.trim().toLowerCase()
      const dbRows = dbDraft
        ? dbDraft.rows.map((r, i) => ({ r, i })).filter(({ r }) => {
            if (!dbQuery) return true
            if (r.tags.join(' ').toLowerCase().includes(dbQuery)) return true
            return Object.keys(r.values).some((k) => String(r.values[k]).toLowerCase().includes(dbQuery))
          })
        : []
      const dbVisible = dbRows.slice(0, dbLimit)
      const scannedDir = (data && data.lastScan && data.lastScan.dir) || ''
      const scannedFiles = (data && data.lastScan && data.lastScan.files) || []
      const knownPaths = new Set(dedupeDatasets(datasets).filter((d) => d.fileSource).map((d) => d.fileSource.path))
      const pendingFiles = scannedFiles.filter((f) => !knownPaths.has(scannedDir + (scannedDir.endsWith('\\') ? '' : '\\') + f.name))
      const shownCards = cards
        .filter((c) => !cardDraft || c.id !== cardDraft.id)
        .filter((c) => !cardFilter || cardTypeKey(c) === cardFilter)
      const actionCounts = CARD_TYPE_FILTERS.reduce((acc, a) => {
        acc[a.key] = cards.filter((c) => cardTypeKey(c) === a.key).length
        return acc
      }, {})

      const tab = (key, label) => h('button', {
        className: 'pos-mini pos-theory-tab' + (view === key ? ' on' : ''),
        onClick: () => setView(key)
      }, label)

      const tagChip = (tag) => {
        const meta = INBOX_TAGS.find((t) => t.key === tag) || INBOX_TAGS[0]
        return h('span', {
          className: 'pos-chip',
          style: { height: 20, fontSize: 11, background: meta.bg, borderColor: meta.border, color: meta.fg }
        }, meta.label)
      }

      const actionBadge = (key) => {
        const meta = actionOf(key)
        return h('span', { className: 'pos-state', style: { color: meta.color } },
          h('span', { className: 'dot', style: { background: meta.color } }), meta.label)
      }

      const stdLabeled = (title, node) => h('label', { className: 'pos-fee-field' },
        h('span', { style: { fontSize: 11, color: '#667085' } }, title), node)

      const stdKindLabel = (kind) => {
        if (kind === 'combo') return '组合标准（可执行）'
        if (kind === 'band') return '分档标准（可执行）'
        return '文档标准'
      }

      const stdTypeName = (type) => ({ number: '数值', text: '文本', enum: '单选', standard: '引用字段' }[type] || type)

      const stdDetailRow = (title, value) => h('div', {
        style: { display: 'flex', gap: 10, padding: '7px 0', borderBottom: '1px dashed #eef1f6', alignItems: 'flex-start' }
      },
      h('span', { className: 'pos-muted', style: { width: 96, flex: 'none', fontSize: 12 } }, title),
      h('div', { style: { flex: 1, fontSize: 12, color: '#344054', lineHeight: 1.7 } },
        value === '' || value === undefined || value === null || (Array.isArray(value) && value.length === 0) ? '—' : value))

      const stdRuleText = (std) => {
        const engine = std.engine || {}
        if (std.kind === 'band') {
          if (engine.mode === 'industry') return '按行业阈值分档（共 ' + ((engine.industries || []).length) + ' 个行业，含「默认」兜底）'
          return '统一阈值：低 ≤ ' + (engine.thresholds ? engine.thresholds.low : '—') +
            '；中 ≤ ' + (engine.thresholds ? engine.thresholds.mid : '—') + '；其余为高'
        }
        if (std.kind === 'combo') return ((engine.combos || []).length) + ' 条组合映射（量比档 × 换手档 × 振幅档）'
        return ''
      }

      const stdRuleReadonly = (std) => {
        const engine = std.engine || {}
        if (std.kind === 'band') {
          if (engine.mode === 'industry') {
            return h('div', { className: 'pos-table-wrap', style: { maxHeight: 220 } },
              h('table', { className: 'pos-table' },
                h('thead', null, h('tr', null, ['行业', '低', '中', '高（只读）'].map((t, k) => h('th', { key: k }, t)))),
                h('tbody', null, (engine.industries || []).map((ind, i) => h('tr', { key: i },
                  h('td', null, ind.name),
                  h('td', null, String(ind.low)),
                  h('td', null, String(ind.mid)),
                  h('td', { className: 'pos-muted' }, '>' + ind.mid))))))
          }
          return h('div', { style: { fontSize: 12 } },
            '低 ≤ ' + ((engine.thresholds || {}).low ?? '—') +
            '；中 ≤ ' + ((engine.thresholds || {}).mid ?? '—') + '；其余为高（全行业通用）')
        }
        if (std.kind === 'combo') {
          return h('div', null,
            ruleMatrix(engine.combos || []),
            h('div', { className: 'pos-table-wrap', style: { maxHeight: 260, marginTop: 8 } },
              h('table', { className: 'pos-table' },
                h('thead', null, h('tr', null, ['#', '量比', '换手', '振幅', '市场含义', '实战价值', '评分'].map((t, k) => h('th', { key: k }, t)))),
                h('tbody', null, (engine.combos || []).map((c) => h('tr', { key: c.id },
                  h('td', null, String(c.id)), h('td', null, c.vol), h('td', null, c.turn), h('td', null, c.amp),
                  h('td', { style: { textAlign: 'left' } }, c.meaning), h('td', null, c.value), h('td', null, String(c.score))))))))
        }
        return null
      }

      const stdRefs = (std) => {
        const out = []
        ;(datasets || []).forEach((d) => {
          if (d.standardId === std.id) out.push('数据集「' + d.name + '」' + ((d.rows || []).length) + ' 行')
        })
        ;(standards || []).forEach((s) => {
          if (s.kind === 'combo' && (s.inputs || []).some((i) => i.type === 'standard' && i.ref === std.id)) {
            out.push('字段「' + s.name + '」引用')
          }
        })
        return out
      }

      // 数据库里的「字段字典」自动表（虚拟表，不落库、只读）：
      // 汇总 同花顺原字段 / 快速补列 / 持仓计算类 / 本地字段（本机模板 / 字段标准 / 自定义规则）
      const FIELD_DICT_ID = 'ds-field-dict'
      const fieldDictDataset = (() => {
        const realList = dedupeDatasets(datasets).filter((d) => d.id !== 'ds-positions' && d.id !== FIELD_DICT_ID)
        const fieldByLabel = new Map()
        const tablesByLabel = new Map()
        for (const ds of realList) {
          for (const f of ds.fields || []) {
            if (!f || !f.label) continue
            if (!fieldByLabel.has(f.label)) fieldByLabel.set(f.label, f)
            const list = tablesByLabel.get(f.label) || []
            if (!list.includes(ds.name)) list.push(ds.name)
            tablesByLabel.set(f.label, list)
          }
        }
        const typeName = (t) => (t === 'number' ? '数值' : (t === 'enum' ? '枚举' : (t === 'text' ? '文本' : (t || '—'))))
        const typeOfLabel = (label, fallback) => {
          const f = fieldByLabel.get(label)
          return typeName((f && f.type) || fallback || 'text')
        }
        const unitOfLabel = (label, fallback) => {
          const f = fieldByLabel.get(label)
          return (f && f.unit) || fallback || ''
        }
        const metaOfLabel = (label) => {
          const f = fieldByLabel.get(label)
          return (f && f.meta) || {}
        }
        const tablesOfLabel = (label) => {
          const list = tablesByLabel.get(label) || []
          return list.length ? list.join('、') : '—'
        }
        const rows = []
        const seen = new Set()
        const add = (label, source, patch) => {
          if (!label || seen.has(label)) return
          seen.add(label)
          const p = patch || {}
          const values = {
            fd_source: source,
            fd_name: label,
            fd_type: p.type ? (typeof p.type === 'string' && ['number', 'text', 'enum'].includes(p.type) ? typeName(p.type) : p.type) : typeOfLabel(label, p.fallbackType),
            fd_kind: p.kind || '',
            fd_tag: p.tag || '—',
            fd_unit: p.unit !== undefined ? (p.unit || '—') : (unitOfLabel(label) || '—'),
            fd_version: p.version || '—',
            fd_rule_source: p.ruleSource || '—',
            fd_desc: p.desc || '—',
            fd_formula: p.formula || '—',
            fd_inputs: p.inputs || '—',
            fd_summary: p.summary || '—',
            fd_detail: p.detail || '—',
            fd_updated: p.updated || '—',
            fd_tables: p.tables !== undefined ? p.tables : tablesOfLabel(label)
          }
          rows.push({ id: 'fd-' + rows.length, date: '', values, tags: [] })
        }
        const REF_KEYS = ['source', 'amount', 'volume', 'vwap', 'low', 'open', 'target', 'rsi', 'trend']
        const refsOf = (params) => REF_KEYS.map((k) => params && params[k]).filter(Boolean)

        // 1) 同花顺原字段
        const THS_DESC = {
          时间: 'K 线时间（分时常见 YYYY-MM-DD HH:MM；同花顺导出也可能是日期+星期）',
          开盘: '该周期开盘价', 最高: '该周期最高价', 最低: '该周期最低价', 收盘: '该周期收盘价',
          涨幅: '该周期涨跌幅（%）', 振幅: '该周期振幅（%）',
          总手: '该周期成交量（手）', 金额: '该周期成交额（同花顺常为万元，程序会按收盘价校准）',
          '换手%': '该周期换手率（%）', 成交次数: '该周期成交笔数'
        }
        for (const label of THS_FIELDS) {
          const meta = metaOfLabel(label)
          add(label, '同花顺原字段', {
            kind: '数据列',
            fallbackType: label === '时间' ? 'text' : 'number',
            ruleSource: '同花顺导出',
            desc: meta.desc || THS_DESC[label] || '',
            formula: meta.formula || '同花顺原始导出字段，不做加工',
            summary: '同花顺原始导出字段',
            updated: (meta.history && meta.history.length) ? fmtLocal(meta.history[meta.history.length - 1].at) : '—'
          })
        }

        // 2) 快速补列（内置加工字段）
        const quickList = CALC_COLS.map((c) => ({
          label: c.label, params: c.params,
          desc: (CALC_META[c.label] || {}).desc || c.hint || '',
          formula: (CALC_META[c.label] || {}).formula || ''
        })).concat([{
          label: '分钟号', params: { op: 'minuteindex', out: '分钟号' },
          desc: (CALC_META['分钟号'] || {}).desc || '', formula: (CALC_META['分钟号'] || {}).formula || ''
        }])
        for (const c of quickList) {
          const meta = metaOfLabel(c.label)
          const refs = refsOf(c.params)
          add(c.label, '快速补列', {
            kind: '加工列', fallbackType: 'number',
            ruleSource: '内置快速补列',
            desc: meta.desc || c.desc,
            formula: meta.formula || c.formula,
            inputs: refs.length ? refs.join('、') : '—',
            summary: c.desc,
            detail: c.params ? JSON.stringify(c.params) : '—',
            updated: (meta.history && meta.history.length) ? fmtLocal(meta.history[meta.history.length - 1].at) : '—'
          })
        }

        // 3) 持仓计算类（策略卡里的动态字段）
        for (const f of HOLDING_CALC_FIELDS) {
          add(f.label, '持仓计算类', {
            kind: '动态字段', type: f.type, unit: f.unit,
            ruleSource: '回测引擎按每笔持仓临时计算',
            desc: f.desc, formula: f.formula,
            summary: f.desc, detail: '不写入任何数据表，回测时按每笔持仓临时计算',
            tables: '—'
          })
        }

        // 4) 本地字段：本机模板
        for (const t of ((data && data.localTemplates) || [])) {
          const label = t && t.name
          if (!label) continue
          const meta = metaOfLabel(label)
          const refs = []
          for (const st of (Array.isArray(t.steps) ? t.steps : [])) {
            for (const r of refsOf(st)) if (!refs.includes(r)) refs.push(r)
          }
          const src = t.source || {}
          add(label, '本地字段·本机模板', {
            kind: '本机模板', fallbackType: 'number', tag: t.tag || '—',
            version: 'v' + (t.version || 1) + (t.effectiveFrom ? ' · 生效 ' + t.effectiveFrom : ''),
            ruleSource: src.mode ? (sourceLabel(src.mode) + (src.note ? '（' + src.note + '）' : '')) : '本机模板（local-templates.json）',
            desc: meta.desc || t.desc || t.description || t.content || '',
            formula: meta.formula || t.formula || '',
            inputs: refs.length ? refs.join('、') : '—',
            summary: t.description || t.content || '—',
            detail: Array.isArray(t.steps) ? JSON.stringify(t.steps, null, 2) : '—',
            updated: src.updatedAt ? fmtLocal(src.updatedAt) : ((meta.history && meta.history.length) ? fmtLocal(meta.history[meta.history.length - 1].at) : '—')
          })
        }

        // 4) 本地字段：字段标准（按输出字段拆行）
        for (const std of (standards || [])) {
          const outputs = Array.isArray(std.outputs) ? std.outputs.filter((o) => o && o.key) : []
          const src = std.source || {}
          const inputs = (std.inputs || []).map((i) => i.label || i.key).filter(Boolean).join('、') || '—'
          const version = 'v' + (std.version || 1) + (std.effectiveFrom ? ' · 生效 ' + std.effectiveFrom : '')
          const ruleSource = sourceLabel(src.mode) + (src.note ? '（' + src.note + '）' : '')
          const kindText = stdKindLabel(std.kind)
          const desc = std.content || std.note || std.logic || ''
          const formula = std.kind === 'text' ? (std.logic || '') : stdRuleText(std)
          const summary = std.kind === 'text' ? (std.logic || std.content || '—') : stdRuleText(std)
          const detail = std.kind === 'text' ? (std.logic || '—') : JSON.stringify(std.engine || {}, null, 2)
          const emit = (label, out) => add(label, '本地字段·字段标准（' + kindText + '）', {
            kind: '字段标准', type: (out && out.type) || (std.kind === 'text' ? 'text' : ''),
            fallbackType: (out && out.type) || (std.kind === 'text' ? 'text' : 'text'),
            tag: std.tag || '—', version, ruleSource, desc, formula, inputs, summary, detail,
            updated: src.updatedAt ? fmtLocal(src.updatedAt) : '—'
          })
          if (!outputs.length) emit(std.name, null)
          else if (outputs.length === 1) emit(std.name, outputs[0])
          else outputs.forEach((o) => emit(std.name + '·' + (o.label || o.key), o))
        }

        // 4) 本地字段：自定义规则生成的列
        for (const ds of realList) {
          for (const st of (ds.appliedColumns || [])) {
            const label = st && String(st.out || '').trim()
            if (!label) continue
            const meta = metaOfLabel(label)
            const refs = refsOf(st)
            add(label, '本地字段·自定义规则', {
              kind: '自定义规则', fallbackType: 'number',
              ruleSource: '自定义规则',
              desc: meta.desc || '',
              formula: meta.formula || '',
              inputs: refs.length ? refs.join('、') : '—',
              summary: st.op || '—',
              detail: JSON.stringify(st, null, 2),
              updated: (meta.history && meta.history.length) ? fmtLocal(meta.history[meta.history.length - 1].at) : '—'
            })
          }
        }

        const fields = [
          { key: 'fd_source', label: '来源', type: 'text', unit: '', options: [] },
          { key: 'fd_name', label: '字段名', type: 'text', unit: '', options: [] },
          { key: 'fd_type', label: '类型', type: 'text', unit: '', options: [] },
          { key: 'fd_kind', label: '种类', type: 'text', unit: '', options: [] },
          { key: 'fd_tag', label: '标签', type: 'text', unit: '', options: [] },
          { key: 'fd_unit', label: '单位', type: 'text', unit: '', options: [] },
          { key: 'fd_version', label: '版本', type: 'text', unit: '', options: [] },
          { key: 'fd_rule_source', label: '规则来源', type: 'text', unit: '', options: [] },
          { key: 'fd_desc', label: '释义', type: 'text', unit: '', options: [] },
          { key: 'fd_formula', label: '公式 / 口径', type: 'text', unit: '', options: [] },
          { key: 'fd_inputs', label: '输入字段', type: 'text', unit: '', options: [] },
          { key: 'fd_summary', label: '规则摘要', type: 'text', unit: '', options: [] },
          { key: 'fd_detail', label: '规则明细', type: 'text', unit: '', options: [] },
          { key: 'fd_updated', label: '最近更新', type: 'text', unit: '', options: [] },
          { key: 'fd_tables', label: '出现表', type: 'text', unit: '', options: [] }
        ]
        return {
          id: FIELD_DICT_ID, kind: 'table', name: '字段字典',
          note: '由系统自动汇总：同花顺原字段 / 快速补列 / 持仓计算类 / 本地字段（本机模板 / 字段标准 / 自定义规则）；只读，重新点开即可刷新',
          fields, derived: [], rows, rowCount: rows.length
        }
      })()
      // 数据库页的置顶顺序：持仓第一、字段字典第二，其余按原顺序
      const dbTableList = (() => {
        const list = dedupeDatasets(datasets).filter((d) => d.id !== FIELD_DICT_ID)
        const pos = list.find((d) => d.id === 'ds-positions')
        const rest = list.filter((d) => d.id !== 'ds-positions')
        return (pos ? [pos] : []).concat([fieldDictDataset], rest)
      })()

      const stdDetail = (std, opts) => {
        const hideContent = Boolean(opts && opts.hideContent)
        const hideTextLogic = Boolean(opts && opts.hideTextLogic)
        const editing = stdEdit && stdEdit.id === std.id
        const draft = editing ? stdEdit.draft : std
        const patchDraft = (patch) => {
          if (!editing) return
          setStdEdit({ id: std.id, draft: Object.assign({}, stdEdit.draft, patch) })
        }
        const patchSource = (patch) => patchDraft({ source: Object.assign({}, draft.source, patch) })

        if (!editing) {
          return h('div', { style: { marginTop: 10, borderTop: '1px solid #eef1f6', paddingTop: 6 } },
            stdDetailRow('类型', stdKindLabel(std.kind)),
            stdDetailRow('标签', std.tag),
            stdDetailRow('版本', 'v' + (std.version || 1) + (std.effectiveFrom ? ' · 生效 ' + std.effectiveFrom : '')),
            stdDetailRow('被引用', stdRefs(std)),
            stdDetailRow('规则来源', sourceLabel((std.source || {}).mode) + ((std.source && std.source.note) ? '（' + std.source.note + '）' : '')),
            stdDetailRow('最近更新', (std.source && std.source.updatedAt) ? fmtLocal(std.source.updatedAt) : (std.updatedAt ? fmtLocal(std.updatedAt) : '—')),
            stdDetailRow('输入字段', (std.inputs || []).map((i) => h('span', { key: i.key, className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4 } }, i.label + ' · ' + stdTypeName(i.type)))),
            stdDetailRow('输出字段', (std.outputs || []).map((o) => h('span', { key: o.key, className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4 } }, o.label))),
            std.kind === 'text'
              ? (hideTextLogic ? null : stdDetailRow('逻辑条件', std.logic))
              : stdDetailRow('规则摘要', stdRuleText(std)),
            std.kind === 'text'
              ? null
              : h('div', { style: { padding: '8px 0 0' } },
                  h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 6 } }, '规则明细（只读，点右侧「编辑」才能改）'),
                  stdRuleReadonly(std)),
            hideContent ? null : stdDetailRow('内容说明', std.content),
            stdDetailRow('备注', std.note),
            std.kind === 'text'
              ? h('div', { style: { display: 'flex', gap: 10, marginTop: 8 } },
                  h('button', { className: 'pos-link danger', onClick: () => act('deleteStandard', { id: std.id }) }, '删除'))
              : null
          )
        }

        return h('div', { style: { marginTop: 10, borderTop: '1px solid #eef1f6', paddingTop: 6 } },
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12, padding: '6px 0', borderBottom: '1px dashed #eef1f6' } },
            h('div', null,
              h('div', { className: 'pos-muted', style: { fontSize: 11 } }, '类型（只读）'),
              h('div', { style: { fontSize: 12 } }, stdKindLabel(std.kind))),
            h('div', null,
              h('div', { className: 'pos-muted', style: { fontSize: 11 } }, '版本（只读）'),
              h('div', { style: { fontSize: 12 } }, 'v' + (std.version || 1) + (std.effectiveFrom ? ' · 生效 ' + std.effectiveFrom : ''))),
            h('div', null,
              h('div', { className: 'pos-muted', style: { fontSize: 11 } }, '被引用（只读）'),
              h('div', { style: { fontSize: 12 } }, stdRefs(std).length ? stdRefs(std).join('；') : '—'))),
          draft.kind === 'text' ? h('div', null,
            stdDetailRow('名称', h('input', { className: 'pos-input', style: { width: 260 }, value: draft.name || '', onChange: (e) => patchDraft({ name: e.target.value }) })),
            hideTextLogic ? null : stdDetailRow('逻辑条件（给人看）', h('textarea', { className: 'pos-input', style: { width: '100%', height: 56, padding: 6 }, value: draft.logic || '', onChange: (e) => patchDraft({ logic: e.target.value }) })),
            stdDetailRow('输出（文字描述）', h('input', { className: 'pos-input', style: { width: 260 }, value: draft.output || '', onChange: (e) => patchDraft({ output: e.target.value }) }))) : null,
          stdDetailRow('标签', h('input', {
            className: 'pos-input', style: { width: 200 }, placeholder: '如：游资 / 机构 / 27组合',
            value: draft.tag || '', onChange: (e) => patchDraft({ tag: e.target.value })
          })),
          stdDetailRow('规则来源', h('div', { className: 'pos-row-inline', style: { marginBottom: 0 } },
            h('select', {
              className: 'pos-select', value: (draft.source || {}).mode || 'manual',
              onChange: (e) => patchSource({ mode: e.target.value })
            }, STD_SOURCES.map((t) => h('option', { key: t.key, value: t.key }, t.label))),
            h('input', {
              className: 'pos-input', style: { width: 220 }, placeholder: '来源备注（网址/文件/谁给的）',
              value: (draft.source || {}).note || '', onChange: (e) => patchSource({ note: e.target.value })
            }),
            h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '生效'),
            h('input', {
              type: 'date', className: 'pos-input', value: draft.effectiveFrom || '',
              onChange: (e) => patchDraft({ effectiveFrom: e.target.value })
            })
          )),
          stdDetailRow('最近更新（只读）', (std.source && std.source.updatedAt) ? fmtLocal(std.source.updatedAt) : (std.updatedAt ? fmtLocal(std.updatedAt) : '—')),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, padding: '7px 0', borderBottom: '1px dashed #eef1f6' } },
            h('div', null,
              h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 4 } }, '输入字段（可改显示名/类型，引擎依赖的不能删）'),
              (draft.inputs || []).map((inp, ii) => h('div', { key: inp.key, style: { display: 'flex', gap: 4, alignItems: 'center', marginBottom: 4 } },
                inp.type === 'standard'
                  ? h('span', { style: { flex: 1, fontSize: 12 } }, inp.label + '（引用字段）')
                  : h('input', {
                      className: 'pos-input', style: { width: 96, flex: 1 }, value: inp.label,
                      onChange: (e) => patchInput(ii, { label: e.target.value })
                    }),
                inp.type === 'standard'
                  ? h('span', { className: 'pos-muted', style: { fontSize: 10 } }, '必用')
                  : h('select', {
                      className: 'pos-select', style: { width: 78 }, value: inp.type,
                      onChange: (e) => patchInput(ii, { type: e.target.value })
                    }, ['number', 'text', 'enum'].map((t) => h('option', { key: t, value: t }, stdTypeName(t)))),
                inp.type === 'standard'
                  ? null
                  : (inputLocked(std, inp)
                    ? h('span', { className: 'pos-muted', style: { fontSize: 10 } }, '必用')
                    : h('button', { className: 'pos-link danger', onClick: () => removeInput(ii) }, '删')))),
              h('button', { className: 'pos-mini', onClick: addInput }, '+ 输入')),
            h('div', null,
              h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 4 } }, '输出字段（可改显示名/类型，引擎依赖的不能删）'),
              (draft.outputs || []).map((out, oi) => h('div', { key: out.key, style: { display: 'flex', gap: 4, alignItems: 'center', marginBottom: 4 } },
                h('input', {
                  className: 'pos-input', style: { width: 96, flex: 1 }, value: out.label,
                  onChange: (e) => patchOutput(oi, { label: e.target.value })
                }),
                h('select', {
                  className: 'pos-select', style: { width: 78 }, value: out.type,
                  onChange: (e) => patchOutput(oi, { type: e.target.value })
                }, ['text', 'number', 'enum'].map((t) => h('option', { key: t, value: t }, stdTypeName(t)))),
                outputLocked(std, out)
                  ? h('span', { className: 'pos-muted', style: { fontSize: 10 } }, '必用')
                  : h('button', { className: 'pos-link danger', onClick: () => removeOutput(oi) }, '删'))),
              h('button', { className: 'pos-mini', onClick: addOutput }, '+ 输出'))),
          hideContent ? null : stdDetailRow('内容说明', h('textarea', {
            className: 'pos-input', style: { width: '100%', height: 56, padding: 6 },
            value: draft.content || '', onChange: (e) => patchDraft({ content: e.target.value })
          })),
          stdDetailRow('备注', h('input', {
            className: 'pos-input', style: { width: '100%' },
            value: draft.note || '', onChange: (e) => patchDraft({ note: e.target.value })
          })),
          std.kind === 'text'
            ? null
            : h('div', { style: { padding: '8px 0 0' } },
                h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 6 } }, '规则（直接改）'),
                h('div', { className: 'pos-row-inline' },
                  h('button', { className: 'pos-mini', onClick: () => setRuleImportOpen(!ruleImportOpen) }, ruleImportOpen ? '收起导入' : '导入规则'),
                  net.theory ? h('button', {
                    className: 'pos-mini',
                    disabled: aiBusy,
                    onClick: async () => {
                      if (aiBusy) return
                      setAiBusy(true)
                      try {
                        const res = await act('aiRules', { id: std.id, useWeb: true })
                        const cand = res && res.theory ? res.theory.aiDraft : null
                        if (!cand || cand.id !== std.id) { setNote('AI 没有返回可用规则（看上面的错误提示）'); return }
                        const next = JSON.parse(JSON.stringify(cand.standard))
                        next.source = Object.assign({}, next.source, { updatedAt: new Date().toISOString() })
                        setStdEdit({ id: std.id, draft: next })
                        setNote(cand.webUsed
                          ? '已抓东方财富板块数据 + AI 生成（更新 ' + cand.updated + '，新增 ' + (cand.added || 0) + ' 个行业），核对后点保存'
                          : 'AI 已生成候选（更新 ' + cand.updated + '，新增 ' + (cand.added || 0) + '，未取到网页数据），核对后点保存')
                      } finally {
                        setAiBusy(false)
                      }
                    }
                  }, aiBusy ? 'AI 生成中…' : 'AI 生成') : null,
                  net.theory ? h('button', {
                    className: 'pos-mini',
                    onClick: () => {
                      setPromptText(buildSearchPrompt(draft))
                      setPromptOpen(!promptOpen)
                    }
                  }, promptOpen ? '收起提示词' : '检索提示词') : null,
                  net.theory
                    ? h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '手动改表格 · 导入 JSON · AI 生成需核对')
                    : h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '理论页联网已关闭（右上角「联网设置」）· 可手动改或导入')),
                promptOpen
                  ? h('div', { style: { marginBottom: 8 } },
                      h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 4 } },
                        '插件不联网：把这段提示词复制到有联网的 AI（DeepSeek 网页版等）跑，再把返回的 JSON 贴到「导入规则」'),
                      h('textarea', {
                        className: 'pos-input', style: { width: '100%', height: 90, padding: 8, marginBottom: 6 },
                        value: promptText, onChange: (e) => setPromptText(e.target.value)
                      }),
                      h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
                        h('button', { className: 'pos-mini', onClick: () => setPromptOpen(false) }, '关闭'),
                        h('button', { className: 'pos-mini', onClick: copyPrompt }, '复制提示词')))
                  : null,
                ruleImportOpen
                  ? h('div', { style: { marginBottom: 8 } },
                      h('textarea', {
                        className: 'pos-input',
                        style: { width: '100%', height: 100, padding: 8, marginBottom: 6 },
                        placeholder: '粘贴规则 JSON（组合：{"combos":[...]}；分档：{"thresholds":{"low":0.8,"mid":3}} 或行业数组）',
                        value: ruleImportText,
                        onChange: (e) => setRuleImportText(e.target.value)
                      }),
                      h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
                        h('button', { className: 'pos-mini', onClick: () => { setRuleImportOpen(false); setRuleImportText('') } }, '取消'),
                        h('button', { className: 'pos-mini', onClick: parseRuleImport }, '解析并应用')))
                  : null,
                stdWarnings().length
                  ? h('div', { style: { fontSize: 12, color: '#b42318', marginBottom: 8 } }, '校验：' + stdWarnings().join('；'))
                  : null,
                stdRuleEditor()),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
            h('button', { className: 'pos-btn', onClick: () => setStdEdit(null) }, '取消'),
            h('button', { className: 'pos-btn primary', onClick: saveStdRules }, '保存'))
        )
      }


      // 持仓镜像表的自定义字段（存持仓 state，页面上是「数据库持仓表 → 表头管理 → 刷新」这条路）
      const actPos = async (type, payload) => {
        const res = await fetch('/positions/action', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type, payload })
        })
        const json = await res.json()
        if (!json.ok) throw new Error(json.error || '操作失败')
        return json
      }
      const refreshPositionsMirror = async () => {
        await act('refreshDatasets')
        const got = await act('getDataset', { id: 'ds-positions' })
        if (got && got.theory && got.theory.dataset) setDbDraft(JSON.parse(JSON.stringify(got.theory.dataset)))
        load()
      }
      const addPosField = async () => {
        const label = posFieldLabel.trim()
        if (!label) return
        try {
          await actPos('addPositionsField', { label })
          setPosFieldLabel('')
          await refreshPositionsMirror()
          showToast('已加字段：' + label + '，也加进持仓页表头了（去持仓页每只股票的字段里填值）')
        } catch (e) {
          showToast('加字段失败：' + (e.message || e))
        }
      }
      const refreshMirrorData = async () => {
        try {
          await actPos('refreshPositionsMirror', {})
          await refreshPositionsMirror()
          showToast('已刷新持仓表数据')
        } catch (e) {
          showToast('刷新失败：' + (e.message || e))
        }
      }
      const pushFieldsToColumns = async () => {
        try {
          const json = await actPos('syncColumnsFromPositions', {})
          const added = (json && json.state && json.state.lastColumnSync && json.state.lastColumnSync.added) || []
          await refreshPositionsMirror()
          showToast(added.length ? '已加到持仓页表头：' + added.join('、') + '（去持仓页每只股票的字段里填值）' : '持仓页表头已经有这些字段了')
        } catch (e) {
          showToast('同步失败：' + (e.message || e))
        }
      }
      const openPosField = (f) => {
        setPosFieldFor(f.key)
        setPosFieldDraft({ desc: f.desc || '', formula: f.formula || '', expr: f.expr || '', unit: f.unit || '' })
      }
      const savePosFieldRule = async () => {
        if (!posFieldFor || posFieldBusy) return
        setPosFieldBusy('save')
        try {
          await actPos('savePositionsFieldMeta', {
            key: posFieldFor, desc: posFieldDraft.desc, formula: posFieldDraft.formula,
            expr: posFieldDraft.expr, unit: posFieldDraft.unit
          })
          await refreshPositionsMirror()
          setPosFieldFor('')
          showToast('字段规则已保存')
        } catch (e) {
          showToast('保存失败：' + (e.message || e))
        } finally {
          setPosFieldBusy('')
        }
      }
      const aiPosFieldRule = async () => {
        if (!posFieldFor || posFieldBusy) return
        setPosFieldBusy('ai')
        try {
          const json = await actPos('aiPositionsFieldRule', { key: posFieldFor })
          const rule = (json && json.fieldRule) || {}
          setPosFieldDraft({ desc: rule.desc || '', formula: rule.formula || '', expr: rule.expr || '', unit: rule.unit || '' })
          showToast('AI 写了一版，确认后点「保存规则」')
        } catch (e) {
          showToast('AI 生成失败：' + (e.message || e))
        } finally {
          setPosFieldBusy('')
        }
      }
      const removePosField = async (key) => {
        try {
          await actPos('deletePositionsField', { key })
          await refreshPositionsMirror()
          showToast('已删除字段')
        } catch (e) {
          showToast('删除失败：' + (e.message || e))
        }
      }

      // 「持仓」表只读：数据跟着持仓页走，不允许在这里改
      const renderPositionsDraft = () => {
        const headRow = h('tr', null, h('th', { style: { width: 40 } }, '#'),
          dbDraft.fields.map((f) => h('th', { key: f.key }, f.label + (f.unit ? '（' + f.unit + '）' : ''))))
        const bodyRows = dbVisible.map(({ r, i }) => h('tr', { key: r.id },
          h('td', { className: 'pos-muted' }, String(i + 1)),
          dbDraft.fields.map((f) => h('td', { key: f.key },
            r.values[f.key] === undefined || r.values[f.key] === '' ? '—' : String(r.values[f.key])))))
        const table = dbDraft.fields.length === 0
          ? h('div', { className: 'pos-empty' }, '还没有数据')
          : h('div', { className: 'pos-table-wrap', style: { maxHeight: 460 } },
              h('table', { className: 'pos-table pos-table-preview' },
                h('thead', null, headRow),
                h('tbody', null, bodyRows)))
        return h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
          h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 8, lineHeight: 1.8 } },
            '这张表由持仓成本台自动生成，和持仓页的数据一致（基础列只读）：改数据请到持仓页记一笔 / 编辑明细。下面是自定义字段——加完会自动进持仓页表头，去持仓页每只股票的字段框里填值，回来点「刷新数据」就能看到。'),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' } },
            h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '自定义字段：'),
            (data && data.positionsFields ? data.positionsFields : []).map((f) => h('span', {
              key: f.key, className: 'pos-chip', style: { height: 20, fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 3 }
            }, f.label,
              h('button', { className: 'pos-link', style: { fontSize: 11 }, title: '字段规则 / 释义（可用 AI 写）', onClick: () => openPosField(f) }, '⚙'),
              h('button', { className: 'pos-link danger', style: { fontSize: 11 }, title: '删除这个字段', onClick: () => removePosField(f.key) }, '×'))),
            h('input', {
              className: 'pos-input', style: { width: 140 }, placeholder: '新字段名，如：行业',
              value: posFieldLabel, onChange: (e) => setPosFieldLabel(e.target.value)
            }),
            h('button', { className: 'pos-mini primary', onClick: addPosField }, '＋ 加字段'),
            h('button', { className: 'pos-mini', onClick: refreshMirrorData }, '刷新数据'),
            h('button', { className: 'pos-mini', onClick: pushFieldsToColumns, title: '把自定义字段补进持仓页表头' }, '同步到持仓页表头')),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' } },
            h('input', {
              className: 'pos-input', style: { width: 180 }, placeholder: '筛选：值或标签',
              value: dbFilter, onChange: (e) => setDbFilter(e.target.value)
            }),
            h('span', { className: 'pos-muted', style: { fontSize: 12 } },
              dbQuery ? dbRows.length + ' / ' + dbDraft.rows.length + ' 行' : '共 ' + dbDraft.rows.length + ' 行')),
          table,
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 } },
            h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '显示 ' + dbVisible.length + ' / 共 ' + dbRows.length + ' 行'),
            h('button', { className: 'pos-mini', disabled: dbVisible.length >= dbRows.length, onClick: () => setDbLimit(dbLimit + 50) }, '加载更多 +50'),
            h('button', { className: 'pos-mini', disabled: dbVisible.length >= dbRows.length, onClick: () => setDbLimit(500) }, '显示前 500 行')))
      }

      // 「字段字典」只读视图：自动汇总的字段清单（虚拟表，不落库）
      const renderFieldDictDraft = () => {
        const headRow = h('tr', null, h('th', { style: { width: 40 } }, '#'),
          dbDraft.fields.map((f) => h('th', { key: f.key }, f.label)))
        const bodyRows = dbVisible.map(({ r, i }) => h('tr', { key: r.id },
          h('td', { className: 'pos-muted' }, String(i + 1)),
          dbDraft.fields.map((f) => h('td', { key: f.key },
            r.values[f.key] === undefined || r.values[f.key] === '' ? '—' : String(r.values[f.key])))))
        const table = h('div', { className: 'pos-table-wrap', style: { maxHeight: 460 } },
          h('table', { className: 'pos-table pos-table-preview' },
            h('thead', null, headRow),
            h('tbody', null, bodyRows)))
        return h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
          h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 8, lineHeight: 1.8 } },
            dbDraft.note || '由系统自动汇总的字段字典（只读）。'),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' } },
            h('input', {
              className: 'pos-input', style: { width: 200 }, placeholder: '筛选：来源 / 字段名 / 释义…',
              value: dbFilter, onChange: (e) => setDbFilter(e.target.value)
            }),
            h('span', { className: 'pos-muted', style: { fontSize: 12 } },
              dbQuery ? dbRows.length + ' / ' + dbDraft.rows.length + ' 行' : '共 ' + dbDraft.rows.length + ' 行')),
          table,
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 } },
            h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '显示 ' + dbVisible.length + ' / 共 ' + dbRows.length + ' 行'),
            h('button', { className: 'pos-mini', disabled: dbVisible.length >= dbRows.length, onClick: () => setDbLimit(dbLimit + 50) }, '加载更多 +50'),
            h('button', { className: 'pos-mini', disabled: dbVisible.length >= dbRows.length, onClick: () => setDbLimit(500) }, '显示前 500 行')))
      }

      // 持仓自定义字段的「规则 / 释义」弹窗（可让 AI 写一版）
      const renderPosFieldModal = () => {
        if (!posFieldFor) return null
        const field = ((data && data.positionsFields) || []).find((f) => f.key === posFieldFor)
        if (!field) return null
        const history = Array.isArray(field.history) ? field.history : []
        return h(Modal, { title: '字段规则 · ' + field.label, onClose: () => setPosFieldFor(''), maxWidth: 560 },
          h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 8, lineHeight: 1.8 } },
            '这个字段是持仓表（镜像表）的自定义列：这里写清它算什么、怎么算；值在持仓页每只股票的「字段」框里填，填完回来点「刷新数据」。'),
          h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 4 } }, '一句话释义'),
          h('textarea', {
            className: 'pos-input', style: { width: '100%', height: 60, padding: 8 },
            placeholder: '例如：今年至今收益 =（现价 ÷ 年初收盘 − 1）× 100%',
            value: posFieldDraft.desc,
            onChange: (e) => setPosFieldDraft(Object.assign({}, posFieldDraft, { desc: e.target.value }))
          }),
          h('div', { style: { fontSize: 12, fontWeight: 600, margin: '8px 0 4px' } }, '计算口径 / 公式'),
          h('textarea', {
            className: 'pos-input', style: { width: '100%', height: 60, padding: 8 },
            value: posFieldDraft.formula,
            onChange: (e) => setPosFieldDraft(Object.assign({}, posFieldDraft, { formula: e.target.value }))
          }),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0 4px' } },
            h('span', { style: { fontSize: 12, fontWeight: 600 } }, '单位'),
            h('input', {
              className: 'pos-input', style: { width: 80 }, placeholder: '元 / %',
              value: posFieldDraft.unit,
              onChange: (e) => setPosFieldDraft(Object.assign({}, posFieldDraft, { unit: e.target.value }))
            }),
            h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '算出来的值保留 2 位小数，单位只用于表头显示')),
          h('div', { style: { fontSize: 12, fontWeight: 600, margin: '8px 0 4px' } }, '计算规则（表达式，留空就手填值）'),
          h('textarea', {
            className: 'pos-input', style: { width: '100%', height: 48, padding: 8, fontFamily: 'Consolas, monospace' },
            placeholder: '例如：(现价*累计数量-累计投入)/累计投入*100',
            value: posFieldDraft.expr,
            onChange: (e) => setPosFieldDraft(Object.assign({}, posFieldDraft, { expr: e.target.value }))
          }),
          h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 4, lineHeight: 1.7 } },
            '可用变量：现价、数量、累计数量、累计投入、累计成本、市值、盈亏、收益率；只支持 + - * / 和括号。填了表达式后由后台按每只股票自动算，覆盖手填值。'),
          h('div', { style: { display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' } },
            h('button', {
              className: 'pos-mini',
              onClick: () => setPosFieldDraft(Object.assign({}, posFieldDraft, { expr: '市值-累计投入', unit: '元' }))
            }, '预设：收益金额'),
            h('button', {
              className: 'pos-mini',
              onClick: () => setPosFieldDraft(Object.assign({}, posFieldDraft, { expr: '(市值-累计投入)/累计投入*100', unit: '%' }))
            }, '预设：收益率'),
            h('button', {
              className: 'pos-mini',
              onClick: () => setPosFieldDraft(Object.assign({}, posFieldDraft, { expr: '(现价-累计成本)/累计成本*100', unit: '%' }))
            }, '预设：相对累计成本涨幅')),
          h('div', { style: { fontSize: 12, fontWeight: 600, margin: '8px 0 4px' } }, '调整记录'),
          history.length
            ? h('div', { style: { maxHeight: 120, overflow: 'auto' } },
                history.slice().reverse().map((rec, i) => h('div', {
                  key: i, style: { fontSize: 11, color: '#667085', lineHeight: 1.7 }
                }, fmtLocal(rec.at) + ' · ' + rec.text)))
            : h('div', { className: 'pos-muted', style: { fontSize: 11 } }, '还没有调整记录'),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
            h('button', {
              className: 'pos-mini', disabled: Boolean(posFieldBusy),
              onClick: async () => { await removePosField(posFieldFor); setPosFieldFor('') }
            }, '删除字段'),
            h('button', {
              className: 'pos-mini', disabled: Boolean(posFieldBusy),
              onClick: refreshMirrorData
            }, '刷新数据'),
            h('button', {
              className: 'pos-mini', disabled: Boolean(posFieldBusy),
              onClick: aiPosFieldRule
            }, posFieldBusy === 'ai' ? 'AI 思考中…' : 'AI 帮我写'),
            h('button', { className: 'pos-btn', onClick: () => setPosFieldFor('') }, '关闭'),
            h('button', {
              className: 'pos-btn primary', disabled: Boolean(posFieldBusy),
              onClick: savePosFieldRule
            }, posFieldBusy === 'save' ? '保存中…' : '保存规则')))
      }

      const renderDraft = () => (dbDraft.id === 'ds-positions' ? renderPositionsDraft() : dbDraft.id === FIELD_DICT_ID ? renderFieldDictDraft() : h('div', null,
              dbDraft.kind === 'eval27' ? renderEvalTrial() : null,
              h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
                  h('input', { className: 'pos-input', style: { width: 180 }, placeholder: '筛选：值或标签', value: dbFilter, onChange: (e) => setDbFilter(e.target.value) }),
                  h('span', { className: 'pos-muted', style: { fontSize: 12 } },
                    dbQuery ? dbRows.length + ' / ' + dbDraft.rows.length + ' 行' : '共 ' + dbDraft.rows.length + ' 行'),
                  h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => setDbImportOpen(!dbImportOpen) }, '粘贴导入')),
                dbImportOpen
                  ? h('div', { style: { marginBottom: 10 } },
                      h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 4 } },
                        '第一行是表头，用字段名；日期列写「日期」。Tab 或逗号分隔。表头对不上会直接报错，不会静默丢列。'),
                      h('div', { className: 'pos-row-inline' },
                        h('label', { className: 'pos-mini', style: { cursor: 'pointer' } },
                          '选 CSV 文件',
                          h('input', {
                            type: 'file', accept: '.csv,.tsv,.txt', style: { display: 'none' },
                            onChange: async (e) => {
                              const file = e.target.files && e.target.files[0]
                              if (!file) return
                              try {
                                setDbImportText(await file.text())
                                setNote('已读入 ' + file.name + '，确认表头后点「解析并追加」')
                              } catch (err) {
                                setNote('读取文件失败：' + (err.message || err))
                              }
                              e.target.value = ''
                            }
                          })),
                        h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '或者直接把内容粘贴到下面')),
                      h('textarea', {
                        className: 'pos-input', style: { width: '100%', height: 90, padding: 8, marginBottom: 6 },
                        placeholder: '日期\t市值\t强弱\n2026-12-01\t1200\t大\n2026-12-02\t1180\t中',
                        value: dbImportText, onChange: (e) => setDbImportText(e.target.value)
                      }),
                      h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
                        h('button', { className: 'pos-mini', onClick: () => { setDbImportOpen(false); setDbImportText('') } }, '取消'),
                        h('button', { className: 'pos-mini', onClick: importRows }, '解析并追加')))
                  : null,
                dbDraft.fields.length === 0
                  ? h('div', { className: 'pos-empty' }, '先加字段，再加行')
                  : h('div', { className: 'pos-table-wrap', style: { maxHeight: 460 } },
                      h('table', { className: 'pos-table pos-table-preview' },
                        h('thead', null, h('tr', null,
                          h('th', { style: { width: 40 } }, '#'),
                          dbDraft.fields.map((f) => h('th', { key: f.key }, f.label + (f.unit ? '（' + f.unit + '）' : ''))),
                          (dbDraft.derived || []).map((d) => h('th', { key: d.key }, d.label + '（判断）')),
                          dbDraft.kind === 'eval27'
                            ? ['量比档', '换手档', '振幅档', '编号', '市场含义', '评分', '实战价值', ''].map((t, k) => h('th', { key: 'evh' + k }, t))
                            : dbDraft.kind === 'standard'
                              ? stdOutputsOf(dbDraft).map((o) => h('th', { key: 'outh-' + o.key }, o.label + '（字段输出）'))
                              : null)),
                        h('tbody', null, dbVisible.map(({ r, i }) => h('tr', { key: r.id },
                          h('td', { className: 'pos-muted' }, String(i + 1)),
                          dbDraft.fields.map((f) => h('td', { key: f.key },
                            r.values[f.key] === undefined || r.values[f.key] === '' ? '—' : String(r.values[f.key]))),
                          (dbDraft.derived || []).map((d) => {
                            const out = evalStrategy(d, r.values)
                            return h('td', { key: d.key, style: { fontWeight: out ? 600 : 400, color: out ? '#2457d6' : '#98a2b3' } }, out || '—')
                          }),
                          dbDraft.kind === 'eval27'
                            ? (() => {
                                const ev = runEval(r.values)
                                const c = ev.combo
                                return [
                                  h('td', { key: 'ev1' }, ev.volBand || '—'),
                                  h('td', { key: 'ev2' }, ev.turnBand || '—'),
                                  h('td', { key: 'ev3' }, ev.ampBand || '—'),
                                  h('td', { key: 'ev4' }, c ? String(c.id) : '—'),
                                  h('td', { key: 'ev5', style: { textAlign: 'left', minWidth: 150 } }, c ? c.meaning : '—'),
                                  h('td', { key: 'ev6' }, c ? String(c.score) : '—'),
                                  h('td', { key: 'ev7' }, c ? c.value : '—'),
                                  h('td', { key: 'ev8' }, c ? h('button', { className: 'pos-link', onClick: () => evalToLog(r, ev) }, '记一笔') : null)
                                ]
                              })()
                            : null,
                          dbDraft.kind === 'standard'
                            ? stdOutputsOf(dbDraft).map((o) => h('td', { key: 'out-' + o.key }, stdRowValue(dbDraft, r, o.key) || '—'))
                            : null)))))),
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 } },
                h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '显示 ' + dbVisible.length + ' / 共 ' + dbRows.length + ' 行'),
                h('button', { className: 'pos-mini', disabled: dbVisible.length >= dbRows.length, onClick: () => setDbLimit(dbLimit + 50) }, '加载更多 +50'),
                h('button', { className: 'pos-mini', disabled: dbVisible.length >= dbRows.length, onClick: () => setDbLimit(500) }, '显示前 500 行')),
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end' } },
                h('span', { className: 'pos-muted', style: { fontSize: 12, marginRight: 'auto' } },
                  [
                    dbDirty ? '有未保存改动' : '',
                    dbDraft && dbDraft.rows.some((r) => !r.date)
                      ? dbDraft.rows.filter((r) => !r.date).length + ' 行缺日期（回测容易偷看未来）'
                      : '',
                    saveMsg
                  ].filter(Boolean).join(' · ')),
                h('button', { className: 'pos-btn', onClick: deleteDataset }, '删除数据集'),
                h('button', { className: 'pos-btn', onClick: () => openDataset(datasets.find((d) => d.id === dbDraft.id) || dbDraft) }, '撤销改动'),
                h('button', { className: 'pos-btn primary', disabled: saveMsg === '保存中…', onClick: saveDataset }, saveMsg === '保存中…' ? '保存中…' : '保存数据集'))
      ))

      // 处理规则弹窗：① 补时间 → ② 快速补列 → ③ 内置模板 → ④ 新建规则 → 已保存规则
      const renderRulesModal = () => {
        const ds = rulesFor
        if (!ds) return null
        const fields = ds.fields || []
        const applied = ds.appliedColumns || []
        const hasCol = (label) => fields.some((f) => f.label === label)
        const stepOf = (label) => applied.find((s) => s.out === label) || null
        const refsOf = (step) => [step.source, step.amount, step.volume, step.vwap, step.low, step.open, step.target, step.rsi, step.trend].filter(Boolean)
        const quickOf = (label) => CALC_COLS.find((c) => c.label === label) || null
        const pendingLabel = execBusy && String(execBusy).indexOf('column-') === 0 ? String(execBusy).slice(7) : ''
        const reloadDataset = async () => {
          const got = await act('getDataset', { id: ds.id })
          if (got && got.theory) {
            const next = (got.theory.datasets || []).find((d) => d.id === ds.id)
            if (next) setRulesFor(next)
            if (got.theory.dataset) setDbDraft(JSON.parse(JSON.stringify(got.theory.dataset)))
          }
        }
        const runColumn = async (item) => {
          if (execBusy) return
          const quick = quickOf(item.label)
          const params = item.params || (quick ? quick.params : (stepOf(item.label) || null))
          if (!params) { showToast('这一列没有保存加工参数，删掉重新补一次'); return }
          setExecBusy('column-' + item.label)
          try {
            const res = await act('applyColumn', Object.assign({ datasetId: ds.id }, params))
            const added = (res && res.theory && res.theory.lastRule && res.theory.lastRule.added) || []
            showToast('已补列：' + (added.join('、') || item.label))
            setDeletedCols(deletedCols.filter((c) => !(c.datasetId === ds.id && c.label === item.label)))
            await reloadDataset()
          } catch (err) {
            showToast('补列失败：' + (err.message || err))
          } finally {
            setExecBusy('')
          }
        }
        const deleteCol = async (label) => {
          if (execBusy) return
          const deps = applied.filter((s) => s.out !== label && refsOf(s).indexOf(label) >= 0).map((s) => s.out)
          if (deps.length && colConfirm !== 'del-' + label) { setColConfirm('del-' + label); return }
          setColConfirm('')
          setExecBusy('del-' + label)
          try {
            const step = stepOf(label)
            const fallback = quickOf(label)
            const restoreParams = step ? Object.assign({}, step) : (fallback ? Object.assign({}, fallback.params) : null)
            const res = await act('deleteColumn', { datasetId: ds.id, label, cascade: true })
            if (!res) return
            const info = res.theory && res.theory.lastColumn
            if (restoreParams) {
              setDeletedCols(deletedCols.filter((c) => !(c.datasetId === ds.id && c.label === label)).concat([{ datasetId: ds.id, label, params: restoreParams }]))
            }
            showToast(info && info.deleted.length > 1 ? '已删除：' + info.deleted.join('、') : '已删除列：' + label)
            await reloadDataset()
          } finally {
            setExecBusy('')
          }
        }
        const recomputeAll = async () => {
          if (execBusy) return
          setExecBusy('recompute')
          try {
            const res = await act('recomputeColumns', { datasetId: ds.id })
            const info = res && res.theory && res.theory.lastRule
            const done = (info && info.added) || []
            const errs = (info && info.errors) || []
            showToast(done.length
              ? '已重算 ' + done.length + ' 列：' + done.join('、') + (errs.length ? '（' + errs.length + ' 列失败）' : '')
              : '没有可重算的加工列')
            await reloadDataset()
          } finally {
            setExecBusy('')
          }
        }
        const dropEmpty = async () => {
          if (execBusy) return
          if (colConfirm !== 'empty') { setColConfirm('empty'); return }
          setColConfirm('')
          setExecBusy('empty')
          try {
            const res = await act('dropEmptyColumns', { datasetId: ds.id })
            if (!res) return
            const info = res.theory && res.theory.lastColumn
            const gone = (info && info.deleted) || []
            showToast(gone.length ? '已清理 ' + gone.length + ' 个空列：' + gone.join('、') : '没有空列可清理')
            await reloadDataset()
          } finally {
            setExecBusy('')
          }
        }
        // 一个字段 = 一个「名称 | ⚙」按钮：点名称=计算/覆盖重算，点 ⚙=规则释义
        const colPill = (item) => {
          const done = hasCol(item.label)
          const working = pendingLabel === item.label
          const primary = item.group === 'common'
          return h('span', {
            key: item.label,
            className: 'pos-calc' + (done ? ' done' : (primary ? ' primary' : '')) + (execBusy ? ' off' : '')
          },
          h('button', {
            type: 'button',
            className: 'pos-calc-label',
            title: done ? '已经生成过了，再点一次会覆盖重算' : (item.hint || '点一下就算进表里'),
            onClick: () => runColumn(item)
          }, working ? '计算中…' : (item.label + (done ? ' ✓' : ''))),
          h('button', {
            type: 'button',
            className: 'pos-calc-gear',
            title: '规则 / 释义',
            onClick: (e) => {
              if (e && e.stopPropagation) e.stopPropagation()
              openMeta(item.label)
            }
          }, '⚙'))
        }
        const extraCols = applied.filter((s) => !CALC_COLS.some((c) => c.label === s.out) && s.out !== '时间' && s.out !== '分钟号')
          .concat(fields
            .filter((f) => String(f.key).indexOf('calc-') === 0 &&
              !CALC_COLS.some((c) => c.label === f.label) &&
              !applied.some((s) => s.out === f.label))
            .map((f) => ({ out: f.label, params: null })))
        const extraPill = (step) => {
          const working = pendingLabel === step.out
          const done = hasCol(step.out)
          return h('span', {
            key: 'x-' + step.out,
            className: 'pos-calc' + (done ? ' done' : ' primary') + (execBusy ? ' off' : '')
          },
          h('button', {
            type: 'button',
            className: 'pos-calc-label',
            title: step.params ? '规则补出来的列，再点一次会覆盖重算' : '这条列没有保存加工参数，删掉重新补一次',
            onClick: () => runColumn({ label: step.out, params: step.params })
          }, working ? '计算中…' : (step.out + (done ? ' ✓' : ''))),
          h('button', {
            type: 'button',
            className: 'pos-calc-gear',
            title: '规则 / 释义',
            onClick: (e) => {
              if (e && e.stopPropagation) e.stopPropagation()
              openMeta(step.out)
            }
          }, '⚙'))
        }
        // ③ 里的「本机规则列」：来自本机 local-templates.json 的字段（展示方式和 ② 的字段一样）+ 其他自定义规则生成的列
        const localTemplateList = (data && data.localTemplates) || []
        const localTemplateNames = new Set(localTemplateList.map((t) => t.name))
        const localFieldPills = localTemplateList.map((t) => {
          const oneStep = Array.isArray(t.steps) && t.steps.length === 1 ? t.steps[0] : null
          const appliedStep = oneStep ? applied.find((s) => s.out === t.name && s.op === oneStep.op) : null
          return colPill({
            label: t.name,
            hint: t.description || '本机规则',
            params: appliedStep || oneStep,
            group: 'common'
          })
        })
        const localExtraPills = extraCols.filter((st) => !localTemplateNames.has(st.out)).map(extraPill)
        // ③ 里的字段标准：和本机字段一样的药丸（左名称=计算/刷新输出列，右⚙=字段释义/编辑）
        const standardPills = (standards || []).map((std) => {
          const outs = Array.isArray(std.outputs) ? std.outputs.filter((o) => o && o.key) : []
          const labels = outs.length ? (outs.length === 1 ? [std.name] : outs.map((o) => std.name + '·' + (o.label || o.key))) : []
          const done = labels.some((l) => hasCol(l))
          const working = execBusy === 'std-' + std.id
          return h('span', { key: 'std-' + std.id, className: 'pos-calc' + (done ? ' done' : ' primary') + (execBusy ? ' off' : '') },
            h('button', {
              type: 'button', className: 'pos-calc-label',
              title: done ? '已经算过了，再点一次覆盖重算' : (std.content || std.note || ('点一下，把「' + std.name + '」的输出列算进当前表')),
              onClick: async () => {
                if (execBusy) return
                setExecBusy('std-' + std.id)
                try {
                  const res = await act('applyStandard', { datasetId: ds.id, standardId: std.id })
                  const added = (res && res.theory && res.theory.lastRule && res.theory.lastRule.added) || []
                  showToast('已刷新：' + (added.join('、') || std.name))
                  await reloadDataset()
                } catch (err) {
                  showToast('标准计算失败：' + (err.message || err))
                } finally {
                  setExecBusy('')
                }
              }
            }, working ? '计算中…' : (std.name + (done ? ' ✓' : ''))),
            h('button', {
              type: 'button', className: 'pos-calc-gear', title: '字段释义 / 设置',
              onClick: (e) => {
                if (e && e.stopPropagation) e.stopPropagation()
                openStdField(std)
              }
            }, '⚙'))
        })
        const recentDeleted = deletedCols.filter((c) => c.datasetId === ds.id)
        const deletedBlock = recentDeleted.length
          ? h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 } },
              recentDeleted.map((c) => h('span', { key: c.label, style: { fontSize: 11, color: '#b42318' } },
                '已删除：' + c.label,
                h('button', {
                  className: 'pos-link', style: { fontSize: 11, marginLeft: 3 },
                  disabled: Boolean(execBusy),
                  onClick: () => runColumn({ label: c.label, params: c.params })
                }, '（恢复）'))))
          : null
        const generatedList = applied.map((s) => ({ label: s.out }))
          .concat(CALC_COLS.filter((c) => hasCol(c.label) && !stepOf(c.label)).map((c) => ({ label: c.label })))
        const depLabel = colConfirm && colConfirm.indexOf('del-') === 0 ? colConfirm.slice(4) : ''
        const depNames = depLabel
          ? applied.filter((s) => s.out !== depLabel && refsOf(s).indexOf(depLabel) >= 0).map((s) => s.out)
          : []
        const depText = depNames.length ? '「' + depLabel + '」被 ' + depNames.join('、') + ' 依赖，再点一次会一起失效' : ''
        const generatedBlock = generatedList.length
          ? h('div', { style: { marginTop: 8, paddingTop: 6, borderTop: '1px dashed #eef1f6' } },
              h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 4 } }, '已生成的列（释义点上面的 ⚙ 看；这里只负责删）：'),
              h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap' } },
                generatedList.map((g) => h('span', { key: g.label, style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 } },
                  h('span', null, g.label),
                  h('button', {
                    className: 'pos-link danger', style: { fontSize: 11 },
                    disabled: Boolean(execBusy),
                    onClick: () => deleteCol(g.label)
                  }, colConfirm === 'del-' + g.label ? '确认删' : '删')))),
              depText ? h('div', { style: { fontSize: 11, color: '#b42318', marginTop: 4 } }, depText) : null)
          : null
        const timeCard = h('div', { className: 'pos-card', style: { padding: 10, marginBottom: 8 } },
          h('strong', { style: { fontSize: 13, fontWeight: 700, display: 'block', marginBottom: 4 } }, '① 补分钟时间（导出只有日期时用）'),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 } },
            h('select', { className: 'pos-select', value: fixPeriod, onChange: (e) => setFixPeriod(Number(e.target.value)) },
              [1, 5, 15, 30, 60].map((n) => h('option', { key: n, value: n }, n + ' 分钟'))),
            h('select', { className: 'pos-select', value: fixMarket, onChange: (e) => setFixMarket(e.target.value) },
              h('option', { value: 'a' }, 'A股 / 沪深ETF'),
              h('option', { value: 'hk' }, '港股')),
            h('button', {
              className: 'pos-mini primary', disabled: Boolean(execBusy),
              onClick: async () => {
                if (execBusy) return
                setExecBusy('timefix')
                try {
                  await act('applyColumn', { datasetId: ds.id, op: 'timefix', source: '时间', period: fixPeriod, mode: fixMarket })
                  showToast('已补时间：' + fixPeriod + ' 分钟（' + (fixMarket === 'hk' ? '港股' : 'A股') + '）')
                  await reloadDataset()
                } catch (err) {
                  showToast('补时间失败：' + (err.message || err))
                } finally {
                  setExecBusy('')
                }
              }
            }, execBusy === 'timefix' ? '补时间中…' : '补时间'),
            h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '把「时间」列写成 YYYY-MM-DD HH:MM'),
            h('button', {
              className: 'pos-mini' + (hasCol('分钟号') ? '' : ' primary'), disabled: Boolean(execBusy),
              title: '当天第几根 K 线（跨日重置）',
              onClick: async () => {
                if (execBusy) return
                setExecBusy('minuteindex')
                try {
                  await act('applyColumn', { datasetId: ds.id, op: 'minuteindex', out: '分钟号' })
                  showToast('已计算：分钟号')
                  await reloadDataset()
                } catch (err) {
                  showToast('分钟号失败：' + (err.message || err))
                } finally {
                  setExecBusy('')
                }
              }
            }, execBusy === 'minuteindex' ? '计算中…' : ('分钟号' + (hasCol('分钟号') ? ' ✓' : '')))))
        const quickCard = h('div', { className: 'pos-card', style: { padding: 10, marginBottom: 8 } },
          h('strong', { style: { fontSize: 13, fontWeight: 700, display: 'block', marginBottom: 4 } }, '② 快速补列（点名称就算进表里）'),
          h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 4 } },
            '点名称 = 计算 / 覆盖重算；点 ⚙ = 看这一列的规则和释义。蓝色还没生成，灰色 ✓ 已生成'),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 } },
            CALC_COLS.filter((c) => c.group === 'common').map(colPill)),
          generatedBlock,
          deletedBlock,
          h('div', { style: { marginTop: 8, paddingTop: 6, borderTop: '1px dashed #eef1f6', display: 'flex', alignItems: 'center', gap: 8 } },
            h('button', {
              className: 'pos-mini', disabled: Boolean(execBusy),
              onClick: recomputeAll
            }, execBusy === 'recompute' ? '重算中…' : '重算所有加工列'),
            h('button', {
              className: 'pos-mini', disabled: Boolean(execBusy),
              onClick: dropEmpty
            }, colConfirm === 'empty' ? '确认清理空列' : '清理空列'),
            h('span', { className: 'pos-muted', style: { fontSize: 11 } },
              '把整列都没有值的列删掉（导入时的「列12」之类）；先点一次再确认')))
        const savedRules = ds.rules || []
        const savedBlock = savedRules.length
          ? h('div', null,
              h('div', { className: 'pos-linked-head' }, '已保存的规则（' + savedRules.length + '）'),
              savedRules.map((rule) => {
                const editing = ruleDraft && ruleDraft.id === rule.id
                if (editing) {
                  return h('div', { key: rule.id, className: 'pos-card', style: { padding: 10, marginBottom: 8, border: '1px solid #2457d6' } },
                    h('div', { style: { display: 'flex', gap: 8 } },
                      h('input', {
                        className: 'pos-input', style: { flex: 1 }, placeholder: '规则名称',
                        value: ruleDraft.name, onChange: (e) => setRuleDraft(Object.assign({}, ruleDraft, { name: e.target.value }))
                      }),
                      h('button', { className: 'pos-link', onClick: () => setRuleDraft(null) }, '取消')),
                    h('textarea', {
                      className: 'pos-input', style: { width: '100%', height: 56, marginTop: 6, padding: 8 },
                      placeholder: '口语说明', value: ruleDraft.description,
                      onChange: (e) => setRuleDraft(Object.assign({}, ruleDraft, { description: e.target.value }))
                    }),
                    h('textarea', {
                      className: 'pos-input', style: { width: '100%', height: 120, marginTop: 6, padding: 8, fontFamily: 'Consolas, monospace' },
                      value: ruleDraft.logic,
                      onChange: (e) => setRuleDraft(Object.assign({}, ruleDraft, { logic: e.target.value }))
                    }),
                    h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 8 } },
                      h('button', {
                        className: 'pos-btn primary', disabled: ruleBusy,
                        onClick: async () => {
                          if (ruleBusy) return
                          if (!ruleDraft.name.trim()) { setRuleMsg('规则名称不能为空'); return }
                          setRuleBusy(true)
                          try {
                            const res = await act('saveRule', { datasetId: ds.id, rule: ruleDraft })
                            const next = res && res.theory && (res.theory.datasets || []).find((d) => d.id === ds.id)
                            if (next) setRulesFor(next)
                            setRuleDraft(null)
                            setRuleMsg('规则已保存')
                          } finally {
                            setRuleBusy(false)
                          }
                        }
                      }, ruleBusy ? '保存中…' : '保存')))
                }
                return h('div', { key: rule.id, className: 'pos-card', style: { padding: 10, marginBottom: 8 } },
                  h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                    h('strong', null, rule.name),
                    h('span', { className: 'pos-muted', style: { fontSize: 11 } },
                      rule.createdAt ? String(rule.createdAt).slice(0, 10) : ''),
                    h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => setRuleDraft(JSON.parse(JSON.stringify(rule))) }, '编辑'),
                    h('button', {
                      className: 'pos-mini',
                      onClick: async () => {
                        if (confirmKey !== 'rule-' + rule.id) { setConfirmKey('rule-' + rule.id); return }
                        setConfirmKey('')
                        const res = await act('deleteRule', { datasetId: ds.id, id: rule.id })
                        const next = res && res.theory && (res.theory.datasets || []).find((d) => d.id === ds.id)
                        if (next) setRulesFor(next)
                        setRuleMsg('已删除')
                      }
                    }, confirmKey === 'rule-' + rule.id ? '确认删除' : '删除'),
                    h('button', {
                      className: 'pos-btn primary',
                      disabled: Boolean(execBusy),
                      onClick: async () => {
                        if (execBusy) return
                        setExecBusy(rule.id)
                        try {
                          await act('applyRule', { datasetId: ds.id, id: rule.id })
                          showToast('已执行规则：' + rule.name)
                          await reloadDataset()
                        } catch (err) {
                          setRuleMsg('执行失败：' + (err.message || err))
                        } finally {
                          setExecBusy('')
                        }
                      }
                    }, execBusy === rule.id ? '执行中…' : '执行')),
                  h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 6 } }, '说明'),
                  h('div', { style: { fontSize: 12, whiteSpace: 'pre-wrap' } }, rule.description || '（没写说明）'),
                  h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 6 } }, '逻辑'),
                  h('div', { style: { fontSize: 11, whiteSpace: 'pre-wrap', background: '#f7f8fb', padding: 8, borderRadius: 8, fontFamily: 'Consolas, monospace', maxHeight: 160, overflow: 'auto' } },
                    rule.logic || '（没写逻辑）'))
              }))
          : h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 6 } },
              '还没保存字段；点右上角「+ 新建字段」可以存一条，下次一键复用。')
      const renderStandards = () => (
                standardDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('div', { className: 'pos-fee-grid' },
                    stdLabeled('名称', h('input', { className: 'pos-input', placeholder: '如：机构趋势股标准', value: standardDraft.name, onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { name: e.target.value })) })),
                    stdLabeled('关联标签', h('input', { className: 'pos-input', placeholder: '如：机构 / 游资', value: standardDraft.tag, onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { tag: e.target.value })) })),
                    stdLabeled('输出字段', h('input', { className: 'pos-input', placeholder: '这个标准算出什么，如：是否机构趋势', value: standardDraft.output || '', onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { output: e.target.value })) })),
                    stdLabeled('备注', h('input', { className: 'pos-input', placeholder: '可选', value: standardDraft.note, onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { note: e.target.value })) })),
                    stdLabeled('规则来源', h('select', {
                      className: 'pos-input',
                      value: (standardDraft.source || {}).mode || 'manual',
                      onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { source: Object.assign({}, standardDraft.source, { mode: e.target.value }) }))
                    }, STD_SOURCES.map((s) => h('option', { key: s.key, value: s.key }, s.label)))),
                    stdLabeled('来源备注', h('input', {
                      className: 'pos-input', placeholder: '网址 / 文件名 / 谁给的（可选）',
                      value: (standardDraft.source || {}).note || '',
                      onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { source: Object.assign({}, standardDraft.source, { note: e.target.value }) }))
                    })),
                    stdLabeled('生效日期', h('input', {
                      type: 'date', className: 'pos-input', value: standardDraft.effectiveFrom || '',
                      onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { effectiveFrom: e.target.value }))
                    })),
                    stdLabeled('逻辑条件（给人看）', h('textarea', { className: 'pos-input', style: { height: 60, padding: 6 }, placeholder: '如：市值>500亿 AND 换手率<5%', value: standardDraft.logic, onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { logic: e.target.value })) })),
                    stdLabeled('内容说明', h('textarea', { className: 'pos-input', style: { height: 60, padding: 6 }, placeholder: '这个标准到底看什么', value: standardDraft.content || '', onChange: (e) => setStandardDraft(Object.assign({}, standardDraft, { content: e.target.value })) }))),
                  h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
                    h('button', { className: 'pos-btn', onClick: () => setStandardDraft(null) }, '取消'),
                    h('button', { className: 'pos-btn primary', onClick: saveStandard }, '保存')))
                  : null
      )
        const templateCard = h('div', { className: 'pos-card', style: { padding: 10, marginBottom: 8, border: '1px solid #c7d2fe' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('strong', { style: { fontSize: 13, fontWeight: 700 } }, '③ 本地字段'),
            h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '只存在本机数据目录，不随插件发布'),
            h('div', { style: { marginLeft: 'auto', display: 'flex', gap: 8 } },
              h('button', { className: 'pos-btn', onClick: openFieldImport }, '导入字段规则'),
              h('button', { className: 'pos-btn primary', onClick: openFieldAi }, '+ 新建字段'))),
          (localFieldPills.length || localExtraPills.length || standardPills.length)
            ? h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 } },
                localFieldPills,
                localExtraPills,
                standardPills)
            : h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 6 } },
                '还没有本机字段；本机数据目录 local-templates.json 里的字段会出现在这里。'),
          renderStandards())
        const newRuleCard = h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 8 } },
          h('div', { style: { display: 'flex', gap: 8 } },
            h('input', {
              className: 'pos-input', style: { flex: 1 }, placeholder: '规则名称，如：算日内均价线',
              value: ruleDraft ? ruleDraft.name : '',
              onChange: (e) => setRuleDraft(Object.assign({}, ruleDraft, { name: e.target.value }))
            }),
            h('button', { className: 'pos-link', onClick: () => setRuleDraft(null) }, '取消')),
          h('textarea', {
            className: 'pos-input', style: { width: '100%', height: 56, marginTop: 6, padding: 8 },
            placeholder: '口语说明：这条规则做什么、结果写到哪一列（谁都能看懂）',
            value: ruleDraft ? ruleDraft.description : '',
            onChange: (e) => setRuleDraft(Object.assign({}, ruleDraft, { description: e.target.value }))
          }),
          h('textarea', {
            className: 'pos-input',
            style: { width: '100%', height: 90, marginTop: 6, padding: 8, fontFamily: 'Consolas, monospace' },
            placeholder: '执行逻辑（JSON 步骤），例如：{"steps":[{"op":"vwap","amount":"金额","volume":"总手","out":"均价线"}]}',
            value: ruleDraft ? ruleDraft.logic : '',
            onChange: (e) => setRuleDraft(Object.assign({}, ruleDraft, { logic: e.target.value }))
          }),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 8 } },
            h('button', {
              className: 'pos-btn primary', disabled: ruleBusy,
              onClick: async () => {
                if (ruleBusy) return
                if (!ruleDraft || !ruleDraft.name.trim()) { setRuleMsg('规则名称不能为空'); return }
                setRuleBusy(true)
                try {
                  const res = await act('saveRule', { datasetId: ds.id, rule: ruleDraft })
                  const next = res && res.theory && (res.theory.datasets || []).find((d) => d.id === ds.id)
                  if (next) setRulesFor(next)
                  setRuleDraft(null)
                  setRuleMsg('规则已保存')
                } finally {
                  setRuleBusy(false)
                }
              }
            }, ruleBusy ? '保存中…' : '保存规则')))
        return h(Modal, { title: '处理规则 · ' + ds.name, onClose: () => { setFieldAiOpen(false); setRulesFor(null) }, maxWidth: 760 },
          h('p', { className: 'pos-sub', style: { marginTop: 0 } },
            '顺序：补时间 → 补列 → 需要复用就存成规则。列补好后按钮变灰，再点一次可以覆盖重算。'),
          timeCard,
          quickCard,
          templateCard,
          execBusy ? h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 8 } }, '执行中… 关闭窗口不会中断，后台会跑完并写回表。') : null,
          ruleMsg ? h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 8 } }, ruleMsg) : null
          )
      }
      // 字段释义（页面级弹窗，不嵌在「处理规则」弹窗里；没生成的列也能看默认规则）
      const openStdField = (std) => {
        setMetaStdId(std.id)
        setMetaFor(std.name)
        setMetaDraft({ desc: '', formula: '' })
        setStdEdit({ id: std.id, draft: JSON.parse(JSON.stringify(std)) })
        setLocalTplDraft(null)
        setCalcParams({ op: '', above: '3', band: '0.002', pierce: '0', lowBound: '25', highBound: '30', confirm: '2', trendMode: 'each' })
      }
      const openMeta = (label) => {
        const field = ((rulesFor && rulesFor.fields) || []).find((f) => f.label === label) || null
        const meta = (field && field.meta) || {}
        const fallback = CALC_META[label] || {}
        const localT = ((data && data.localTemplates) || []).find((t) => t.name === label) || null
        const step = ((rulesFor && rulesFor.appliedColumns) || []).find((st) => String(st.out) === label) || null
        const stdM = standards.find((x) => (x.outputs || []).some((o) => (o.label || o.key) === label) ||
          x.output === label || String(x.output || '').split(' / ').includes(label)) ||
          (step && step.op === 'standard' ? standards.find((x) => x.id === step.standardId) : null) || null
        setMetaStdId('')
        setMetaFor(label)
        setMetaDraft({ desc: meta.desc || fallback.desc || (localT && localT.desc) || '', formula: meta.formula || fallback.formula || (localT && localT.formula) || '' })
        if (stdM) setStdEdit((prev) => (prev && prev.id === stdM.id ? prev : { id: stdM.id, draft: JSON.parse(JSON.stringify(stdM)) }))
        else setStdEdit(null)
        setLocalTplDraft(localT ? {
          tag: localT.tag || '',
          version: localT.version || 1,
          effectiveFrom: localT.effectiveFrom || '',
          source: Object.assign({ mode: 'manual', note: '', updatedAt: '' }, localT.source || {}),
          content: localT.content || '',
          note: localT.note || '',
          description: localT.description || '',
          desc: localT.desc || '',
          formula: localT.formula || '',
          stepsText: JSON.stringify(localT.steps || [], null, 2)
        } : null)
        setCalcParams({
          op: (step && step.op) || '',
          above: step && step.above ? String(step.above) : (step && step.prior ? String(step.prior) : '3'),
          band: step && step.band ? String(step.band) : '0.002',
          pierce: step && step.pierce ? String(step.pierce) : '0',
          lowBound: step && step.lowBound !== undefined ? String(step.lowBound) : '25',
          highBound: step && step.highBound !== undefined ? String(step.highBound) : '30',
          confirm: step && step.confirm !== undefined ? String(step.confirm) : '2',
          trendMode: step && step.trendMode === 'net' ? 'net' : 'each'
        })
      }
      const saveCalcParams = async () => {
        if (!metaFor || !rulesFor) return
        const appliedNow = ((rulesFor.appliedColumns) || []).find((st) => String(st.out) === metaFor)
        if (!appliedNow) { showToast('先点字段名生成这一列，再改参数'); return }
        const params = calcParams.op === 'rsirecover'
          ? {
              lowBound: Number(calcParams.lowBound) || 25,
              highBound: Number(calcParams.highBound) || 30,
              confirm: Number(calcParams.confirm) || 2,
              trendMode: calcParams.trendMode === 'net' ? 'net' : 'each'
            }
          : {
              above: Number(calcParams.above) || 3,
              band: Number(calcParams.band) || 0.002,
              pierce: Number(calcParams.pierce) || 0
            }
        const res = await act('updateCalcParams', {
          datasetId: rulesFor.id, out: metaFor,
          params
        })
        if (!res) return
        const next = (res.theory.datasets || []).find((d) => d.id === rulesFor.id)
        if (next) setRulesFor(next)
        const added = (res.theory.lastRule && res.theory.lastRule.added) || []
        showToast('参数已应用并重算：' + added.join('、'))
      }
      const saveMeta = async () => {
        if (!metaFor || !rulesFor) return
        const dsId = rulesFor.id
        const res = await act('saveFieldMeta', { datasetId: dsId, label: metaFor, desc: metaDraft.desc, formula: metaDraft.formula })
        if (!res) return
        const next = (res.theory.datasets || []).find((d) => d.id === dsId)
        if (next) setRulesFor(next)
        setMetaFor('')
        showToast('释义已保存')
      }
      const saveLocalTemplateMeta = async () => {
        if (!metaFor || !localTplDraft) return
        const base = ((data && data.localTemplates) || []).find((t) => t.name === metaFor)
        if (!base) { showToast('这个本机模板已经不在了'); return }
        let steps
        try { steps = JSON.parse(localTplDraft.stepsText || '[]') } catch { showToast('规则明细不是合法 JSON'); return }
        if (!Array.isArray(steps) || !steps.length) { showToast('规则明细不能为空'); return }
        try {
          const res = await act('saveLocalTemplate', { template: {
            name: base.name, description: localTplDraft.description, desc: localTplDraft.desc, formula: localTplDraft.formula,
            tag: localTplDraft.tag, version: Number(localTplDraft.version) || 1, effectiveFrom: localTplDraft.effectiveFrom,
            source: localTplDraft.source, content: localTplDraft.content, note: localTplDraft.note, steps
          } })
          const saved = res && res.theory && (res.theory.localTemplates || []).find((t) => t.name === base.name)
          if (saved) {
            setLocalTplDraft({
              tag: saved.tag || '', version: saved.version || 1, effectiveFrom: saved.effectiveFrom || '',
              source: Object.assign({ mode: 'manual', note: '', updatedAt: '' }, saved.source || {}),
              content: saved.content || '', note: saved.note || '', description: saved.description || '',
              desc: saved.desc || '', formula: saved.formula || '',
              stepsText: JSON.stringify(saved.steps || [], null, 2)
            })
          }
          showToast('本机模板已保存')
        } catch (err) {
          showToast('保存失败：' + (err.message || err))
        }
      }
      const renderMetaModal = () => {
        if (!metaFor || !rulesFor) return null
        const stdTarget = metaStdId ? (standards.find((x) => x.id === metaStdId) || null) : null
        const field = stdTarget ? null : ((rulesFor.fields || []).find((f) => f.label === metaFor) || null)
        const history = (field && field.meta && field.meta.history) || []
        const step = stdTarget ? null : (((rulesFor.appliedColumns || [])).find((st) => String(st.out) === metaFor) || null)
        const localT = stdTarget ? null : (((data && data.localTemplates) || []).find((t) => t.name === metaFor) || null)
        const quick = stdTarget ? null : (CALC_COLS.find((c) => c.label === metaFor) || null)
        const std = stdTarget || standards.find((x) => (x.outputs || []).some((o) => (o.label || o.key) === metaFor) ||
          x.output === metaFor || String(x.output || '').split(' / ').includes(metaFor)) ||
          (step && step.op === 'standard' ? standards.find((x) => x.id === step.standardId) : null) || null
        const stepParams = (step && step.op) ? step : (quick ? quick.params : null)
        const refs = []
        const addRef = (v) => { if (typeof v === 'string' && v && !refs.includes(v)) refs.push(v) }
        if (stepParams) ['source', 'amount', 'volume', 'vwap', 'low', 'open', 'target', 'rsi', 'trend'].forEach((k) => addRef(stepParams[k]))
        if (localT && Array.isArray(localT.steps)) {
          for (const st2 of localT.steps) ['source', 'amount', 'volume', 'vwap', 'low', 'open', 'target', 'rsi', 'trend'].forEach((k) => addRef(st2[k]))
        }
        const dimInputs = std ? (std.inputs || []).map((i) => i.label || i.key) : refs
        const dimOutputs = std ? ((std.outputs || []).length ? (std.outputs || []).map((o) => o.label || o.key) : [std.output].filter(Boolean)) : [metaFor]
        const dimUpdated = std
          ? ((std.source && std.source.updatedAt) ? fmtLocal(std.source.updatedAt) : (std.updatedAt ? fmtLocal(std.updatedAt) : '—'))
          : (history.length ? fmtLocal(history[history.length - 1].at) : '—')
        const dimKind = std ? stdKindLabel(std.kind) : (localT ? '本机模板' : ((quick || step) ? '加工列' : '数据列'))
        const dimTag = std ? (std.tag || '—') : '—'
        const dimVersion = std ? ('v' + (std.version || 1) + (std.effectiveFrom ? ' · 生效 ' + std.effectiveFrom : '')) : '—'
        const dimRefs = std ? stdRefs(std) : '—'
        const dimSource = std
          ? (sourceLabel((std.source || {}).mode) + ((std.source && std.source.note) ? '（' + std.source.note + '）' : ''))
          : (localT ? '本机模板（local-templates.json）' : (quick ? '内置快速补列' : (step ? '自定义规则' : '数据集字段')))
        const dimSummary = std
          ? (std.kind === 'text' ? (std.logic || '—') : stdRuleText(std))
          : (localT ? (localT.description || '—') : (quick ? ((CALC_META[metaFor] && CALC_META[metaFor].desc) || quick.hint || '—') : (step ? (step.op || '—') : '—')))
        const dimRulesJson = (!std && localT && Array.isArray(localT.steps))
          ? JSON.stringify(localT.steps, null, 2)
          : (!std && step ? JSON.stringify(step, null, 2) : (!std && quick && quick.params ? JSON.stringify(quick.params, null, 2) : ''))
        const dimRulesNode = std
          ? (std.kind === 'text'
              ? (std.logic ? h('div', { style: { fontSize: 11, whiteSpace: 'pre-wrap', background: '#f7f8fb', padding: 8, borderRadius: 8, fontFamily: 'Consolas, monospace' } }, std.logic) : null)
              : h('div', { style: { paddingTop: 4 } }, stdRuleReadonly(std)))
          : (dimRulesJson
              ? h('div', { style: { fontSize: 11, whiteSpace: 'pre-wrap', background: '#f7f8fb', padding: 8, borderRadius: 8, fontFamily: 'Consolas, monospace', maxHeight: 160, overflow: 'auto' } }, dimRulesJson)
              : null)
        const shareExtra = std
          ? h('button', { className: 'pos-btn', onClick: () => openStdShare(std) }, '分享')
          : (localT ? h('button', { className: 'pos-btn', onClick: () => openTmplShare(localT) }, '分享') : null)
        const stdEditing = Boolean(stdTarget && stdEdit && stdEdit.id === stdTarget.id)
        const stdDraftView = stdTarget ? (stdEditing ? stdEdit.draft : stdTarget) : null
        const descValue = stdTarget ? ((stdDraftView && stdDraftView.content) || '') : ((localT && localTplDraft) ? localTplDraft.desc : metaDraft.desc)
        const formulaValue = stdTarget ? (stdTarget.kind === 'text' ? ((stdDraftView && stdDraftView.logic) || '') : stdRuleText(stdDraftView)) : ((localT && localTplDraft) ? localTplDraft.formula : metaDraft.formula)
        return h(Modal, { title: '字段释义 · ' + metaFor, onClose: () => { setMetaFor(''); setMetaStdId(''); if (stdEdit) setStdEdit(null); setLocalTplDraft(null) }, maxWidth: 720, headExtra: shareExtra },
          h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 8 } },
            field
              ? ('类型：' + (field.type === 'number' ? '数值' : field.type) + (field.unit ? ' · 单位：' + field.unit : ''))
              : (stdTarget
                  ? ('字段标准：' + stdKindLabel(stdTarget.kind) + (stdTarget.tag ? ' · 标签：' + stdTarget.tag : ''))
                  : '这一列还没生成：先点名称算出来，再保存释义')),
          h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 4 } }, '一句话释义'),
          h('textarea', {
            className: 'pos-input', style: { width: '100%', height: 60, padding: 8 },
            placeholder: '例如：均价线 = 当日累计成交额 ÷ 累计成交量，每天开盘重置',
            value: descValue,
            readOnly: Boolean(stdTarget && !stdEditing),
            onChange: (e) => {
              if (stdTarget) {
                if (stdEdit && stdEdit.id === stdTarget.id) setStdEdit({ id: stdTarget.id, draft: Object.assign({}, stdEdit.draft, { content: e.target.value }) })
                return
              }
              if (localT && localTplDraft) setLocalTplDraft(Object.assign({}, localTplDraft, { desc: e.target.value }))
              else setMetaDraft(Object.assign({}, metaDraft, { desc: e.target.value }))
            }
          }),
          h('div', { style: { fontSize: 12, fontWeight: 600, margin: '8px 0 4px' } }, '公式 / 参数'),
          h('textarea', {
            className: 'pos-input', style: { width: '100%', height: 60, padding: 8 },
            value: formulaValue,
            readOnly: Boolean(stdTarget && (stdTarget.kind !== 'text' || !stdEditing)),
            onChange: (e) => {
              if (stdTarget) {
                if (stdTarget.kind === 'text' && stdEdit && stdEdit.id === stdTarget.id) setStdEdit({ id: stdTarget.id, draft: Object.assign({}, stdEdit.draft, { logic: e.target.value }) })
                return
              }
              if (localT && localTplDraft) setLocalTplDraft(Object.assign({}, localTplDraft, { formula: e.target.value }))
              else setMetaDraft(Object.assign({}, metaDraft, { formula: e.target.value }))
            }
          }),
          stdTarget && stdTarget.kind !== 'text'
            ? h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 2 } }, '分档 / 组合的结构化规则改在下面的「字段维度」里（输入输出 / 阈值 / 组合）。')
            : null,
          calcParams.op === 'pullback'
            ? h('div', { style: { border: '1px solid #eef1f6', borderRadius: 8, padding: 8, marginTop: 8 } },
                h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 6 } }, '加工参数（改完点「应用并重算」）'),
                h('div', { style: { display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 } },
                  h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                    h('span', { className: 'pos-muted' }, '走低根数'),
                    h('input', { className: 'pos-input num', style: { width: 60 }, type: 'number', min: 1, max: 10, value: calcParams.above,
                      onChange: (e) => setCalcParams(Object.assign({}, calcParams, { above: e.target.value })) })),
                  h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                    h('span', { className: 'pos-muted' }, '贴近度'),
                    h('input', { className: 'pos-input num', style: { width: 70 }, type: 'number', step: '0.1', min: 0.1, max: 5, value: (Number(calcParams.band) * 100).toFixed(2),
                      onChange: (e) => setCalcParams(Object.assign({}, calcParams, { band: String((Number(e.target.value) || 0) / 100) })) }),
                    h('span', { className: 'pos-muted' }, '%')),
                  h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                    h('span', { className: 'pos-muted' }, '破线下穿'),
                    h('input', { className: 'pos-input num', style: { width: 70 }, type: 'number', step: '0.1', min: 0, max: 10, value: (Number(calcParams.pierce || 0) * 100).toFixed(2),
                      onChange: (e) => setCalcParams(Object.assign({}, calcParams, { pierce: String((Number(e.target.value) || 0) / 100) })) }),
                    h('span', { className: 'pos-muted' }, '%')),
                  h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '走低根数=前面几根收盘在均价线上方且依次走低；贴近度=最低价离均价线的容差；破线下穿=允许最低跌破均价线多少（>0 时启用第二种信号：破线收回+收阳）')),
                h('div', { style: { marginTop: 6 } },
                  h('button', { className: 'pos-mini primary', onClick: saveCalcParams }, '应用并重算')))
            : null,
          calcParams.op === 'rsirecover'
            ? h('div', { style: { border: '1px solid #eef1f6', borderRadius: 8, padding: 8, marginTop: 8 } },
                h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 6 } }, '加工参数（改完点「应用并重算」）'),
                h('div', { style: { display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 } },
                  h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                    h('span', { className: 'pos-muted' }, (step && step.rsi) || 'RSI6'),
                    h('input', { className: 'pos-input num', style: { width: 60 }, type: 'number', step: '0.1', value: calcParams.lowBound,
                      onChange: (e) => setCalcParams(Object.assign({}, calcParams, { lowBound: e.target.value })) }),
                    h('span', { className: 'pos-muted' }, '跌破')),
                  h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                    h('span', { className: 'pos-muted' }, '随后'),
                    h('input', { className: 'pos-input num', style: { width: 60 }, type: 'number', step: '0.1', value: calcParams.highBound,
                      onChange: (e) => setCalcParams(Object.assign({}, calcParams, { highBound: e.target.value })) }),
                    h('span', { className: 'pos-muted' }, '以上')),
                  h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                    h('span', { className: 'pos-muted' }, '连续'),
                    h('input', { className: 'pos-input num', style: { width: 50 }, type: 'number', min: 1, max: 10, value: calcParams.confirm,
                      onChange: (e) => setCalcParams(Object.assign({}, calcParams, { confirm: e.target.value })) }),
                    h('span', { className: 'pos-muted' }, '根')),
                  h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                    h('span', { className: 'pos-muted' }, (step && step.trend) || '均价线'),
                    h('select', { className: 'pos-select', value: calcParams.trendMode, onChange: (e) => setCalcParams(Object.assign({}, calcParams, { trendMode: e.target.value })) },
                      h('option', { value: 'each' }, '一根比一根高'),
                      h('option', { value: 'net' }, '只看首尾（末根 > 首根）')))),
                h('div', { style: { marginTop: 6 } },
                  h('button', { className: 'pos-mini primary', onClick: saveCalcParams }, '应用并重算')))
            : null,
          ...(std
            ? [h('div', { style: { marginTop: 8 } },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 } },
                  h('div', { style: { fontSize: 12, fontWeight: 600 } }, '字段维度（字段标准，可直接改）'),
                  (stdEdit && stdEdit.id === std.id)
                    ? h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '编辑中，改完点下面的「保存」')
                    : h('button', {
                        className: 'pos-mini', style: { marginLeft: 'auto' },
                        onClick: () => setStdEdit({ id: std.id, draft: JSON.parse(JSON.stringify(std)) })
                      }, '编辑')),
                stdDetail(std))]
            : localT && localTplDraft
              ? [h('div', { style: { marginTop: 8 } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 } },
                    h('div', { style: { fontSize: 12, fontWeight: 600 } }, '字段维度（本机模板，可直接改）'),
                    h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '保存在 local-templates.json'),
                    h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: saveLocalTemplateMeta }, '保存本机模板')),
                  stdDetailRow('类型', '本机模板'),
                  stdDetailRow('标签', h('input', { className: 'pos-input', style: { width: 220 }, value: localTplDraft.tag || '', onChange: (e) => setLocalTplDraft(Object.assign({}, localTplDraft, { tag: e.target.value })) })),
                  stdDetailRow('版本', h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                    h('input', { className: 'pos-input', type: 'number', style: { width: 70 }, value: localTplDraft.version, onChange: (e) => setLocalTplDraft(Object.assign({}, localTplDraft, { version: e.target.value })) }),
                    h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '生效'),
                    h('input', { className: 'pos-input', type: 'date', value: localTplDraft.effectiveFrom || '', onChange: (e) => setLocalTplDraft(Object.assign({}, localTplDraft, { effectiveFrom: e.target.value })) }))),
                  stdDetailRow('被引用', '—'),
                  stdDetailRow('规则来源', h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
                    h('select', { className: 'pos-select', value: localTplDraft.source.mode || 'manual', onChange: (e) => setLocalTplDraft(Object.assign({}, localTplDraft, { source: Object.assign({}, localTplDraft.source, { mode: e.target.value }) })) },
                      STD_SOURCES.map((s2) => h('option', { key: s2.key, value: s2.key }, s2.label))),
                    h('input', { className: 'pos-input', style: { width: 220 }, placeholder: '来源备注（网址/文件/谁给的）', value: localTplDraft.source.note || '', onChange: (e) => setLocalTplDraft(Object.assign({}, localTplDraft, { source: Object.assign({}, localTplDraft.source, { note: e.target.value }) })) }))),
                  stdDetailRow('最近更新', localTplDraft.source.updatedAt ? fmtLocal(localTplDraft.source.updatedAt) : '—'),
                  stdDetailRow('输入字段', (dimInputs || []).length
                    ? dimInputs.map((n) => h('span', { key: n, className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4 } }, n))
                    : '—'),
                  stdDetailRow('输出字段', (dimOutputs || []).length
                    ? dimOutputs.map((n) => h('span', { key: n, className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4 } }, n))
                    : '—'),
                  stdDetailRow('规则摘要', h('textarea', { className: 'pos-input', style: { width: '100%', height: 52, padding: 6 }, value: localTplDraft.description || '', onChange: (e) => setLocalTplDraft(Object.assign({}, localTplDraft, { description: e.target.value })) })),
                  stdDetailRow('规则明细', h('textarea', { className: 'pos-input', style: { width: '100%', height: 120, padding: 8, fontFamily: 'Consolas, monospace' }, value: localTplDraft.stepsText || '', onChange: (e) => setLocalTplDraft(Object.assign({}, localTplDraft, { stepsText: e.target.value })) })),
                  stdDetailRow('内容说明', h('textarea', { className: 'pos-input', style: { width: '100%', height: 52, padding: 6 }, value: localTplDraft.content || '', onChange: (e) => setLocalTplDraft(Object.assign({}, localTplDraft, { content: e.target.value })) })),
                  stdDetailRow('备注', h('input', { className: 'pos-input', style: { width: '100%' }, value: localTplDraft.note || '', onChange: (e) => setLocalTplDraft(Object.assign({}, localTplDraft, { note: e.target.value })) })))]
              : [          h('div', { style: { fontSize: 12, fontWeight: 600, margin: '8px 0 4px' } }, '字段维度'),
          h('div', { style: { borderTop: '1px solid #eef1f6' } },
            stdDetailRow('类型', dimKind),
            stdDetailRow('标签', dimTag),
            stdDetailRow('版本', dimVersion),
            stdDetailRow('被引用', dimRefs),
            stdDetailRow('规则来源', dimSource),
            stdDetailRow('最近更新', dimUpdated),
            stdDetailRow('输入字段', (dimInputs || []).length
              ? dimInputs.map((n) => h('span', { key: n, className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4 } }, n))
              : '—'),
            stdDetailRow('输出字段', (dimOutputs || []).length
              ? dimOutputs.map((n) => h('span', { key: n, className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4 } }, n))
              : '—'),
            stdDetailRow('规则摘要', dimSummary || '—')),
          dimRulesNode
            ? h('div', { style: { marginTop: 6 } },
                h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 4 } }, '规则明细（只读）'),
                dimRulesNode)
            : null]),
          h('div', { style: { fontSize: 12, fontWeight: 600, margin: '8px 0 4px' } }, '调整记录'),
          stdTarget
            ? ((stdTarget.versionHistory || []).length
                ? h('div', { style: { maxHeight: 140, overflow: 'auto' } },
                    stdTarget.versionHistory.slice().reverse().map((v2, i) => h('div', {
                      key: i, style: { fontSize: 11, color: '#667085', lineHeight: 1.7, whiteSpace: 'pre-wrap' }
                    }, 'v' + v2.version + (v2.effectiveFrom ? ' · 生效 ' + v2.effectiveFrom : '') + (v2.changedAt ? ' · ' + fmtLocal(v2.changedAt) : ''))))
                : h('div', { className: 'pos-muted', style: { fontSize: 11 } }, '还没有调整记录'))
            : (history.length
                ? h('div', { style: { maxHeight: 140, overflow: 'auto' } },
                    history.slice().reverse().map((rec, i) => h('div', {
                      key: i, style: { fontSize: 11, color: '#667085', lineHeight: 1.7, whiteSpace: 'pre-wrap' }
                    }, fmtLocal(rec.at) + ' · ' + rec.text)))
                : h('div', { className: 'pos-muted', style: { fontSize: 11 } }, '还没有调整记录（改释义/公式会自动记一条）')),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
            h('button', { className: 'pos-btn', onClick: () => { setMetaFor(''); setMetaStdId(''); if (stdEdit) setStdEdit(null); setLocalTplDraft(null) } }, '关闭'),
            field ? h('button', { className: 'pos-btn primary', onClick: saveMeta }, '保存释义') : null))
      }


      // 字段标准列表（在 ③ 本地字段里渲染；原来 ⑤ 的内容）

      const renderFieldAiModal = () => {
        if (!fieldAiOpen || !rulesFor) return null
        const d = fieldAiDraft
        return h(Modal, { title: '新建字段（AI）', onClose: closeFieldAi, maxWidth: 760 },
          h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 8, lineHeight: 1.7 } },
            '现在只是讨论，AI 不会直接改数据；点「保存字段」才会存下来。当前表：' + rulesFor.name),
          h('div', { style: { maxHeight: 240, overflow: 'auto', border: '1px solid #eef1f6', borderRadius: 8, padding: 8, background: '#fbfcfd' } },
            fieldAiMsgs.map((m, i) => h('div', {
              key: i,
              style: { fontSize: 12, lineHeight: 1.7, whiteSpace: 'pre-wrap', marginBottom: 6, color: m.role === 'user' ? '#175cd3' : '#344054', fontWeight: m.role === 'user' ? 600 : 400 }
            }, (m.role === 'user' ? '你：' : 'AI：') + m.text))),
          d ? h('div', { className: 'pos-card', style: { padding: 10, marginTop: 8 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('strong', null, d.name),
              h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10 } }, stdKindLabel(d.kind)),
              d.tag ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 11 } }, d.tag) : null,
              h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '输出：' + (((d.outputs || []).map((o) => o.label).join(' / ')) || d.output || '—'))),
            (d.content || d.logic) ? h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 4, whiteSpace: 'pre-wrap' } }, d.content || d.logic) : null,
            h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 4 } }, '输入：' + (((d.inputs || []).map((i) => (i.label || i.key) + (i.type === 'standard' ? '（引用字段）' : '')).join('、')) || '—')),
            d.kind === 'text' ? h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 4 } }, '文本字段只做定义/说明，不能像 振幅档 那样按行算进表。') : null,
            fieldAiEdit
              ? h('div', { style: { marginTop: 6 } },
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 160, padding: 8, fontFamily: 'Consolas, monospace' }, value: fieldAiEditText, onChange: (e) => setFieldAiEditText(e.target.value) }),
                  h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 } },
                    h('button', { className: 'pos-mini', onClick: () => setFieldAiEdit(false) }, '取消'),
                    h('button', { className: 'pos-mini', onClick: applyFieldAiEdit }, '应用修改')))
              : null,
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' } },
              h('button', { className: 'pos-mini', onClick: () => { setFieldAiEdit(!fieldAiEdit); setFieldAiEditText(JSON.stringify(d, null, 2)) } }, fieldAiEdit ? '收起手动编辑' : '手动编辑'),
              d.kind !== 'text' ? h('button', { className: 'pos-mini', disabled: fieldAiBusy, onClick: previewFieldAi }, '试算') : null,
              h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, disabled: fieldAiBusy, onClick: saveFieldAi }, '保存字段')))
            : null,
          fieldAiWarning ? h('div', { style: { fontSize: 12, color: '#b42318', marginTop: 6 } }, '草稿校验：' + fieldAiWarning) : null,
          fieldAiPreview ? (fieldAiPreview.ok
            ? h('div', { style: { marginTop: 8, fontSize: 12, background: '#f8fafc', border: '1px solid #eef1f6', borderRadius: 8, padding: 8 } },
                h('div', null, '试算：' + fieldAiPreview.rows + ' 行，算出 ' + fieldAiPreview.computed + ' 行' + (fieldAiPreview.counts && Object.keys(fieldAiPreview.counts).length ? '（' + Object.keys(fieldAiPreview.counts).map((k) => k + ' ' + fieldAiPreview.counts[k]).join('，') + '）' : '')),
                (fieldAiPreview.samples || []).map((sm, i) => h('div', { key: i, style: { fontSize: 11, color: '#667085', marginTop: 2 } }, (sm.date || '') + ' · ' + JSON.stringify(sm.result))))
            : h('div', { style: { fontSize: 12, color: '#b42318', marginTop: 8 } }, '试算失败：' + (fieldAiPreview.message || '未知错误'))) : null,
          h('div', { style: { display: 'flex', gap: 8, marginTop: 10, alignItems: 'flex-end' } },
            h('textarea', { className: 'pos-input', style: { flex: 1, height: 56, padding: 8 }, placeholder: '说需求，例如：量比按行业分档成低/中/高；阈值改低一点…', value: fieldAiInput, onChange: (e) => setFieldAiInput(e.target.value) }),
            h('button', { className: 'pos-btn primary', disabled: fieldAiBusy, onClick: sendFieldAi }, fieldAiBusy ? 'AI 思考中…' : '发送')),
          h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 6 } }, '手动编辑可直接改字段定义（JSON），改完点「应用修改」再保存。'))
      }

      const renderFieldShareModal = () => {
        if (!fieldShareOpen) return null
        return h(Modal, { title: '分享字段：' + (fieldShareDoc.name || ''), onClose: () => setFieldShareOpen(false), maxWidth: 760 },
          h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 6, lineHeight: 1.7 } },
            '这是一份完整文档：说明 + 可导入的 JSON。对方在 ③ 本地字段 点「导入字段规则」即可使用；文件存哪都行（下载/桌面/聊天文件都可以）。'),
          h('textarea', { className: 'pos-input', readOnly: true, style: { width: '100%', height: 340, padding: 8, fontFamily: 'Consolas, monospace', fontSize: 11, whiteSpace: 'pre', overflow: 'auto' }, value: fieldShareDoc.text || '' }),
          h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 10 } },
            h('button', { className: 'pos-btn', onClick: () => setFieldShareOpen(false) }, '完成'),
            h('button', { className: 'pos-btn', onClick: copyShareDoc }, '复制内容'),
            h('button', { className: 'pos-btn primary', onClick: downloadShareDoc }, '下载文档')))
      }
      const renderFieldImportModal = () => {
        if (!fieldImportOpen) return null
        let preview = null
        let previewErr = ''
        try { if (String(fieldImportText || '').trim()) preview = parseFieldPackageText(fieldImportText) } catch (err) { previewErr = String((err && err.message) || err) }
        const stdNames = preview && Array.isArray(preview.standards) ? preview.standards.map((x) => x && (x.name || x.id)).filter(Boolean) : []
        const tplNames = preview && Array.isArray(preview.localTemplates) ? preview.localTemplates.map((x) => x && x.name).filter(Boolean) : []
        const existing = stdNames.filter((n) => (standards || []).some((x) => x.name === n || x.id === n))
        return h(Modal, { title: '导入字段规则', onClose: closeFieldImport, maxWidth: 720 },
          h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 8, lineHeight: 1.7 } },
            '选一个字段分享文档（.md / .json）或直接粘贴内容；文件放哪都行，不用挪位置。同 id / 同名的已有字段会被覆盖。'),
          h('input', {
            type: 'file', accept: '.md,.markdown,.json,.txt',
            onChange: async (e) => {
              const f = e && e.target && e.target.files && e.target.files[0]
              if (!f) return
              try { const text = await f.text(); setFieldImportText(text) } catch (err) { showToast('读取文件失败，请直接粘贴内容') }
            }
          }),
          h('textarea', { className: 'pos-input', style: { width: '100%', height: 200, padding: 8, marginTop: 8, fontFamily: 'Consolas, monospace', fontSize: 11 }, placeholder: '也可以把分享文档内容粘到这里', value: fieldImportText, onChange: (e) => setFieldImportText(e.target.value) }),
          preview
            ? h('div', { style: { marginTop: 8, fontSize: 12, lineHeight: 1.7 } },
                h('div', null, '将导入：' + ([stdNames.length ? '字段标准 ' + stdNames.join('、') : null, tplNames.length ? '本机模板 ' + tplNames.join('、') : null].filter(Boolean).join('；') || '（没有内容）')),
                existing.length ? h('div', { style: { color: '#b42318', fontSize: 11 } }, '已存在会被覆盖：' + existing.join('、')) : null)
            : (previewErr ? h('div', { style: { marginTop: 8, fontSize: 11, color: '#b42318' } }, previewErr) : null),
          h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 10 } },
            h('button', { className: 'pos-btn', onClick: closeFieldImport }, '取消'),
            h('button', { className: 'pos-btn primary', disabled: fieldImportBusy || !preview, onClick: doFieldImport }, fieldImportBusy ? '导入中…' : '导入')))
      }

      // 策略卡列表/编辑器（原「策略卡」子页签，现合并到回测页上半部分）
      const renderCardsSection = () => (h('div', { className: 'pos-bt-cards' },
                h('div', { className: 'pos-action-filter' },
                  h('button', {
                    className: 'pos-mini' + (cardFilter === '' ? ' on' : ''),
                    onClick: () => setCardFilter('')
                  }, '全部 ' + cards.length),
                  CARD_TYPE_FILTERS.map((a) => h('button', {
                    key: a.key,
                    className: 'pos-mini' + (cardFilter === a.key ? ' on' : ''),
                    style: cardFilter === a.key ? null : { color: a.color },
                    onClick: () => setCardFilter(cardFilter === a.key ? '' : a.key)
                  }, a.label + ' ' + (actionCounts[a.key] || 0))),
                  h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: newCard }, '+ 新建策略卡')),
                cardDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('div', { style: { display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' } },
                    h('strong', { style: { fontSize: 12, whiteSpace: 'nowrap' } }, '标题'),
                    cardHelpIcon('策略卡填写说明'),
                    h('input', { className: 'pos-input', style: { flex: 1 }, placeholder: '策略名称，如：无量反抽卖出', value: cardDraft.name, onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { name: e.target.value })) })),
                  checkRow('适用主力类型', MAIN_TYPE_OPTIONS, cardDraft.mainTypes || (cardDraft.mainType ? [cardDraft.mainType] : []), (v) => setCardDraft(Object.assign({}, cardDraft, { mainTypes: toggleInList(cardDraft.mainTypes || (cardDraft.mainType ? [cardDraft.mainType] : []), v) }))),
                  h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' } },
                    h('strong', { style: { fontSize: 12, whiteSpace: 'nowrap', minWidth: 92 } }, '适用时间周期'),
                    h('select', {
                      className: 'pos-select', style: { width: 110 },
                      value: cardDraft.timeType || '',
                      onChange: (e) => setCardDraft(Object.assign({}, cardDraft, { timeType: e.target.value }))
                    },
                    h('option', { value: '' }, '不限'),
                    TIME_PERIOD_OPTIONS.map((v) => h('option', { key: v, value: v }, v))),
                    h('strong', { style: { fontSize: 12, whiteSpace: 'nowrap' } }, '适用时间类别'),
                    TIME_SLOT_OPTIONS.map((v) => h('label', {
                      key: v, style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer' }
                    },
                      h('input', {
                        type: 'checkbox', checked: (cardDraft.timeSlots || []).includes(v),
                        onChange: () => setCardDraft(Object.assign({}, cardDraft, { timeSlots: toggleTimeSlot(cardDraft.timeSlots || [], v) }))
                      }),
                      h('span', null, v)))),
                  ruleEditorSections(cardDraft, setCardDraft),
                  h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                    h('button', { className: 'pos-btn', onClick: () => setCardDraft(null) }, '取消'),
                    h('button', { className: 'pos-btn primary', onClick: saveCard }, '保存')))
                  : null,
                cards.length === 0 && !cardDraft
                  ? h('div', { className: 'pos-empty' }, '还没有策略卡')
                  : shownCards.length === 0
                    ? h('div', { className: 'pos-empty' }, '这个状态下还没有策略卡')
                    : h('div', { className: 'pos-card', style: { padding: 8 } },
                        h('div', { className: 'pos-table-wrap' },
                          h('table', { className: 'pos-table pos-table-preview' },
                            h('thead', null, h('tr', null, ['名称', '类型', '入场', '出场', '兜底', '过滤', '回测验证', '回测胜率', '回测盈亏比', '交易验证', '交易胜率', '交易盈亏比', '操作']
                              .map((t, k) => h('th', { key: k, title: CARD_METRIC_TIPS[t] || undefined }, t)))),
                            h('tbody', null, shownCards.map((card) => {
                              const stats = cardStats(card, logs)
                              const btStats = backtestCardStats(card, btRuns)
                              const label = cardTypeLabel(card)
                              const entryCount = cardEntryGroups(card).reduce((n, g) => n + scenarioCondCount(g), 0)
                              const exitCount = cardExitGroups(card).reduce((n, g) => n + scenarioCondCount(g), 0)
                              const open = cardOpen === card.id
                              const condText = (c) => {
                                const lagText = (n) => (Number(n) > 0 ? '前' + Number(n) + '根' : '')
                                const unit = !c.refField
                                  ? (c.valueUnit !== undefined && c.valueUnit !== null ? c.valueUnit : condDefaultUnit(c.field))
                                  : ''
                                const right = c.calcExpr
                                  ? '计算类（' + c.calcExpr + '）'
                                  : (c.refField
                                      ? lagText(c.refOffset) + c.refField + ' × ' + (c.refFactor === undefined || c.refFactor === null ? 1 : c.refFactor)
                                      : ((String(c.value === undefined || c.value === null ? '' : c.value) || '—') + (unit && String(c.value === undefined || c.value === null ? '' : c.value).trim() !== '' ? unit : '')))
                                return lagText(c.fieldOffset) + (c.field || '—') + ' ' + (c.op || '') + ' ' + right + (c.enabled === false ? '（不应用）' : '')
                              }
                              const condLines = (list) => (list && list.length ? list.map(condText).join('；') : '无')
                              const stepText = (s) => (Number(s.offset) === 0 ? '锚点（+0根，' : '锚点后+' + s.offset + '根（') + (s.logic === 'or' ? '或' : '且') + '）：' + (s.conditions || []).map(condText).join(s.logic === 'or' ? ' 或 ' : ' 且 ')
                              const scenarioText = (g) => {
                                const steps = scenarioStepsOf(g)
                                return steps ? steps.map(stepText).join('；') : (g.conditions || []).map(condText).join(g.logic === 'or' ? ' 或 ' : ' 且 ')
                              }
                              const mainRow = h('tr', {
                                key: card.id,
                                style: { cursor: 'pointer' },
                                title: '双击直接编辑；单击展开/收起当前设置（只读）',
                                onClick: (e) => {
                                  if (cardClickTimer.current) { clearTimeout(cardClickTimer.current); cardClickTimer.current = null }
                                  if (e && e.target && e.target.closest && e.target.closest('button, input, select, a')) return
                                  if (e && e.detail >= 2) { editCard(card); return }
                                  const nextOpen = open ? '' : card.id
                                  cardClickTimer.current = setTimeout(() => {
                                    cardClickTimer.current = null
                                    setCardOpen(nextOpen)
                                  }, 450)
                                },
                                onDoubleClick: (e) => {
                                  if (e && e.target && e.target.closest && e.target.closest('button, input, select, a')) return
                                  editCard(card)
                                }
                              },
                                h('td', { style: { fontWeight: 600 } }, card.name,
                                  h('span', { className: 'pos-muted', style: { fontSize: 11, marginLeft: 4 } }, open ? '▾' : '▸')),
                                h('td', null, h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10 } }, label)),
                                h('td', null, String(entryCount)),
                                h('td', null, String(exitCount)),
                                h('td', null, String((card.stopConditions || []).length)),
                                h('td', null, String((card.filters || []).length)),
                                h('td', null, btStats.refs + ' 次' + (btStats.samples ? '（' + btStats.samples + ' 笔）' : '')),
                                h('td', null, btStats.winRate === null
                                  ? '—'
                                  : (btStats.winRate * 100).toFixed(1) + '%（' + btStats.wins + '/' + btStats.samples + '）'),
                                h('td', null, btStats.payoff === null ? '—' : btStats.payoff.toFixed(2)),
                                h('td', null, stats.refs + ' 次' + (stats.lastDate ? ' · 最近 ' + stats.lastDate : '')),
                                h('td', null, stats.winrate === null
                                  ? '—'
                                  : stats.winrate + '%（' + stats.wins + '/' + stats.refs + '）' + (stats.plannedRate === null ? '' : ' · 按计划 ' + stats.plannedRate + '%')),
                                h('td', null, stats.avgRatio),
                                h('td', null,
                                  h('button', { className: 'pos-link', onClick: () => editCard(card) }, '编辑'),
                                  h('button', { className: 'pos-link danger', style: { marginLeft: 8 }, onClick: async () => {
                                    if (confirmKey !== 'card-' + card.id) { setConfirmKey('card-' + card.id); return }
                                    setConfirmKey('')
                                    await act('deleteCard', { id: card.id, keepLogs: true })
                                  } }, confirmKey === 'card-' + card.id ? '确认删除' : '删除')))
                              if (!open) return mainRow
                              const kv = [
                                ['类型', label],
                                ['适用主力类型', (card.mainTypes && card.mainTypes.length ? card.mainTypes : (card.mainType ? [card.mainType] : [])).join('、') || '不限'],
                                ['适用时间周期', card.timeType || '不限'],
                                ['适用时间类别', (card.timeSlots || []).join('、') || '不限'],
                                ['当日清仓', card.noOvernight ? '是（不留隔夜）' : '否'],
                                ...cardEntryGroups(card).filter((g) => scenarioCondCount(g) > 0)
                                  .map((g, gi) => ['入场情景 ' + (gi + 1) + '（' + (scenarioStepsOf(g) ? '时序' : (g.logic === 'or' ? '或' : '且')) + '）', scenarioText(g)]),
                                ...cardExitGroups(card).filter((g) => scenarioCondCount(g) > 0)
                                  .map((g, gi) => ['出场情景 ' + (gi + 1) + '（' + (scenarioStepsOf(g) ? '时序' : (g.logic === 'or' ? '或' : '且')) + '）', scenarioText(g)]),
                                ['兜底条件（' + ((card.stopConditions || []).length) + '）', condLines(card.stopConditions)],
                                ['过滤条件（' + ((card.filters || []).length) + '）', condLines(card.filters)]
                              ]
                              const detailRow = h('tr', { key: card.id + '-detail' },
                                h('td', { colSpan: 13, style: { background: '#f8fafc', padding: '6px 10px' } },
                                  h('div', { style: { fontSize: 12, lineHeight: 1.9 } },
                                    h('div', { className: 'pos-muted', style: { marginBottom: 2 } }, '当前设置（只读）'),
                                    kv.map(([k, v], i) => h('div', { key: i, style: { display: 'flex', gap: 10 } },
                                      h('span', { className: 'pos-muted', style: { minWidth: 110, flex: 'none' } }, k),
                                      h('span', null, v))))))
                              return [mainRow, detailRow]
                            })))))))

      return h('div', { className: 'pos-root' + (view === 'backtest' ? ' pos-theory-bt-root' : '') },
        h('style', null, CSS),
        toast ? h('div', { className: 'pos-toast' }, toast) : null,
        rulesFor ? renderRulesModal() : null,
        btFeeOpen ? h(Modal, {
          title: '费用',
          onClose: () => setBtFeeOpen(false),
          maxWidth: 640
        },
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
            h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '券商名称'),
            h('input', {
              className: 'pos-input', style: { width: 200 }, placeholder: '券商名称（记录用）',
              title: '券商名称只记录在回测里；费率以右侧为准',
              value: btFeeModel.brokerName || '', onChange: (e) => patchFeeModel({ brokerName: e.target.value })
            })),
          h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 } },
            feeRateField('佣金率', 'commissionPct', '买卖双边佣金率；费率以 % 填'),
            feeRateField('印花税(买)', 'stampBuyPct', '买入印花税率；A股通常 0，港股通常 0.1'),
            feeRateField('印花税(卖)', 'stampSellPct', '卖出印花税率；A股通常 0.05，港股通常 0.1'),
            feeRateField('过户费', 'transferPct', '买卖双边过户费率'),
            feeRateField('其他费率', 'otherPct', '买卖双边其他费率（如港股交易费/征费/结算费）')),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 } },
            h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '滑点'),
            h('input', {
              className: 'pos-input', type: 'number', step: '0.001', style: { width: 90 }, title: '每次买/卖各让 0.001 元/股（一个最小变动价位）',
              value: btSlip, onChange: (e) => setBtSlip(e.target.value)
            }),
            h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '元/股')),
          h('div', { className: 'pos-muted', style: { fontSize: 12, marginTop: 12 } },
            '费率按股票类型自动带入，可修改；最低佣金未计（回测没有单笔金额）。股票类型在回测表单「下一根开盘买入」后面切换。'),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 14 } },
            h('button', { className: 'pos-btn primary', onClick: () => setBtFeeOpen(false) }, '完成'))
        ) : null,
        cardHelpOpen ? h(Modal, {
          title: '策略卡填写说明',
          onClose: () => setCardHelpOpen(false),
          maxWidth: 760
        },
          CARD_EDITOR_HELP.map((t, i) => h('div', { key: i, style: { fontSize: 13, lineHeight: 1.85, marginBottom: 10, color: '#344054' } }, t)),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 8 } },
            h('button', { className: 'pos-btn primary', onClick: () => setCardHelpOpen(false) }, '知道了'))
        ) : null,
        renderMetaModal(),
        renderFieldAiModal(),
        renderFieldShareModal(),
        renderFieldImportModal(),
        renderPosFieldModal(),
        histOpen ? h(Modal, {
          title: histRun
            ? '测算详情'
            : '历史测算' + (btCard ? ' · ' + cardName(btCard) : ''),
          closeLabel: histRun ? '返回列表' : '关闭',
          onClose: () => { if (histRun) { setHistRun(null); setTradeWin(null) } else { setHistOpen(false) } },
          headExtra: histRun
            ? (() => {
                const run = btRuns.find((r) => r.id === histRun)
                return run ? h('button', { className: 'pos-btn', onClick: () => exportRunCsv(run) }, '导出表格（CSV）') : null
              })()
            : null,
          maxWidth: histRun ? 1280 : 1760,
          resizable: true,
          style: histSize ? { width: histSize.width + 'px', height: histSize.height + 'px', maxWidth: 'none', maxHeight: 'none' } : undefined,
          resizeHandle: h('div', {
            className: 'pos-resize-handle',
            title: '拖动右下角调整窗口/表格大小',
            onMouseDown: startHistResize
          }, '◢')
        },
          histRun
            ? (() => {
                const run = btRuns.find((r) => r.id === histRun)
                if (!run) return h('div', { className: 'pos-empty', style: { padding: 16 } }, '这条记录不在了')
                const sum = run.summary || {}
                const expect = sum.expectancy !== undefined ? sum.expectancy : sum.avgReturn
                const entryModeLabel = run.entryMode === 'same' ? '信号当根收盘' : (run.entryMode === 'nextClose' ? '下一根收盘' : '下一根开盘')
                const entrySignalCount = run.mode === 'pair' && sum.entrySignals != null ? Number(sum.entrySignals) : null
                const holdingSkipped = sum.skippedByHolding != null ? Number(sum.skippedByHolding) : null
                const skippedTotal = entrySignalCount != null ? Math.max(0, entrySignalCount - (Number(sum.trades) || 0)) : null
                const otherSkipped = skippedTotal != null && holdingSkipped != null ? Math.max(0, skippedTotal - holdingSkipped) : null
                const groupRuns = run.batchId ? btRuns.filter((r) => r.batchId === run.batchId) : []
                return h('div', null,
                  h('div', { style: { display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 8 } },
                    h('strong', null, run.cardName || '—'),
                    h('span', { className: 'pos-muted' }, run.datasetName || '—'),
                    h('span', { className: 'pos-muted' }, '股票 ' + (run.stockValue || '全部')),
                    h('span', { className: 'pos-muted' }, (run.rangeMode === 'date' ? (run.dateFrom || '…') + '~' + (run.dateTo || '…') : run.rangeMode === 'rows' ? '行 ' + run.rowStart + '~' + run.rowEnd : '全部数据')),
                    h('span', { className: 'pos-muted' }, '持有 ' + (run.holdDays === 0 ? '至清仓' : run.holdDays + ' 根')),
                    h('span', { className: 'pos-muted' }, '成交 ' + entryModeLabel),
                    costLabelOfRun(run) ? h('span', { className: 'pos-muted' }, costLabelOfRun(run)) : null,
                    h('span', { className: 'pos-muted' }, run.direction === 'sell' ? '卖信号' : '买信号'),
                    h('span', { className: 'pos-muted', style: { marginLeft: 'auto' } }, fmtLocal(run.at))),
                  groupRuns.length > 1
                    ? h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 } },
                        h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '组内切换'),
                        groupRuns.slice().sort((a, b) => (Number(a.holdDays) || 0) - (Number(b.holdDays) || 0)).map((r) =>
                          h('button', {
                            key: r.id,
                            type: 'button',
                            className: 'pos-mini',
                            title: '查看这个持有根数的明细',
                            style: r.id === run.id ? { background: '#d6e4f5', borderColor: '#b6cae9', fontWeight: 700 } : undefined,
                            onClick: () => openRunDetail(r.id)
                          }, r.holdDays === 0 ? '至清仓' : r.holdDays + ' 根')))
                    : null,
                  h('div', { style: { display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 10 } },
                    h('span', null, '期望值 ' + (expect != null && Number.isFinite(Number(expect)) ? (Number(expect) * 100).toFixed(2) + '%' : '—')),
                    h('span', { title: '每笔实际成交净收益逐笔复利；不是实际成交×期望值的简单相加' }, '累计净收益率 ' + (sum.cumulativeReturn != null && Number.isFinite(Number(sum.cumulativeReturn)) ? (Number(sum.cumulativeReturn) * 100).toFixed(2) + '%' : '—')),
                    h('span', null, '盈利因子 ' + (sum.profitFactor == null ? (sum.profitFactor === null ? '∞' : '—') : Number(sum.profitFactor).toFixed(2))),
                    h('span', null, '盈亏比 ' + (sum.payoff == null ? '—' : Number(sum.payoff).toFixed(2))),
                    h('span', { title: '所有交易中，单笔持有期最大回撤的最大值；不是整体净值回撤。单笔明细看下方「本笔最大回撤」' }, '最大回撤 ' + (sum.maxDrawdown != null ? (Number(sum.maxDrawdown) * 100).toFixed(2) + '%' : '—')),
                    h('span', { title: CUMULATIVE_DD_TIP, style: { display: 'inline-flex', alignItems: 'center' } },
                      '累计最大回撤 ' + (sum.equityMaxDrawdown != null && Number.isFinite(Number(sum.equityMaxDrawdown)) ? (Number(sum.equityMaxDrawdown) * 100).toFixed(2) + '%' : '—'),
                      metricInfoIcon('累计最大回撤', CUMULATIVE_DD_TIP)),
                    h('span', { className: 'pos-muted' }, '最好 ' + (((sum.best || 0) * 100).toFixed(2)) + '% · 最差 ' + (((sum.worst || 0) * 100).toFixed(2)) + '%'),
                    h('span', { className: 'pos-muted' }, '行数 ' + (sum.rows || 0))),
                  entrySignalCount != null
                    ? h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 8 } },
                        '入场信号 ' + entrySignalCount + ' 次 · 实际成交 ' + ((sum.trades) || 0) + ' 笔' +
                        (holdingSkipped != null ? ' · 因持仓跳过 ' + holdingSkipped + ' 次' : '') +
                        (otherSkipped ? ' · 其他未成交 ' + otherSkipped + ' 次' : ''))
                    : null,
                  run.mode === 'pair'
                    ? null
                    : h('div', { className: 'pos-linked-head', style: { display: 'flex', alignItems: 'center', gap: 10 } },
                        h('span', null, '信号样本（前 50，点「看K线」看信号点）')),
                  (() => {
                    const full = (runFull && runFull.id === run.id) ? runFull : run
                    const rowsList = (run.mode === 'pair' && Array.isArray(full.trades) && full.trades.length)
                      ? full.trades
                      : (full.sample || [])
                    if (!rowsList.length) return h('div', { className: 'pos-muted' }, run.mode === 'pair' ? '这次没有配对交易' : '这次没有信号样本')
                    const comboStats = (() => {
                      if (!rowsList.some((r) => r && (r.entryGroup || r.entryDetail))) return null
                      const map = new Map()
                      for (const r of rowsList) {
                        const ek = r.entryGroup ? '入场情景 ' + r.entryGroup : (r.entryDetail || '入场')
                        let xk = '—'
                        if (r.reason === 'exit') xk = r.exitGroup ? '出场情景 ' + r.exitGroup : '出场'
                        else if (r.reason === 'stop') xk = '兜底'
                        else if (r.reason === 'dayEnd') xk = '当日清仓'
                        else if (r.reason === 'maxHold') xk = '到期'
                        else xk = r.reason || '—'
                        const key = ek + ' → ' + xk
                        const cur = map.get(key) || { key, n: 0, wins: 0, sum: 0 }
                        const ret = Number(r.ret) || 0
                        cur.n += 1
                        cur.sum += ret
                        if (ret > 0) cur.wins += 1
                        map.set(key, cur)
                      }
                      return Array.from(map.values()).sort((a, b) => b.n - a.n)
                    })()
                    const comboBlock = comboStats
                      ? h('div', { style: { marginBottom: 8 } },
                          h('div', { className: 'pos-table-wrap', style: { maxHeight: 140 } },
                            h('table', { className: 'pos-table pos-table-preview' },
                              h('thead', null, h('tr', null, ['入场情景 → 离场', '笔数（实际成交' + ((sum.trades) || 0) + '笔）', '胜率', '平均收益'].map((t, k) => h('th', { key: k }, t)))),
                              h('tbody', null, comboStats.map((c) => h('tr', { key: c.key },
                                h('td', { style: { fontSize: 12 } }, c.key),
                                h('td', null, String(c.n)),
                                h('td', null, ((c.wins / c.n) * 100).toFixed(1) + '%'),
                                h('td', { style: { color: c.sum >= 0 ? '#b42318' : '#047857' } }, ((c.sum / c.n) * 100).toFixed(2) + '%')))))))
                      : null
                    const pairColumns = [
                      { label: '开仓', sort: 'open' }, { label: '开仓价', sort: 'openPrice' },
                      { label: '平仓', sort: 'close' }, { label: '平仓价', sort: 'closePrice' },
                      { label: '持有', sort: 'bars' }, { label: '收益', sort: 'ret' }, { label: '本笔最大回撤', title: '本笔持有期间按所选价格列收盘，从阶段最高到之后最低的最大跌幅' },
                      { label: '入场情景' }, { label: '离场原因' }, { label: 'K线' }
                    ]
                    const sortValue = (row, key) => {
                      if (key === 'open') return String(row.openAt || row.openDate || '')
                      if (key === 'openPrice') return Number(row.openPrice)
                      if (key === 'close') return String(row.closeAt || row.closeDate || '')
                      if (key === 'closePrice') return Number(row.closePrice)
                      if (key === 'bars') return Number(row.bars)
                      if (key === 'ret') return Number(row.ret)
                      return 0
                    }
                    const indexedRows = rowsList.map((row, ri) => ({ row, ri }))
                    const pairRows = tradeSort
                      ? indexedRows.slice().sort((a, b) => {
                          const av = sortValue(a.row, tradeSort.key)
                          const bv = sortValue(b.row, tradeSort.key)
                          let cmp
                          if (typeof av === 'string' || typeof bv === 'string') cmp = String(av).localeCompare(String(bv))
                          else {
                            const an = Number.isFinite(av) ? av : 0
                            const bn = Number.isFinite(bv) ? bv : 0
                            cmp = an - bn
                          }
                          if (tradeSort.dir === 'desc') cmp = -cmp
                          return cmp || a.ri - b.ri
                        })
                      : indexedRows
                    return run.mode === 'pair'
                      ? h('div', null,
                          comboBlock,
                          h('div', { className: 'pos-table-wrap', style: { maxHeight: 360 } },
                          h('table', { className: 'pos-table pos-table-preview', style: { tableLayout: 'fixed', width: '100%' } },
                            h('colgroup', null,
                              ['134px', '68px', '134px', '68px', '52px', '64px', '80px', null, '210px', '48px']
                                .map((w, i) => h('col', { key: i, style: w ? { width: w } : undefined }))),
                            h('thead', null, h('tr', null, pairColumns.map((col, k) => {
                              const active = col.sort && tradeSort && tradeSort.key === col.sort
                              return h('th', { key: k, title: col.title || undefined, style: col.sort ? { cursor: 'pointer', whiteSpace: 'nowrap' } : undefined },
                                col.sort
                                  ? h('button', {
                                      className: 'pos-link',
                                      style: { border: 'none', background: 'transparent', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textDecoration: 'none', whiteSpace: 'nowrap' },
                                      title: '点击按「' + col.label + '」排序（升序 → 降序 → 恢复原顺序）',
                                      onClick: () => toggleTradeSort(col.sort)
                                    }, col.label + (active ? (tradeSort.dir === 'asc' ? ' ▲' : ' ▼') : ' ↕'))
                                  : col.label)
                            }))),
                            h('tbody', null, pairRows.map(({ row, ri }) => h('tr', { key: ri },
                              h('td', null, fmtWhen(row.openAt || row.openDate)),
                              h('td', null, Number(row.openPrice).toFixed(2)),
                              h('td', null, fmtWhen(row.closeAt || row.closeDate)),
                              h('td', null, Number(row.closePrice).toFixed(2)),
                              h('td', null, String(row.bars)),
                              h('td', { style: { color: Number(row.ret) >= 0 ? '#b42318' : '#047857' } }, (Number(row.ret) * 100).toFixed(2) + '%'),
                              h('td', { style: { color: '#475467' } }, row.maxDrawdown === undefined || row.maxDrawdown === null ? '—' : (Number(row.maxDrawdown) * 100).toFixed(2) + '%'),
                              h('td', { style: { fontSize: 12, whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.45 } }, row.entryDetail || (row.entryGroup ? '入场情景 ' + row.entryGroup : '—')),
                              h('td', { style: { fontSize: 12, whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.45 } }, row.reasonDetail || ({ stop: '兜底', exit: '出场条件', dayEnd: '当日清仓', maxHold: '到期' }[row.reason]) || '—'),
                              h('td', null, h('button', { className: 'pos-link', onClick: () => loadTradeWin(run, ri) }, '看K线'))))))))
                      : h('div', { className: 'pos-table-wrap', style: { maxHeight: 360 } },
                          h('table', { className: 'pos-table pos-table-preview' },
                            h('thead', null, h('tr', null, ['时间', '信号价', 'N 根后', '收益', 'K线'].map((t, k) => h('th', { key: k }, t)))),
                            h('tbody', null, rowsList.map((row, ri) => h('tr', { key: ri },
                              h('td', null, fmtWhen(row.at || row.date)),
                              h('td', null, Number(row.price).toFixed(2)),
                              h('td', null, Number(row.next).toFixed(2)),
                              h('td', { style: { color: Number(row.ret) >= 0 ? '#b42318' : '#047857' } }, (Number(row.ret) * 100).toFixed(2) + '%'),
                              h('td', null, h('button', { className: 'pos-link', onClick: () => loadTradeWin(run, ri) }, '看K线')))))))
                  })(),
                  tradeWin ? h(TradeChart, { win: tradeWin, onClose: () => setTradeWin(null) }) : null)
              })()
            : (() => {
                const cardRuns = btCard ? btRuns.filter((r) => r.cardId === btCard) : btRuns
                const batchMap = new Map()
                for (const r of cardRuns) {
                  if (!r.batchId) continue
                  const cur = batchMap.get(r.batchId) || { id: r.batchId, firstAt: r.at || '', count: 0 }
                  if (String(r.at || '') < String(cur.firstAt || '')) cur.firstAt = r.at || ''
                  cur.count += 1
                  batchMap.set(r.batchId, cur)
                }
                const batchList = Array.from(batchMap.values()).sort((a, b) => String(b.firstAt).localeCompare(String(a.firstAt)))
                const hasUngrouped = cardRuns.some((r) => !r.batchId)
                const batchFiltered = histBatchFilter === ''
                  ? cardRuns
                  : (histBatchFilter === '__none__'
                      ? cardRuns.filter((r) => !r.batchId)
                      : cardRuns.filter((r) => r.batchId === histBatchFilter))
                const dataChoices = Array.from(new Set(cardRuns.map((r) => r.datasetName || '—')))
                const dataFiltered = histDataFilter ? batchFiltered.filter((r) => (r.datasetName || '—') === histDataFilter) : batchFiltered
                const holdText = histHoldFilter.trim()
                const holdNum = holdText === '' ? null : Number(holdText)
                const holdFilter = holdNum === null ? null : (Number.isFinite(holdNum) && holdNum >= 0 ? Math.round(holdNum) : NaN)
                const shownRuns = holdFilter === null ? dataFiltered : dataFiltered.filter((r) => {
                  const n = Number(r.holdDays)
                  return Number.isFinite(n) && Math.round(n) === holdFilter
                })
                const holdChoices = Array.from(new Set([0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 480].concat(
                  cardRuns.map((r) => { const n = Number(r.holdDays); return Number.isFinite(n) ? Math.round(n) : 0 })
                ))).sort((a, b) => a - b)
                const historyColumns = ['组 / 时间', '股票', '数据表', '最大持有K线根数', '入场信号', '实际成交', '胜率', '期望值', '累计净收益率', '盈利因子', '盈亏比', '最大回撤', '累计最大回撤', '操作', '过滤', '入场', '出场', '兜底']
                const toggleBatch = (id) => setCollapsedBatches((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.concat([id])))
                const byBatch = new Map()
                for (const r of shownRuns) {
                  if (!r.batchId) continue
                  if (!byBatch.has(r.batchId)) byBatch.set(r.batchId, [])
                  byBatch.get(r.batchId).push(r)
                }
                const emittedBatches = new Set()
                const historyRows = []
                for (const run of shownRuns) {
                  if (!run.batchId) {
                    historyRows.push(btHistoryRow(run, false))
                    continue
                  }
                  if (emittedBatches.has(run.batchId)) continue
                  emittedBatches.add(run.batchId)
                  const members = byBatch.get(run.batchId) || []
                  const allMembers = cardRuns.filter((r) => r.batchId === run.batchId)
                  const groupRuleRun = allMembers.find((m) => ruleSnapshotOfRun(m))
                  const g = batchMap.get(run.batchId)
                  const collapsed = collapsedBatches.includes(run.batchId)
                  const stockLabel = Array.from(new Set(allMembers.map((m) => m.stockValue || '全部'))).join('、')
                  const datasetLabel = Array.from(new Set(allMembers.map((m) => m.datasetName || '—'))).join('、')
                  const groupTimeLabel = fmtBatchTime(g ? g.firstAt : run.at)
                  historyRows.push(h('tr', {
                    key: 'batch-' + run.batchId,
                    style: { background: '#cfdef0', cursor: 'pointer' },
                    title: '点击展开/收起这一组回测',
                    onClick: () => toggleBatch(run.batchId)
                  },
                    h('td', { style: { fontWeight: 700, color: '#1f3b64', background: '#cfdef0' } },
                      (collapsed ? '▸ ' : '▾ ') + groupTimeLabel + '（' + allMembers.length + ' 条）'),
                    h('td', { style: { fontWeight: 700, color: '#1f3b64', background: '#cfdef0' } }, stockLabel || '—'),
                    h('td', { style: { fontWeight: 700, color: '#1f3b64', background: '#cfdef0' } }, datasetLabel || '—'),
                    h('td', { colSpan: historyColumns.length - 8, style: { background: '#cfdef0' } }),
                    h('td', { style: { background: '#cfdef0', whiteSpace: 'nowrap' } },
                      h('button', {
                        className: 'pos-link',
                        onClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); openRunDetail(allMembers[0].id) }
                      }, '查看详情'),
                      h('button', {
                        className: 'pos-link', style: { marginLeft: 8 },
                        title: '把整组参数（含全部持有周期）装回表单，并按相同持有周期重新测算全部',
                        onClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); applyGroupRun(allMembers) }
                      }, '套用参数'),
                      h('button', {
                        className: 'pos-link',
                        style: { marginLeft: 8, color: groupRuleRun ? undefined : '#98a2b3', cursor: groupRuleRun ? 'pointer' : 'not-allowed' },
                        disabled: !groupRuleRun,
                        title: groupRuleRun ? '编辑本组保存的临时策略卡（不修改原策略卡）' : '历史快照未保存，不能编辑',
                        onClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); if (groupRuleRun) openRuleEditor(groupRuleRun) }
                      }, '编辑策略卡'),
                      h('button', {
                        className: 'pos-link', style: { marginLeft: 8 },
                        onClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); exportGroupCsv(allMembers, groupTimeLabel) }
                      }, '导出'),
                      h('button', {
                        className: 'pos-link danger', style: { marginLeft: 8 },
                        onClick: async (e) => {
                          if (e && e.stopPropagation) e.stopPropagation()
                          if (confirmKey !== 'grp-' + run.batchId) { setConfirmKey('grp-' + run.batchId); return }
                          setConfirmKey('')
                          const res = await act('deleteBacktestGroup', { batchId: run.batchId })
                          if (res && res.ok) {
                            if (histBatchFilter === run.batchId) setHistBatchFilter('')
                            setCollapsedBatches((prev) => prev.filter((x) => x !== run.batchId))
                            showToast('已删除该组 ' + allMembers.length + ' 条回测')
                          } else showToast('删除失败：' + ((res && res.error) || '未知错误'))
                        }
                      }, confirmKey === 'grp-' + run.batchId ? '确认删除' : '删除')),
                    h('td', { colSpan: 4, style: { background: '#cfdef0' } })))
                  if (!collapsed) for (const member of members) historyRows.push(btHistoryRow(member, true))
                }
                return h('div', null,
                  h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 } },
                    h('strong', { style: { fontSize: 12, whiteSpace: 'nowrap' } }, '回测组'),
                    h('select', {
                      className: 'pos-select', value: histBatchFilter,
                      title: '按同一次开始测算生成的回测组筛选',
                      onChange: (e) => setHistBatchFilter(e.target.value)
                    },
                      h('option', { value: '' }, '全部组'),
                      batchList.map((g) => h('option', { key: g.id, value: g.id }, fmtBatchTime(g.firstAt) + '（' + g.count + ' 条）')),
                      hasUngrouped ? h('option', { value: '__none__' }, '未分组') : null),
                    h('strong', { style: { fontSize: 12, whiteSpace: 'nowrap' } }, '数据表筛选'),
                    h('select', {
                      className: 'pos-select', value: histDataFilter,
                      title: '按数据表筛选历史回测',
                      onChange: (e) => setHistDataFilter(e.target.value)
                    },
                      h('option', { value: '' }, '全部数据表'),
                      dataChoices.map((name) => h('option', { key: name, value: name }, name))),
                    h('strong', { style: { fontSize: 12, whiteSpace: 'nowrap' } }, '持有根数筛选'),
                    h('input', {
                      className: 'pos-input', style: { width: 220 }, type: 'number', min: 0, step: 1,
                      list: 'pos-history-hold-list', placeholder: '全部；可输入持有根数',
                      title: '按历史测算的持有根数筛选；0 = 至清仓',
                      value: histHoldFilter,
                      onChange: (e) => setHistHoldFilter(e.target.value)
                    }),
                    h('datalist', { id: 'pos-history-hold-list' }, holdChoices.map((n) =>
                      h('option', { key: n, value: n }, n === 0 ? '至清仓' : n + ' 根'))),
                    (histHoldFilter || histDataFilter || histBatchFilter)
                      ? h('button', { className: 'pos-mini', onClick: () => { setHistHoldFilter(''); setHistDataFilter(''); setHistBatchFilter('') } }, '清除筛选')
                      : null,
                    shownRuns.some((r) => r.ruleDiff && ((r.ruleDiff.changed || []).length || (r.ruleDiff.removed || []).length))
                      ? h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '红底标签 = 与来源快照不同的条件')
                      : null),
                  shownRuns.length
                    ? h('div', { className: 'pos-table-wrap', style: histSize ? undefined : { maxHeight: 420 } },
                        h('table', { className: 'pos-table pos-table-preview' },
                          h('thead', null, h('tr', null, historyColumns
                            .map((t, k) => h('th', { key: k, title: BT_METRIC_TIPS[t] || undefined },
                              t === '累计最大回撤'
                                ? h('span', { style: { whiteSpace: 'nowrap' } }, t, metricInfoIcon(t, CUMULATIVE_DD_TIP))
                                : t)))),
                          h('tbody', null, historyRows)))
                    : h('div', { className: 'pos-empty', style: { padding: 16 } },
                        cardRuns.length ? '当前筛选条件下没有历史测算' : (btCard ? '这张策略卡还没有历史测算' : '还没有历史测算')))
              })())
          : null,
        histRuleEdit ? h(Modal, {
          title: '编辑临时策略卡 · ' + (histRuleEdit.run.cardName || '回测规则'),
          onClose: () => { if (!btBusy) setHistRuleEdit(null) },
          maxWidth: 1080
        },
          h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 8 } },
            '这里编辑的是本次回测保存的临时策略快照；重算会生成新组，旧组保留。不会修改原策略卡；要改原卡请点下面的「写回原策略卡」。', cardHelpIcon('查看填写说明')),
          h('div', { style: { maxHeight: '62vh', overflowY: 'auto', paddingRight: 4 } },
            ruleEditorSections(histRuleEdit.draft, (next) => setHistRuleEdit((prev) => prev ? Object.assign({}, prev, { draft: next }) : prev))),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
            h('button', { className: 'pos-btn primary', disabled: btBusy, onClick: () => rerunWithRuleEdit('single') }, btBusy ? '重算中…' : '重算本条'),
            (histRuleEdit.run.batchId || histRuleEdit.members.length > 1)
              ? h('button', { className: 'pos-btn', disabled: btBusy, onClick: () => rerunWithRuleEdit('group') }, btBusy ? '重算中…' : '重算本组')
              : null,
            h('button', { className: 'pos-btn', disabled: cardSaving || btBusy, onClick: writeRuleEditToCard }, cardSaving ? '写回中…' : '写回原策略卡'),
            h('button', { className: 'pos-btn', onClick: () => setHistRuleEdit(null) }, '取消')))
        : null,
        fieldsOpen && dbDraft ? h(Modal, { title: '表字段 · ' + dbDraft.name, onClose: () => setFieldsOpen(false), maxWidth: 640 },
          h('p', { className: 'pos-sub', style: { marginTop: 0 } }, '这里可以改字段名 / 类型 / 单位或选项，改完点「保存」。'),
          (dbDraft.fields || []).map((f, index) => h('div', { key: f.key, style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', padding: '5px 0', borderBottom: '1px solid #f1f4f9' } },
            h('input', { className: 'pos-input', style: { width: 150 }, value: f.label, onChange: (e) => patchField(index, { label: e.target.value }) }),
            h('select', { className: 'pos-select', value: f.type, onChange: (e) => patchField(index, { type: e.target.value }) },
              DB_TYPES.map((t) => h('option', { key: t.key, value: t.key }, t.label))),
            f.type === 'number'
              ? h('input', { className: 'pos-input', style: { width: 90 }, placeholder: '单位', value: f.unit, onChange: (e) => patchField(index, { unit: e.target.value }) })
              : null,
            f.type === 'enum'
              ? h('input', { className: 'pos-input', style: { width: 200 }, placeholder: '选项，逗号分隔', defaultValue: f.options.join(','), onBlur: (e) => setFieldOptions(index, e.target.value) })
              : null,
            h('button', { className: 'pos-link danger', style: { marginLeft: 'auto' }, onClick: () => removeField(index) }, '删除'))),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 } },
            h('button', { className: 'pos-mini', onClick: addField }, '+ 添加字段'),
            h('div', { style: { marginLeft: 'auto', display: 'flex', gap: 8 } },
              h('button', { className: 'pos-btn', onClick: () => setFieldsOpen(false) }, '关闭'),
              h('button', { className: 'pos-btn primary', onClick: async () => { await saveDataset(); setFieldsOpen(false) } }, '保存'))))
          : null,
        netOpen ? h(NetModal, {
          net,
          onChange: (next) => { setNet(next); writeNet(next) },
          onClose: () => setNetOpen(false),
          extra: h('div', null,
            h('button', {
              className: 'pos-mini',
              onClick: async () => { await act('testNet'); showToast('联网测试完成') }
            }, '测试联网（东方财富）'),
            data && data.netProbe
              ? h('div', { style: { marginTop: 8, fontSize: 12, color: data.netProbe.ok ? '#047857' : '#b42318' } },
                  data.netProbe.ok
                    ? '联网正常：' + data.netProbe.ms + 'ms，读到 ' + data.netProbe.count + ' 个行业板块'
                    : '联网失败：' + data.netProbe.error)
              : null)
        }) : null,
        h('div', { className: 'pos-wrap' + (view === 'backtest' ? ' pos-theory-bt-wrap' : '') },
          h('div', { className: 'pos-head' },
            h('div', null,
              h(PageTabs, { tab: 'theory', onChange: props && props.onTab }),
              h('p', { className: 'pos-sub' }, '沉淀交易认知、定义量化标准、固化纪律、记录实盘。')
            ),
            h('button', { className: 'pos-icon-btn', title: '联网设置', style: { marginLeft: 'auto' }, onClick: () => setNetOpen(true) }, '⚙')
          ),

          error ? h('div', { className: 'pos-error' }, error) : null,

          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' } },
            tab('inbox', '灵感'),
            tab('backtest', '回测'),
            tab('logs', '交易日志'),
            tab('db', '数据库'),
            h('span', { className: 'pos-muted', style: { fontSize: 12, marginLeft: 8 } },
          view === 'inbox' ? '共 ' + inbox.length + ' 条'
                    : view === 'backtest' ? '共 ' + ((data && data.backtests) ? data.backtests.length : 0) + ' 次回测 · 共 ' + cards.length + ' 张策略卡' + (untestedCards ? ' · ' + untestedCards + ' 张未验证' : '')
                    : view === 'logs' ? '共 ' + logs.length + ' 条' + (looseLogs.length ? ' · ' + looseLogs.length + ' 条卡已删除' : '')
                      : '共 ' + dbTableList.length + ' 个数据集'),
            view === 'logs' ? h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: newLog }, '+ 新建日志') : null
          ),

          note ? h('div', { className: 'pos-note' }, note) : null,

          view === 'backtest'
            ? h('div', { className: 'pos-bt-page' },
                renderCardsSection(),
                h('div', { className: 'pos-bt-main' },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' } },
                  h('button', { className: 'pos-mini', onClick: () => setBtMetricsOpen(!btMetricsOpen) }, '回测指标 ' + (btMetricsOpen ? '▾' : '▸')),
                  h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '点开看按策略卡 × 股票的历史回测汇总')),
                btMetricsOpen ?                 h('div', { className: 'pos-card', style: { padding: 10, marginBottom: 10 } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                    h('div', {
                      className: 'pos-linked-head', style: { margin: 0 },
                      title: '按该策略卡 + 股票的全部历史回测汇总：期望值、盈利因子按样本数加权，最大回撤取最大值'
                    }, '回测指标（行=策略卡，列=股票）'),
                    h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => setBtTranspose(!btTranspose) }, '行列转换')),
                  h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 2 } },
                    '格内顺序：期望值 · 盈利因子 · 最大回撤（按该策略卡 + 股票全部历史回测汇总；前两项按样本数加权，最大回撤取最大值）'),
                  (() => {
                    const cardNames = Array.from(new Set(cards.map((c) => c.name).concat(btRuns.map((r) => r.cardName || '—'))))
                    const stocks = Array.from(new Set(btRuns.map((r) => r.stockValue || '全部')))
                    if (!stocks.length) stocks.push('全部')
                    if (!cardNames.length) cardNames.push('—')
                    const cellOf = (cardName, stock) => {
                      const runs = btRuns.filter((r) => (r.stockValue || '全部') === stock && (r.cardName || '—') === cardName)
                      let expWeight = 0, expSum = 0, pfWeight = 0, pfSum = 0, hasInfinitePf = false, maxDD = null
                      for (const r of runs) {
                        const s = r.summary || {}
                        const n = Number(s.trades || s.signals) || 0
                        const eRaw = s.expectancy !== undefined ? s.expectancy : s.avgReturn
                        const e = Number(eRaw)
                        if (n > 0 && eRaw != null && Number.isFinite(e)) { expWeight += n; expSum += e * n }
                        if (s.profitFactor === null) hasInfinitePf = true
                        else if (n > 0 && Number.isFinite(Number(s.profitFactor))) { pfWeight += n; pfSum += Number(s.profitFactor) * n }
                        if (s.maxDrawdown != null) {
                          const dd = Number(s.maxDrawdown)
                          if (Number.isFinite(dd)) maxDD = maxDD === null ? dd : Math.max(maxDD, dd)
                        }
                      }
                      return {
                        runs: runs.length,
                        expectancy: expWeight ? expSum / expWeight : null,
                        profitFactor: pfWeight ? pfSum / pfWeight : (hasInfinitePf ? Infinity : null),
                        maxDrawdown: maxDD
                      }
                    }
                    const rowKeys = btTranspose ? stocks : cardNames
                    const colKeys = btTranspose ? cardNames : stocks
                    const headLabel = btTranspose ? '股票 \\ 策略卡' : '策略卡 \\ 股票'
                    return h('div', { className: 'pos-table-wrap', style: { maxHeight: 280 } },
                      h('table', { className: 'pos-table pos-table-preview' },
                        h('thead', null, h('tr', null, [headLabel].concat(colKeys).map((t, k) => h('th', { key: k }, t)))),
                        h('tbody', null, rowKeys.map((rowKey) => h('tr', { key: rowKey },
                          h('td', { style: { fontWeight: 600 } }, rowKey),
                          colKeys.map((colKey) => {
                            const cell = btTranspose ? cellOf(colKey, rowKey) : cellOf(rowKey, colKey)
                            const parts = cell.runs ? [
                              cell.expectancy != null ? (cell.expectancy * 100).toFixed(2) + '%' : '—',
                              cell.profitFactor != null ? (cell.profitFactor === Infinity ? '∞' : cell.profitFactor.toFixed(2)) : '—',
                              cell.maxDrawdown != null ? (cell.maxDrawdown * 100).toFixed(2) + '%' : '—'
                            ] : []
                            return h('td', { key: colKey, style: { whiteSpace: 'normal', lineHeight: 1.45 } }, parts.length ? parts.join(' · ') : '—')
                          }))))))
                  })()) : null,
                h('div', { className: 'pos-card', style: { padding: 8, marginBottom: 10 } },
                  h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                    h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '策略卡'),
                    btDrafts.map((d, i) => h('span', { key: i, style: { display: 'inline-flex', alignItems: 'center', gap: 2 } },
                      h('button', {
                        className: 'pos-mini' + (i === btIndex ? ' on' : ''),
                        style: { maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                        onClick: () => { applyDraft(d); setBtIndex(i); rememberBtDraft(d, i) }
                      }, (((cards.find((c) => c.id === d.cardId)) || {}).name || '未选卡') + (d.id ? '' : ' · 未保存')),
                      h('span', {
                        className: 'pos-link danger', style: { cursor: 'pointer', padding: '0 2px' }, title: '删除这个回测条目',
                        onClick: async (e) => {
                          e.stopPropagation()
                          const cur = btDrafts[i]
                          if (cur && cur.id) await act('deleteDraft', { id: cur.id })
                          let next = btDrafts.filter((_, k) => k !== i)
                          if (!next.length) {
                            next = [{
                              id: '', cardId: '', datasetId: '', stockField: '', stockValue: '', rangeMode: 'all',
                              dateFrom: '', dateTo: '', rowStart: 1, rowEnd: 1000000, priceField: '',
                              direction: 'sell', holdDays: 30, conditions: [], pairOpenCardId: '', pairCloseCardId: ''
                            }]
                          }
                          const ni = Math.max(0, i - 1)
                          setBtDrafts(next)
                          setBtIndex(ni)
                          applyDraft(next[ni])
                          rememberBtDraft(next[ni], ni)
                          showToast('已删除该回测条目')
                        }
                      }, '×'))))),
                h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
                    h('strong', { style: { fontSize: 12 } }, '策略卡'),
                    h('select', {
                      className: 'pos-select', style: { minWidth: 200 }, value: btCard,
                      onChange: (e) => {
                        const id = e.target.value
                        const next = cards.find((c) => c.id === id)
                        setBtCard(id)
                        if (next) setBtEdit(JSON.parse(JSON.stringify(next)))
                        const fields = btDsDef ? btDsDef.fields : []
                        const toKey = (name) => {
                          if (!name) return ''
                          const hit = fields.find((f) => f.label === name || f.key === name)
                          if (hit) return hit.key
                          const fuzzy = fields.filter((f) => f.label.startsWith(name) || name.startsWith(f.label))
                          return fuzzy.length === 1 ? fuzzy[0].key : name
                        }
                        const mapped = (next && Array.isArray(next.conditions))
                          ? next.conditions.map((c) => Object.assign({}, c, {
                              field: toKey(c.field),
                              refField: c.refField ? toKey(c.refField) : ''
                            }))
                          : []
                        setBtConds(mapped)
                        // 高亮跟着选中的策略卡走：没有对应回测条目就新建一个（未保存）
                        if (!id) { setBtIndex(-1); return }
                        const hitIndex = btDrafts.findIndex((d) => d.cardId === id)
                        if (hitIndex >= 0) { setBtIndex(hitIndex); rememberBtDraft(btDrafts[hitIndex], hitIndex); return }
                        const newDraft = Object.assign(captureDraft(), { id: '', cardId: id, conditions: mapped })
                        const nextDrafts = btDrafts.concat([newDraft])
                        setBtDrafts(nextDrafts)
                        setBtIndex(nextDrafts.length - 1)
                        rememberBtDraft(newDraft, nextDrafts.length - 1)
                      }
                    },
                    h('option', { value: '' }, '选策略卡'),
                    cards.map((c) => {
                      const hasEntry = cardEntryGroups(c).some((g) => scenarioCondCount(g) > 0)
                      const hasExit = cardExitGroups(c).some((g) => scenarioCondCount(g) > 0)
                      const hasStop = (c.stopConditions || []).length
                      const tag = c.action === 'sell'
                        ? '信号测试-卖出'
                        : (hasEntry && hasExit)
                          ? '实盘策略' + (hasStop ? '·含兜底' : '')
                          : hasEntry
                            ? '信号测试-买入'
                            : hasExit
                              ? '信号测试-卖出'
                              : '空策略'
                      return h('option', { key: c.id, value: c.id }, c.name + '（' + tag + '）')
                    })),
                    h('div', { style: { display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' } },
                      h('button', {
                        className: 'pos-btn',
                        title: '券商名称 / 佣金率 / 印花税 / 过户费 / 其他费率 / 滑点',
                        onClick: () => setBtFeeOpen(true)
                      }, '费用'),
                      h('button', {
                        className: 'pos-btn',
                        onClick: () => {
                          const copy = Object.assign({}, captureDraft(), { id: '' })
                          const next = btDrafts.slice()
                          next.splice(btIndex + 1, 0, copy)
                          setBtDrafts(next)
                          setBtIndex(btIndex + 1)
                          rememberBtDraft(copy, btIndex + 1)
                          showToast('已新增回测条目（未保存）')
                        }
                      }, '新增'),
                      h('button', {
                        className: 'pos-btn', disabled: !btCard || cardSaving,
                        onClick: async () => {
                          if (!btCard) { showToast('先选一张策略卡'); return }
                          if (confirmKey !== 'carddel-' + btCard) { setConfirmKey('carddel-' + btCard); return }
                          setConfirmKey('')
                          const id = btCard
                          const res = await act('deleteCard', { id, keepLogs: true })
                          if (!(res && res.ok)) { showToast('删除失败：' + ((res && res.error) || '未知错误')); return }
                          const rest = btDrafts.filter((d) => d.cardId !== id)
                          const next = rest.length ? rest : [{
                            id: '', cardId: '', datasetId: '', stockField: '', stockValue: '', rangeMode: 'all',
                            dateFrom: '', dateTo: '', rowStart: 1, rowEnd: 1000000, priceField: '',
                            direction: 'sell', holdDays: 30, conditions: []
                          }]
                          setBtCard('')
                          setBtConds([])
                          setBtDrafts(next)
                          setBtIndex(0)
                          applyDraft(next[0])
                          rememberBtDraft(next[0], 0)
                          showToast('已删除策略卡及其回测历史')
                        }
                      }, confirmKey === 'carddel-' + btCard ? '确认删除' : '删除'),
                      h('button', {
                        className: 'pos-btn', disabled: cardSaving,
                        onClick: async () => {
                          const draft = captureDraft()
                          setCardSaving(true)
                          try {
                            const res = await act('saveDraft', { draft })
                            const list = (res && res.theory && res.theory.drafts) || []
                            if (list.length) {
                              setBtDrafts(list.map((x) => Object.assign({}, x)))
                              const id = draft.id || list[list.length - 1].id
                              const idx = list.findIndex((x) => x.id === id)
                              setBtIndex(idx >= 0 ? idx : list.length - 1)
                              const savedIdx = idx >= 0 ? idx : list.length - 1
                              if (list[savedIdx]) rememberBtDraft(list[savedIdx], savedIdx)
                            }
                            showToast('回测条目已保存')
                          } finally {
                            setCardSaving(false)
                          }
                        }
                      }, cardSaving ? '保存中…' : '保存'),
                      h('button', {
                        className: 'pos-btn',
                        title: '只显示当前策略卡的历史；想看全部可在弹窗里切换',
                        onClick: () => setHistOpen(true)
                      }, '历史回测' + (btCard ? '（' + btRuns.filter((r) => r.cardId === btCard).length + '）' : '')),
                      h('button', {
                        className: 'pos-btn primary',
                        disabled: btBusy || !btCard || !btDs || !btPrice || !btHolds.length,
                        onClick: async () => {
                          if (!btCard || !btDs || !btPrice || !btHolds.length) {
                            const miss = []
                            if (!btCard) miss.push('策略卡')
                            if (!btDs) miss.push('数据表')
                            if (!btPrice) miss.push('价格列')
                            if (!btHolds.length) miss.push('持有周期')
                            showToast('测算失败：缺 ' + miss.join('、'))
                            return
                          }
                          setBtBusy(true)
                          try {
                            const holds = btHolds.slice().sort((a, b) => a - b)
                            const batchId = 'btg-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 8)
                            const generated = []
                            let lastRun = null
                            let failed = false
                            for (const hold of holds) {
                              const res = await act('runBacktest', {
                                cardId: btCard,
                                datasetId: btDs,
                                stockField: btStockCol,
                                stockValue: btStock,
                                rangeMode: btRange,
                                dateFrom: btFrom,
                                dateTo: btTo,
                                rowStart: btRowFrom,
                                rowEnd: btRowTo,
                                priceField: btPrice,
                                direction: btDir,
                                holdDays: hold,
                                entryMode: btEntry,
                                batchId,
                                conditions: btConds.filter((c) => c.field && (String(c.refField || '').trim() !== '' || String(c.value).trim() !== '')),
                                pairOpenCardId: btPair ? btOpenCard : '',
                                pairCloseCardId: btPair ? btCloseCard : '',
                                holdMax: btPair ? (hold === 0 ? 0 : hold) : 0,
                                feeModel: btFeeModel,
                                slip: Number(btSlip || 0)
                              })
                              if (!res || !res.ok) {
                                failed = true
                                showToast('测算失败：' + ((res && res.error) || '看页面顶部提示'))
                                break
                              }
                              // lastBacktest 是 run 的 id，不是 run 本身：要按 id 找回来再读 summary
                              const runId = res.theory && res.theory.lastBacktest
                              const run = runId ? ((res.theory && res.theory.backtests) || []).find((r) => r.id === runId) : null
                              if (runId) generated.push({ hold, runId })
                              if (run) lastRun = run
                            }
                            if (!failed && generated.length) {
                              setBtView(generated[generated.length - 1].runId)
                              if (generated.length === 1) {
                                const sum = (lastRun && lastRun.summary) || {}
                                const isPair = Boolean(lastRun && lastRun.mode === 'pair')
                                const n = isPair ? (sum.trades || 0) : (sum.signals || 0)
                                showToast('测算成功：' + (isPair ? '配对 ' + n + ' 笔' : '信号 ' + n + ' 次'))
                              } else {
                                showToast('已生成 ' + generated.length + ' 条同组回测（' + generated.map((x) => x.hold === 0 ? '至清仓' : x.hold + ' 根').join(' / ') + '），可在「历史回测」查看')
                              }
                            } else if (failed && generated.length) {
                              showToast('已生成 ' + generated.length + ' 条，后面的持有周期失败')
                            }
                          } finally {
                            setBtBusy(false)
                          }
                        }
                      }, btBusy ? '测算中…' : '开始测算' + (btHolds.length > 1 ? '（' + btHolds.length + ' 条）' : '')))),
                  h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 } },
                    h('strong', { style: { fontSize: 12 } }, '数据'),
                    h('select', {
                      className: 'pos-select', style: { minWidth: 220 }, value: btDs,
                      onChange: (e) => {
                        const id = e.target.value
                        const ds = dedupeDatasets(datasets).find((d) => d.id === id)
                        setBtDs(id); setBtPrice(''); setBtStockCol(''); setBtStock('')
                        if (ds && ds.fields) {
                          const toKey = (name) => {
                            if (!name) return ''
                            const hit = ds.fields.find((f) => f.key === name || f.label === name)
                            if (hit) return hit.key
                            const fuzzy = ds.fields.filter((f) => f.label.startsWith(name) || name.startsWith(f.label))
                            return fuzzy.length === 1 ? fuzzy[0].key : name
                          }
                          setBtConds((prev) => prev.map((c) => Object.assign({}, c, {
                            field: toKey(c.field),
                            refField: c.refField ? toKey(c.refField) : ''
                          })))
                        }
                      }
                    },
                    h('option', { value: '' }, '选数据集'),
                    dedupeDatasets(datasets).map((d) => h('option', { key: d.id, value: d.id }, d.name + '（' + (d.rowCount || 0) + ' 行）'))),
                    h('strong', { style: { fontSize: 12 } }, '股票列'),
                    h('select', {
                      className: 'pos-select', value: btStockCol,
                      onChange: (e) => { setBtStockCol(e.target.value); setBtStock('') }
                    },
                    h('option', { value: '' }, '不区分'),
                    (btDsDef ? btDsDef.fields : []).map((f) => h('option', { key: f.key, value: f.key }, f.label))),
                    h('strong', { style: { fontSize: 12 } }, '股票'),
                    h('input', {
                      className: 'pos-input', style: { width: 150 }, placeholder: '股票名（单只表可手填）',
                      value: btStock,
                      onChange: (e) => setBtStock(e.target.value)
                    }),
                    h('strong', { style: { fontSize: 12, whiteSpace: 'nowrap' } }, '价格列'),
                    (() => {
                      const fs = btDsDef ? (btDsDef.fields || []) : []
                      const thsSet = new Set(THS_FIELDS)
                      const thsFields = fs.filter((f) => thsSet.has(f.label))
                      // 字段范围：有同花顺原字段就只列这 11 个，否则退回表的全部字段（兼容日 K 等其他表）
                      const options = thsFields.length ? thsFields : fs
                      const cur = fs.find((f) => f.key === btPrice) || null
                      return h('select', {
                        className: 'pos-select', value: btPrice,
                        title: '按这一列的价格计算现价 / 持仓涨幅 / 回测成交（只列同花顺原字段）',
                        onChange: (e) => setBtPrice(e.target.value)
                      },
                        h('option', { value: '' }, '选字段'),
                        options.map((f) => h('option', { key: f.key, value: f.key }, f.label)),
                        cur && !options.some((f) => f.key === cur.key) ? h('option', { key: cur.key, value: cur.key }, cur.label + '（自动）') : null)
                    })(),
                    h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 0 } },
                      h('strong', { style: { fontSize: 12, whiteSpace: 'nowrap' } }, '数据范围'),
                      h('select', { className: 'pos-select', value: btRange, onChange: (e) => setBtRange(e.target.value) },
                        h('option', { value: 'all' }, '全部数据'),
                        h('option', { value: 'date' }, '按时间'),
                        h('option', { value: 'rows' }, '按行号')),
                      btRange === 'date'
                        ? h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                            h('input', { type: 'date', className: 'pos-input', value: btFrom, onChange: (e) => setBtFrom(e.target.value) }),
                            h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '至'),
                            h('input', { type: 'date', className: 'pos-input', value: btTo, onChange: (e) => setBtTo(e.target.value) }))
                        : null,
                      btRange === 'rows'
                        ? h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                            h('input', { type: 'number', className: 'pos-input', style: { width: 90 }, placeholder: '起始行', value: btRowFrom, onChange: (e) => setBtRowFrom(e.target.value) }),
                            h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '至'),
                            h('input', { type: 'number', className: 'pos-input', style: { width: 90 }, placeholder: '结束行', value: btRowTo, onChange: (e) => setBtRowTo(e.target.value) }))
                        : null),
                  ),
                  h('div', { style: { display: 'none', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 } },
                    h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 12 } },
                      h('input', { type: 'checkbox', checked: btPair, onChange: (e) => setBtPair(e.target.checked) }),
                      '配对交易（开仓→平仓）'),
                    btPair
                      ? h('select', { className: 'pos-select', value: btOpenCard, onChange: (e) => setBtOpenCard(e.target.value) },
                          h('option', { value: '' }, '选开仓卡'),
                          cards.map((c) => h('option', { key: c.id, value: c.id }, c.name)))
                      : null,
                    btPair ? h('span', { className: 'pos-muted' }, '→') : null,
                    btPair
                      ? h('select', { className: 'pos-select', value: btCloseCard, onChange: (e) => setBtCloseCard(e.target.value) },
                          h('option', { value: '' }, '选平仓卡'),
                          cards.map((c) => h('option', { key: c.id, value: c.id }, c.name)))
                      : null,
                    btPair
                      ? h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '配对模式用两张卡自己的条件；「持有」= 最长持有根数，0/至清仓=不设上限')
                      : null),
                  h('div', { style: { marginTop: 10 } },
                    h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 } },
                      h('strong', { style: { fontSize: 12, whiteSpace: 'nowrap' } }, '持有周期（可多选）'),
                      (() => {
                        const presets = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 480]
                        const visible = presets.filter((n) => !hiddenHoldPresets.includes(n))
                        const extra = btHolds.filter((n) => n !== 0 && !visible.includes(n)).sort((a, b) => a - b)
                        const chip = (n) => h('button', {
                          key: n, type: 'button',
                          className: 'pos-mini' + (btHolds.includes(n) ? ' on' : ''),
                          title: '点击切换；可多选，开始测算时每个持有周期各生成一条回测',
                          onClick: () => toggleBtHold(n)
                        }, n === 0 ? '至清仓' : n + ' 根')
                        return h('div', { style: { display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
                          chip(0),
                          visible.map(chip),
                          extra.map(chip),
                          h('input', {
                            className: 'pos-input', style: { width: 92 }, type: 'number', min: 0, step: 1,
                            placeholder: '自定义根数', title: '输入后点「添加」加入本次多选',
                            value: btHoldCustom,
                            onChange: (e) => setBtHoldCustom(e.target.value),
                            onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addBtHoldCustom() } }
                          }),
                          h('button', { type: 'button', className: 'pos-mini', title: '把自定义持有根数加入多选', onClick: addBtHoldCustom }, '添加'),
                          h('button', { type: 'button', className: 'pos-mini', title: '编辑已选持有周期和快捷按钮', onClick: () => setHoldEditorOpen(true) }, '编辑'),
                          holdEditorOpen ? h(Modal, {
                            title: '编辑持有周期', closeLabel: '完成',
                            onClose: () => setHoldEditorOpen(false), maxWidth: 620
                          },
                            h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 8 } },
                              '「当前已选」点带 × 的项删除；「快捷按钮」每个后面的红色删除会让它不在表单里显示（本机记住），已隐藏的可在下面恢复；「至清仓」始终保留在第一位。'),
                            h('div', { style: { marginBottom: 12 } },
                              h('strong', { style: { fontSize: 12 } }, '当前已选'),
                              h('div', { className: 'pos-chips', style: { marginTop: 6 } },
                                btHolds.length
                                  ? btHolds.map((n) => h('button', {
                                      key: n, type: 'button', className: 'pos-mini',
                                      style: { color: '#b42318' }, title: '从当前选择移除',
                                      onClick: () => toggleBtHold(n)
                                    }, (n === 0 ? '至清仓' : n + ' 根') + ' ×'))
                                  : h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '还没有选择'))),
                            h('div', null,
                              h('strong', { style: { fontSize: 12 } }, '快捷按钮（点红色「删除」从表单隐藏）'),
                              h('div', { className: 'pos-chips', style: { marginTop: 6 } },
                                presets.filter((n) => !hiddenHoldPresets.includes(n)).map((n) =>
                                  h('span', { key: n, style: { display: 'inline-flex', alignItems: 'center', gap: 2 } },
                                    h('button', {
                                      type: 'button', className: 'pos-mini' + (btHolds.includes(n) ? ' on' : ''),
                                      title: '点击选择/取消', onClick: () => toggleBtHold(n)
                                    }, n + ' 根'),
                                    h('button', {
                                      type: 'button', className: 'pos-link danger',
                                      title: '从快捷按钮删除 ' + n + ' 根',
                                      onClick: () => toggleHiddenHoldPreset(n)
                                    }, '删除')))),
                              hiddenHoldPresets.length
                                ? h('div', { style: { marginTop: 10 } },
                                    h('strong', { style: { fontSize: 12 } }, '已隐藏的快捷按钮（点恢复）'),
                                    h('div', { className: 'pos-chips', style: { marginTop: 6 } },
                                      hiddenHoldPresets.filter((n) => presets.includes(n)).map((n) =>
                                        h('span', { key: n, style: { display: 'inline-flex', alignItems: 'center', gap: 2 } },
                                          h('span', { className: 'pos-mini done', style: { cursor: 'default' } }, n + ' 根'),
                                          h('button', {
                                            type: 'button', className: 'pos-link',
                                            title: '恢复快捷按钮 ' + n + ' 根',
                                            onClick: () => toggleHiddenHoldPreset(n)
                                          }, '恢复')))))
                                : null,
                              h('button', {
                                type: 'button', className: 'pos-mini', style: { marginTop: 8 },
                                onClick: () => saveHiddenHoldPresets([])
                              }, '恢复默认快捷按钮'))
                          ) : null)
                      })(),
                      h('select', {
                        className: 'pos-select', value: btEntry, title: '入场价按所选口径：下一根开盘 / 信号当根收盘 / 下一根收盘；条件触发的离场仍按下一根开盘价成交',
                        onChange: (e) => setBtEntry(e.target.value)
                      },
                      h('option', { value: 'next' }, '下一根开盘买入'),
                      h('option', { value: 'same' }, '信号当根收盘买入'),
                      h('option', { value: 'nextClose' }, '下一根收盘买入（旧口径）')),
                      h('span', { className: 'pos-muted', style: { fontSize: 12, whiteSpace: 'nowrap' } }, '股票类型'),
                      h('select', {
                        className: 'pos-select', style: { width: 82 }, value: btFeeModel.stockType,
                        title: '选择股票类型会自动带入默认费率，之后仍可修改；费率在顶部「费用」里改',
                        onChange: (e) => selectFeeStockType(e.target.value)
                      },
                        FEE_STOCK_TYPES.map((type) => h('option', { key: type, value: type }, type))
                      )),
                    h('div', { style: { display: 'none', gap: 8, alignItems: 'center' } },
                      h('strong', { style: { fontSize: 12 } }, '条件（全部满足）'),
                      h('button', {
                        className: 'pos-mini', style: { marginLeft: 'auto' }, disabled: !btCard || !btDs || Boolean(aiParseBusy),
                        onClick: async () => {
                          if (aiParseBusy) return
                          setAiParseBusy(true)
                          try {
                            const res = await act('parseConditions', { cardId: btCard, datasetId: btDs })
                            const conds = res && res.theory ? res.theory.parsedConditions : null
                            if (conds && conds.length) { setBtConds(conds); showToast('已解析 ' + conds.length + ' 条条件，请复核') } else { showToast('没有解析出条件') }
                          } catch (err) {
                            showToast('解析失败：' + (err.message || err))
                          } finally {
                            setAiParseBusy(false)
                          }
                        }
                      }, aiParseBusy ? 'AI 解析中…' : 'AI 解析条件')),
                    h('div', { style: { display: 'none', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 } },
                      btConds[0] ? btCondRow(btConds[0], 0) : null,
                      h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => setBtConds(btConds.concat([{ field: '', op: '>', value: '' }])) }, '+ 条件')),
                    btConds.slice(1).map((c, i) => h('div', { key: i + 1, style: { marginTop: 6, display: 'none' } }, btCondRow(c, i + 1))))),
                h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10, display: btMode === 'standard' ? 'block' : 'none' } },
                  h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
                    h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '规则'),
                    h('select', {
                      className: 'pos-select', value: btStd,
                      onChange: (e) => { setBtStd(e.target.value); setBtMap({}) }
                    },
                    h('option', { value: '' }, '选字段标准'),
                    standards.filter((s) => s.kind === 'band' || s.kind === 'combo')
                      .map((s) => h('option', { key: s.id, value: s.id }, s.name + ' v' + (s.version || 1)))),
                    h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '数据'),
                    h('select', {
                      className: 'pos-select', value: btDs,
                      onChange: (e) => {
                        const ds = dedupeDatasets(datasets).find((d) => d.id === e.target.value)
                        setBtDs(e.target.value)
                        setBtMap(ds && ds.inputMap ? Object.assign({}, ds.inputMap) : {})
                      }
                    },
                    h('option', { value: '' }, '选数据集'),
                    dedupeDatasets(datasets).map((d) => h('option', { key: d.id, value: d.id }, d.name + '（' + (d.rowCount || 0) + ' 行）'))),
                    h('button', {
                      className: 'pos-btn primary',
                      disabled: btBusy || !btStd || !btDs,
                      onClick: async () => {
                        const mapping = {}
                        for (const input of btInputs) mapping[input.key] = btMapValue(input.key)
                        setBtBusy(true)
                        try {
                          const res = await act('runBacktest', { standardId: btStd, datasetId: btDs, mapping })
                          if (res && res.theory && res.theory.lastBacktest) setBtView(res.theory.lastBacktest)
                          showToast('回测完成')
                        } finally {
                          setBtBusy(false)
                        }
                      }
                    }, btBusy ? '回测中…' : '开始回测')),
                  btInputs.length
                    ? h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8 } },
                        btInputs.map((input) => h('label', { key: input.key, style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 11 } },
                          h('span', { className: 'pos-muted' }, input.label),
                          h('select', {
                            className: 'pos-select', value: btMapValue(input.key),
                            onChange: (e) => setBtMap(Object.assign({}, btMap, { [input.key]: e.target.value }))
                          },
                          h('option', { value: '' }, '选列'),
                          (btDsDef ? btDsDef.fields : []).map((f) => h('option', { key: f.key, value: f.key }, f.label))))))
                    : null,
                  h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 8 } },
                    '逐行流式读取 SQLite，不会整表加载进内存；只保留汇总和前 50 行样本。规则按当前版本锁定。')),
                ))
                : null,

          view === 'inbox'
            ? h('div', null,
                h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 12 } },
                  h('textarea', {
                    className: 'pos-input', style: { width: '100%', height: 80, padding: 8, marginBottom: 8 },
                    placeholder: '随手记：一句想法、一个词、一个观察…',
                    value: inboxText, onChange: (e) => setInboxText(e.target.value)
                  }),
                  h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
                    tagChip(inboxTag),
                    h('select', { className: 'pos-select', value: inboxTag, onChange: (e) => setInboxTag(e.target.value) },
                      INBOX_TAGS.map((t) => h('option', { key: t.key, value: t.key }, t.label))),
                    h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, onClick: saveInbox }, '保存'))),
                inboxDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('textarea', { className: 'pos-input', style: { width: '100%', height: 80, padding: 8, marginBottom: 8 }, value: inboxDraft.text, onChange: (e) => setInboxDraft(Object.assign({}, inboxDraft, { text: e.target.value })) }),
                  h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
                    h('select', { className: 'pos-select', value: inboxDraft.tag, onChange: (e) => setInboxDraft(Object.assign({}, inboxDraft, { tag: e.target.value })) },
                      INBOX_TAGS.map((t) => h('option', { key: t.key, value: t.key }, t.label))),
                    h('button', { className: 'pos-btn', style: { marginLeft: 'auto' }, onClick: () => setInboxDraft(null) }, '取消'),
                    h('button', { className: 'pos-btn primary', onClick: async () => { await act('updateInbox', { id: inboxDraft.id, text: inboxDraft.text, tag: inboxDraft.tag }); setInboxDraft(null) } }, '保存')))
                  : null,
                inbox.filter((i) => !inboxDraft || i.id !== inboxDraft.id).length === 0
                  ? h('div', { className: 'pos-empty' }, '还没有速记')
                  : inbox.filter((i) => !inboxDraft || i.id !== inboxDraft.id).map((item) => h('div', { key: item.id, className: 'pos-card', style: { padding: 10, marginBottom: 8 } },
                      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 } },
                        tagChip(item.tag),
                        h('span', { className: 'pos-muted', style: { fontSize: 11 } }, new Date(item.createdAt).toLocaleString('zh-CN')),
                        item.convertedTo ? h('span', { className: 'pos-chip ok', style: { height: 20, fontSize: 10 } }, item.convertedTo === 'card' ? '已转为策略卡' : '已转为字段标准') : null,
                        h('button', { className: 'pos-link', style: { marginLeft: 'auto' }, onClick: () => setInboxDraft(JSON.parse(JSON.stringify(item))) }, '编辑'),
                        h('button', { className: 'pos-link danger', onClick: () => act('deleteInbox', { id: item.id }) }, '删除')),
                      h('div', { style: { fontSize: 13, whiteSpace: 'pre-wrap' } }, item.text),
                      !item.convertedTo
                        ? h('div', { style: { marginTop: 6, display: 'flex', gap: 8 } },
                            h('button', { className: 'pos-mini', onClick: () => convert(item.id, 'card') }, '转为策略卡'),
                            h('button', { className: 'pos-mini', onClick: () => convert(item.id, 'standard') }, '转为字段标准'))
                        : null))
              )
            : null,


          view === 'logs'
            ? h('div', null,
                logDraft ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
                    h('input', { type: 'date', className: 'pos-input', value: logDraft.date, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { date: e.target.value })) }),
                    h('input', { className: 'pos-input', placeholder: '标的', value: logDraft.symbol, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { symbol: e.target.value })) }),
                    h('select', { className: 'pos-select', value: logDraft.cardId, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { cardId: e.target.value })) },
                      cards.some((c) => c.id === logDraft.cardId) ? null : h('option', { value: logDraft.cardId }, '(已删除的策略卡)'),
                      cards.map((c) => h('option', { key: c.id, value: c.id }, c.name)))),
                  linkedCard
                    ? h('div', { className: 'pos-linked' },
                        h('div', { className: 'pos-linked-head' }, '本次对照策略：', h('strong', null, linkedCard.name),
                          backToCard ? h('span', { className: 'pos-muted', style: { fontSize: 11, marginLeft: 6 } }, '（保存后回到卡片）') : null),
                        h('div', null, h('span', { className: 'k' }, 'IF'), linkedCard.ifText || '—'),
                        h('div', null, h('span', { className: 'k' }, 'THEN'), linkedCard.thenText || '—'),
                        h('div', null, h('span', { className: 'k' }, 'ELSE'), linkedCard.elseText || '—'))
                    : null,
                  h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 6 }, placeholder: '入场理由：因为[条件]且[证据]，所以[动作]', value: logDraft.entryReason, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { entryReason: e.target.value })) }),
                  h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
                    h('select', { className: 'pos-select', value: logDraft.stage, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { stage: e.target.value })) },
                      STAGES.map((x) => h('option', { key: x, value: x }, '阶段：' + x))),
                    h('select', { className: 'pos-select', value: logDraft.emotionBefore, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { emotionBefore: e.target.value })) },
                      BEFORE.map((x) => h('option', { key: x, value: x }, '入场前：' + x))),
                    h('select', { className: 'pos-select', value: logDraft.emotionAfter, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { emotionAfter: e.target.value })) },
                      AFTER.map((x) => h('option', { key: x, value: x }, '入场后：' + x))),
                    h('label', { style: { fontSize: 12 } },
                      h('input', { type: 'checkbox', checked: logDraft.planned === true, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { planned: e.target.checked })) }),
                      ' 按计划')),
                  logDraft.planned === false
                    ? h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 6 }, placeholder: '偏离原因（必填）', value: logDraft.deviation, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { deviation: e.target.value })) })
                    : null,
                  h('div', { style: { display: 'flex', gap: 8, marginBottom: 6 } },
                    h('input', { className: 'pos-input num', placeholder: '盈亏金额', value: logDraft.pnl, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { pnl: e.target.value })) }),
                    h('input', { className: 'pos-input num', placeholder: '盈亏比', value: logDraft.pnlRatio, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { pnlRatio: e.target.value })) })),
                  h('input', { className: 'pos-input', style: { width: '100%', marginBottom: 8 }, placeholder: '复盘一句话', value: logDraft.review, onChange: (e) => setLogDraft(Object.assign({}, logDraft, { review: e.target.value })) }),
                  h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                    h('button', { className: 'pos-btn', onClick: () => {
                      setLogDraft(null)
                      if (backToCard) { setExpanded(backToCard); setBackToCard(''); setView('backtest') }
                    } }, '取消'),
                    h('button', { className: 'pos-btn primary', onClick: saveLog }, '保存')))
                  : null,

                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
                  h('input', { type: 'date', className: 'pos-input', value: filterFrom, onChange: (e) => setFilterFrom(e.target.value) }),
                  h('span', { className: 'pos-muted' }, '~'),
                  h('input', { type: 'date', className: 'pos-input', value: filterTo, onChange: (e) => setFilterTo(e.target.value) }),
                  h('select', { className: 'pos-select', value: filterCard, onChange: (e) => setFilterCard(e.target.value) },
                    h('option', { value: '' }, '全部策略卡'),
                    cards.map((c) => h('option', { key: c.id, value: c.id }, c.name))),
                  h('input', { className: 'pos-input', placeholder: '标的', value: filterSymbol, onChange: (e) => setFilterSymbol(e.target.value) }),
                  h('button', { className: 'pos-mini', onClick: () => { setFilterFrom(''); setFilterTo(''); setFilterCard(''); setFilterSymbol('') } }, '清空筛选')),

                looseLogs.length
                  ? h('div', { className: 'pos-note', style: { marginBottom: 6 } },
                      looseLogs.length + ' 条日志所属的策略卡已删除，日志仍保留（用「全部策略卡」可见，显示为「(已删除)」）。')
                  : null,

                filteredLogs.length === 0
                  ? h('div', { className: 'pos-empty' }, '还没有日志')
                  : h('table', { className: 'pos-list' },
                      h('thead', null, h('tr', null, ['日期', '标的', '策略卡', '阶段', '盈亏', '盈亏比', '是否按计划', '操作'].map((t, k) => h('th', { key: k }, t)))),
                      h('tbody', null, filteredLogs.map((l) => h('tr', { key: l.id },
                        h('td', null, l.date),
                        h('td', null, l.symbol),
                        h('td', null, cardName(l.cardId)),
                        h('td', null, l.stage || '—'),
                        h('td', { className: Number(l.pnl) > 0 ? 'pos-up' : Number(l.pnl) < 0 ? 'pos-down' : '' }, Number(l.pnl).toFixed(2)),
                        h('td', null, l.pnlRatio ? Number(l.pnlRatio).toFixed(2) : '—'),
                        h('td', { title: l.planned ? '' : (l.deviation || '') }, l.planned ? '是' : '否'),
                        h('td', null,
                          h('button', { className: 'pos-link', onClick: () => openLog(l) }, '编辑'),
                          h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: async () => { if (window.confirm('删除这条日志？')) await act('deleteLog', { id: l.id }) } }, '删除'))))))
              )
            : null,

          view === 'db'
            ? h('div', null,
                h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                  h('div', { className: 'pos-linked-head' }, '数据需求对话（先聊方案，再决定谁去找）'),
                  data && data.chat && data.chat.length
                    ? h('div', { style: { maxHeight: 220, overflow: 'auto', marginBottom: 8 } },
                        data.chat.map((m, i) => h('div', {
                          key: i,
                          style: {
                            padding: '6px 9px', marginBottom: 6, borderRadius: 8, fontSize: 12, whiteSpace: 'pre-wrap',
                            background: m.role === 'user' ? '#eef4ff' : '#f7f8fb'
                          }
                        },
                        h('strong', { style: { fontSize: 11, color: '#667085' } }, m.role === 'user' ? '我' : 'AI'),
                        h('div', null, m.text))))
                    : null,
                  h('div', { className: 'pos-row-inline' },
                    h('input', {
                      className: 'pos-input', style: { flex: 1 }, placeholder: '例如：我想要全市场股票的上市日期、名称、所属行业，每周更新一次；帮我想怎么弄。',
                      value: chatText, onChange: (e) => setChatText(e.target.value)
                    }),
                    h('button', {
                      className: 'pos-mini', disabled: chatBusy,
                      onClick: async () => {
                        const text = chatText.trim()
                        if (!text || chatBusy) return
                        setChatBusy(true)
                        setChatText('')
                        try { await act('aiChat', { text }) } finally { setChatBusy(false) }
                      }
                    }, chatBusy ? '思考中…' : '发送'),
                    h('button', { className: 'pos-mini', onClick: async () => { await act('clearChat') } }, '清空'))),
                h('div', { className: 'pos-muted', style: { fontSize: 11, lineHeight: 1.9, marginBottom: 10 } },
                  '取数提示：① 同花顺搜索个股 → ② 打开 K 线图 → ③ 选【1分】 → ④ 键盘按 0 1 再回车 → ⑤ 右键【数据导出】 → ⑥ 存成 Excel / CSV → ⑦ 回到这里点「选择文件导入」'),
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 8px', flexWrap: 'wrap' } },
                  h('strong', { style: { fontSize: 12 } }, '文件（数据文件夹）'),
                  h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '数据位置：'),
                  h('span', { style: { fontSize: 11, color: '#98a2b3', wordBreak: 'break-all' } },
                    data && data.dataFolder ? data.dataFolder : '（加载中）'),
                  h('button', {
                    className: 'pos-link', style: { fontSize: 11 },
                    disabled: Boolean(dataBusy),
                    onClick: async () => {
                      if (dataBusy) return
                      setDataBusy('scan')
                      try { await act('scanDir', { dir: data && data.dataFolder }); showToast('扫描完成') } finally { setDataBusy('') }
                    }
                  }, dataBusy === 'scan' ? '扫描中…' : '扫描'),
                  h('button', { className: 'pos-link', style: { fontSize: 11 }, onClick: () => setApiOpen(!apiOpen) }, 'API接口'),
                  h('button', {
                    className: 'pos-mini primary', style: { marginLeft: 'auto' },
                    disabled: Boolean(fileBusy),
                    onClick: () => { if (pickInput.current) pickInput.current.click() }
                  }, fileBusy && String(fileBusy).startsWith('pick:') ? '导入中…' : '＋ 选择文件导入'),
                  h('input', {
                    type: 'file', ref: pickInput, multiple: true,
                    style: { display: 'none' },
                    accept: '.csv,.tsv,.txt,.xlsx,.xlsm',
                    onChange: (e) => {
                      const list = Array.from(e.target.files || [])
                      e.target.value = ''
                      if (list.length) importPickedFiles(list)
                    }
                  })),
                apiOpen
                  ? h('div', { className: 'pos-card', style: { padding: 12, marginBottom: 10 } },
                      h('div', { className: 'pos-linked-head' }, 'API 接口'),
                      h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 8 } },
                        '这里后续接东方财富 / 同花顺等数据接口（先在面板里配置，内容暂空）。'),
                      h('div', { style: { textAlign: 'right' } },
                        h('button', { className: 'pos-mini', onClick: () => setApiOpen(false) }, '关闭')))
                  : null,
                pendingFiles.map((f) => h('div', {
                  key: 'pending-' + f.name,
                  className: 'pos-card',
                  style: { padding: '9px 12px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 10, border: '1px dashed #c9d4ea' }
                },
                h('span', { style: { fontSize: 12 } }, f.name),
                h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '未导入 · ' + (f.size / 1024).toFixed(1) + ' KB'),
                h('button', {
                  className: 'pos-mini', style: { marginLeft: 'auto' },
                  disabled: Boolean(fileBusy),
                  onClick: () => importScanned(f)
                }, fileBusy === f.name ? '导入中…' : (fileBusy ? '等待中' : '导入')))),
                pendingFiles.length === 0
                  ? h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 2 } }, '文件夹里没有待导入的文件（点上面的「扫描」刷新）')
                  : null,
                h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 10 } },
                  '导入后原文件会留在数据文件夹；同名文件再导一次会覆盖成最新数据，不会多建重复表。'),
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, margin: '10px 0 8px', paddingTop: 10, borderTop: '1px solid #eef1f6', flexWrap: 'wrap' } },
                  h('strong', { style: { fontSize: 12 } }, 'SQLite 数据库'),
                  h('span', { className: 'pos-muted', style: { fontSize: 11, wordBreak: 'break-all' } },
                    data && data.dbFile ? '库文件：' + data.dbFile : '库文件：positions.sqlite')),
                h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' } },
                  h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '新建表（从字段生成）：'),
                  h('select', {
                    className: 'pos-select', style: { width: 150 }, value: outputStd,
                    onChange: (e) => setOutputStd(e.target.value)
                  },
                  h('option', { value: '' }, '选字段建输出表'),
                  standards.filter((s) => s.kind === 'band' || s.kind === 'combo').map((s) => h('option', { key: s.id, value: s.id }, s.name))),
                  h('button', { className: 'pos-mini', onClick: () => createOutputDataset(standards.find((s) => s.id === outputStd)) }, '建输出表'),
                  h('button', {
                    className: 'pos-mini',
                    disabled: Boolean(dataBusy),
                    onClick: async () => {
                      if (dataBusy) return
                      setDataBusy('refresh')
                      try { await act('refreshDatasets'); showToast('刷新完成') } finally { setDataBusy('') }
                    }
                  }, dataBusy === 'refresh' ? '刷新中…' : '刷新数据库表'),
                  h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '共 ' + dbTableList.length + ' 张表'),
                  h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '先建一个可执行字段（分档/组合），才能建输出表')),
                dbTableList.length === 0
                  ? h('div', { className: 'pos-empty', style: { padding: 20 } }, '库里还没有表：从字段生成一张，或扫描文件夹导入 CSV')
                  : dbTableList.map((ds) => h('div', { key: 'wrap-' + ds.id },
                    h('div', {
                      key: ds.id,
                      className: 'pos-card',
                      style: {
                        padding: '10px 12px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer',
                        flexWrap: 'nowrap',
                        border: dbDraft && dbDraft.id === ds.id ? '1px solid #2457d6' : '1px solid #eef1f6'
                      },
                      onClick: () => {
                        if (dbDraft && dbDraft.id === ds.id) {
                          setDbDraft(null)
                          setDbFilter('')
                          setDbDirty(false)
                          setSaveMsg('')
                        } else {
                          openDataset(ds)
                        }
                      }
                    },
                    h('strong', {
                      style: { fontSize: 13, flex: '0 0 200px', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flexShrink: 0 }
                    }, ds.name),
                    (ds.id === 'ds-positions' || ds.id === FIELD_DICT_ID)
                      ? h('span', { className: 'pos-chip', style: { height: 18, fontSize: 10, flexShrink: 0 } }, '自动生成') : null,
                    h('span', { className: 'pos-muted', style: { fontSize: 11, flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                      '字段 ' + (ds.fields || []).length + '：' + (ds.fields || []).map((f) => f.label).join('、').slice(0, 70)),
                    h('span', { className: 'pos-muted', style: { fontSize: 11, marginLeft: 'auto', whiteSpace: 'nowrap', flexShrink: 0 } },
                      (ds.rowCount || 0) + ' 行' + (ds.fileSource ? ' · 文件源' : '')),
                    ds.fileSource ? h('button', {
                      className: 'pos-mini',
                      style: { flexShrink: 0, whiteSpace: 'nowrap' },
                      disabled: Boolean(syncBusy),
                      onClick: async (e) => {
                        if (e && e.stopPropagation) e.stopPropagation()
                        if (syncBusy) return
                        setSyncBusy(ds.id)
                        try {
                          await act('syncFileDataset', { id: ds.id })
                          await act('refreshDatasets')
                          showToast('已从文件同步（表头也会更新）')
                        } finally {
                          setSyncBusy('')
                        }
                      }
                    }, syncBusy === ds.id ? '同步中…' : '同步文件') : null,
                    (ds.id === 'ds-positions' || ds.id === FIELD_DICT_ID)
                      ? h('span', { className: 'pos-muted', style: { fontSize: 11, flexShrink: 0, whiteSpace: 'nowrap' } },
                          ds.id === 'ds-positions' ? '与持仓成本台同步，只读' : '自动汇总，只读')
                      : [
                          h('button', {
                            className: 'pos-mini',
                            style: { flexShrink: 0, whiteSpace: 'nowrap' },
                            onClick: async (e) => {
                              if (e && e.stopPropagation) e.stopPropagation()
                              await openDataset(ds)
                              setFieldsOpen(true)
                            },
                            title: '查看 / 编辑这张表的字段'
                          }, '表字段'),
                          h('button', {
                            className: 'pos-mini',
                            style: { flexShrink: 0, whiteSpace: 'nowrap' },
                            onClick: (e) => {
                              if (e && e.stopPropagation) e.stopPropagation()
                              setRulesFor(ds)
                              setRuleDraft(null)
                              setRuleMsg('')
                            },
                            title: '处理规则：口语说明 + 执行逻辑，一键跑'
                          }, '处理规则')
                        ]),
                    dbDraft && dbDraft.id === ds.id ? renderDraft() : null)),
                dbDraft && !dbTableList.some((d) => d.id === dbDraft.id) ? renderDraft() : null,
              )
            : null
        )
      )
    }

    /* ------------------------------------------------------------ AI 分析 */

    const AI_PERIOD_LIST = [
      { key: 'minute', label: '分时' },
      { key: 'daily', label: '日线' },
      { key: 'weekly', label: '周线' },
      { key: 'monthly', label: '月线' }
    ]

    function aiPeriodLabel(key) {
      const hit = AI_PERIOD_LIST.find((p) => p.key === key)
      return hit ? hit.label : '对话'
    }

    function aiPeriodByLabel(label) {
      const hit = AI_PERIOD_LIST.find((p) => p.label === label)
      return hit ? hit.key : 'daily'
    }

    function aiVerdictClass(text) {
      const t = String(text || '')
      if (/多|涨/.test(t)) return ' pos-up'
      if (/空|跌/.test(t)) return ' pos-down'
      return ''
    }

    // AI 页顶部行情图：日/周/月画蜡烛（含 MA5/MA20 + 成交量），分时画价格线 + 均价线
    function AiChart(props) {
      const chart = props && props.chart
      if (!chart) return null
      const W = 1000
      const H = 250
      const padL = 8
      const padR = 58
      const padT = 18
      const padB = 22
      const plotRight = W - padR
      const plotW = plotRight - padL
      const nodes = []
      const fmt = (v, d = 2) => (Number.isFinite(Number(v)) ? Number(v).toFixed(d) : '—')
      const last = chart.bars && chart.bars.length
        ? chart.bars[chart.bars.length - 1]
        : (chart.points && chart.points.length ? chart.points[chart.points.length - 1] : null)
      if (!last) return null
      const labelAt = (i) => {
        if (chart.period === 'minute') {
          const raw = String(chart.points[i].t || '')
          return raw.slice(11, 16) || raw
        }
        const raw = String(chart.bars[i].t || '')
        return raw.slice(5, 10)
      }

      if (chart.period === 'minute') {
        const points = chart.points || []
        const prices = points.map((p) => Number(p.p))
        const avgs = points.map((p) => Number(p.avg)).filter((v) => Number.isFinite(v))
        const vals = prices.filter((v) => Number.isFinite(v)).concat(avgs)
        if (!vals.length) return null
        let max = Math.max.apply(null, vals)
        let min = Math.min.apply(null, vals)
        if (Number.isFinite(chart.preClose) && chart.preClose > 0) {
          max = Math.max(max, chart.preClose)
          min = Math.min(min, chart.preClose)
        }
        const span = max - min || Math.max(0.01, Math.abs(max) * 0.01)
        const yOf = (v) => padT + (max - v) / span * (172 - padT)
        const xOf = (i) => padL + (i + 0.5) * plotW / Math.max(1, points.length)
        // 生成时间和成交量
        const yLabels = [max, max - span / 2, min]
        yLabels.forEach((v, i) => {
          const y = yOf(v)
          nodes.push(h('line', { key: 'g' + i, x1: padL, x2: plotRight, y1: y, y2: y, stroke: '#eef1f6', strokeWidth: 1 }))
          nodes.push(h('text', { key: 'gy' + i, x: plotRight + 4, y: y + 3, fontSize: 10, fill: '#98a2b3' }, fmt(v)))
        })
        if (Number.isFinite(chart.preClose) && chart.preClose > 0) {
          const y = yOf(chart.preClose)
          nodes.push(h('line', { key: 'pre', x1: padL, x2: plotRight, y1: y, y2: y, stroke: '#98a2b3', strokeWidth: 1, strokeDasharray: '4 3' }))
        }
        const toLine = (valsArr, color, key) => {
          const pts = []
          points.forEach((p, i) => {
            const v = Number(valsArr(p))
            if (Number.isFinite(v)) pts.push(xOf(i) + ',' + yOf(v))
          })
          if (pts.length < 2) return null
          return h('polyline', { key, points: pts.join(' '), fill: 'none', stroke: color, strokeWidth: 1.6, strokeLinejoin: 'round' })
        }
        nodes.push(toLine((p) => p.p, '#2457d6', 'price'))
        nodes.push(toLine((p) => p.avg, '#d4a017', 'avg'))
        const lastPrice = Number(last.p)
        nodes.push(h('text', { x: xOf(points.length - 1) + 6, y: yOf(lastPrice) + 3, fontSize: 10, fill: '#2457d6', fontWeight: 600 }, fmt(lastPrice)))
        // 时间标签
        const ticks = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter((v, i, arr) => arr.indexOf(v) === i)
        ticks.forEach((i) => {
          nodes.push(h('text', { key: 'tx' + i, x: xOf(i), y: H - 6, textAnchor: 'middle', fontSize: 9, fill: '#98a2b3' }, labelAt(i)))
        })
        // 成交量
        const vols = points.map((p) => Number(p.v) || 0)
        const maxVol = Math.max.apply(null, vols) || 1
        const volTop = 178
        const volBottom = 222
        points.forEach((p, i) => {
          const v = Number(p.v) || 0
          const bh = Math.max(0, (v / maxVol) * (volBottom - volTop))
          const prevPrice = i > 0 ? Number(points[i - 1].p) : Number(p.p)
          const up = Number(p.p) >= prevPrice
          nodes.push(h('rect', {
            key: 'v' + i, x: xOf(i) - Math.max(0.6, plotW / points.length * 0.3), y: volBottom - bh,
            width: Math.max(1, plotW / points.length * 0.6), height: Math.max(0.5, bh),
            fill: up ? '#e8a5a5' : '#a7d8c5', opacity: 0.8
          }))
        })
        nodes.push(h('line', { key: 'vbase', x1: padL, x2: plotRight, y1: volBottom, y2: volBottom, stroke: '#eef1f6', strokeWidth: 1 }))
        nodes.push(h('text', { key: 'legend', x: padL + 4, y: 12, fontSize: 10, fill: '#667085' }, '分时 ' + (chart.asOf || '') + '  ·  蓝线 价格  ·  黄线 均价'))
        return h('div', { className: 'pos-ai-chart-body' },
          h('svg', { width: '100%', viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'xMidYMid meet', style: { display: 'block', height: 'auto' } }, nodes))
      }

      const bars = chart.bars || []
      if (!bars.length) return null
      const closes = bars.map((b) => Number(b.c))
      const ma = (n) => {
        const out = []
        for (let i = 0; i < closes.length; i++) {
          if (i < n - 1) { out.push(null); continue }
          let sum = 0
          for (let j = i - n + 1; j <= i; j++) sum += closes[j]
          out.push(sum / n)
        }
        return out
      }
      const ma5 = ma(5)
      const ma20 = ma(20)
      const highs = bars.map((b) => Number(b.h)).filter((v) => Number.isFinite(v))
      const lows = bars.map((b) => Number(b.l)).filter((v) => Number.isFinite(v))
      if (!highs.length || !lows.length) return null
      let max = Math.max.apply(null, highs)
      let min = Math.min.apply(null, lows)
      ma5.concat(ma20).forEach((v) => {
        if (Number.isFinite(v)) { max = Math.max(max, v); min = Math.min(min, v) }
      })
      const span = max - min || Math.max(0.01, Math.abs(max) * 0.01)
      const yOf = (v) => padT + (max - v) / span * (170 - padT)
      const xOf = (i) => padL + (i + 0.5) * plotW / bars.length
      const candleW = Math.max(1, plotW / bars.length * 0.62)
      const yLabels = [max, max - span / 2, min]
      yLabels.forEach((v, i) => {
        const y = yOf(v)
        nodes.push(h('line', { key: 'g' + i, x1: padL, x2: plotRight, y1: y, y2: y, stroke: '#eef1f6', strokeWidth: 1 }))
        nodes.push(h('text', { key: 'gy' + i, x: plotRight + 4, y: y + 3, fontSize: 10, fill: '#98a2b3' }, fmt(v)))
      })
      const vols = bars.map((b) => Number(b.v) || 0)
      const maxVol = Math.max.apply(null, vols) || 1
      const volTop = 178
      const volBottom = 222
      bars.forEach((b, i) => {
        const o = Number(b.o)
        const c = Number(b.c)
        const hi = Number(b.h)
        const lo = Number(b.l)
        if (![o, c, hi, lo].every(Number.isFinite)) return
        const up = c >= o
        const color = up ? '#b42318' : '#047857'
        nodes.push(h('line', { key: 'w' + i, x1: xOf(i), x2: xOf(i), y1: yOf(hi), y2: yOf(lo), stroke: color, strokeWidth: 1 }))
        const bodyTop = yOf(Math.max(o, c))
        const bodyBottom = yOf(Math.min(o, c))
        nodes.push(h('rect', {
          key: 'b' + i, x: xOf(i) - candleW / 2, y: bodyTop,
          width: candleW, height: Math.max(1, bodyBottom - bodyTop),
          fill: up ? '#fff' : color, stroke: color, strokeWidth: 1
        }))
        const v = Number(b.v) || 0
        const bh = Math.max(0, (v / maxVol) * (volBottom - volTop))
        nodes.push(h('rect', {
          key: 'v' + i, x: xOf(i) - candleW / 2, y: volBottom - bh,
          width: candleW, height: Math.max(0.5, bh),
          fill: up ? '#e8a5a5' : '#a7d8c5', opacity: 0.8
        }))
      })
      const toLine = (valsArr, color, key) => {
        const pts = []
        valsArr.forEach((v, i) => {
          if (Number.isFinite(v)) pts.push(xOf(i) + ',' + yOf(v))
        })
        if (pts.length < 2) return null
        return h('polyline', { key, points: pts.join(' '), fill: 'none', stroke: color, strokeWidth: 1.4, strokeLinejoin: 'round' })
      }
      nodes.push(toLine(ma5, '#2457d6', 'ma5'))
      nodes.push(toLine(ma20, '#d4a017', 'ma20'))
      const lastPrice = Number(last.c)
      nodes.push(h('text', { x: plotRight + 4, y: yOf(lastPrice) + 3, fontSize: 10, fill: '#1f2937', fontWeight: 600 }, fmt(lastPrice)))
      const ticks = [0, Math.floor((bars.length - 1) / 2), bars.length - 1].filter((v, i, arr) => arr.indexOf(v) === i)
      ticks.forEach((i) => {
        nodes.push(h('text', { key: 'tx' + i, x: xOf(i), y: H - 6, textAnchor: 'middle', fontSize: 9, fill: '#98a2b3' }, labelAt(i)))
      })
      nodes.push(h('line', { key: 'vbase', x1: padL, x2: plotRight, y1: volBottom, y2: volBottom, stroke: '#eef1f6', strokeWidth: 1 }))
      nodes.push(h('text', { key: 'legend', x: padL + 4, y: 12, fontSize: 10, fill: '#667085' },
        chart.label + ' · ' + (chart.asOf || '') + '  ·  蓝 MA5  ·  黄 MA20  ·  共 ' + bars.length + ' 根'))
      return h('div', { className: 'pos-ai-chart-body' },
        h('svg', { width: '100%', viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'xMidYMid meet', style: { display: 'block', height: 'auto' } }, nodes))
    }

    function aiFmt(value, digits = 2) {
      const n = Number(value)
      return Number.isFinite(n) ? n.toFixed(digits) : '—'
    }

    function aiPctText(value) {
      const n = Number(value)
      if (!Number.isFinite(n)) return '—'
      return (n > 0 ? '+' : '') + n.toFixed(2) + '%'
    }

    function aiClock(iso) {
      if (!iso) return ''
      const date = new Date(iso)
      if (!Number.isFinite(date.getTime())) return String(iso).slice(0, 16)
      const pad = (n) => String(n).padStart(2, '0')
      return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
    }

    // AI 回复常带 **加粗** / ### 小标题，转成 React 节点，避免把星号直接显示出来
    function aiRichText(text) {
      const lines = String(text || '').split('\n')
      return lines.map((line, i) => {
        let content = line
        let heading = false
        const headingMatch = /^#{1,6}\s+(.*)$/.exec(content)
        if (headingMatch) { content = headingMatch[1]; heading = true }
        const parts = []
        const bold = /\*\*(.+?)\*\*/g
        let last = 0
        let match = bold.exec(content)
        while (match) {
          if (match.index > last) parts.push(content.slice(last, match.index))
          parts.push(h('strong', { key: 'b' + i + '-' + parts.length }, match[1]))
          last = match.index + match[0].length
          match = bold.exec(content)
        }
        if (last < content.length) parts.push(content.slice(last))
        if (!parts.length) parts.push(' ')
        return h('div', { key: 'l' + i, style: heading ? { fontWeight: 600 } : undefined }, parts)
      })
    }

    function AiPage(props) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [net, setNet] = useState(readNet)
      const [netOpen, setNetOpen] = useState(false)
      const [selected, setSelected] = useState('')
      const [addOpen, setAddOpen] = useState(false)
      const [addQ, setAddQ] = useState('')
      const [addResults, setAddResults] = useState([])
      const [addSearching, setAddSearching] = useState(false)
      const [addChosen, setAddChosen] = useState(null)
      const [addPeriod, setAddPeriod] = useState('daily')
      const [addText, setAddText] = useState('')
      const [addBusy, setAddBusy] = useState(false)
      const [addError, setAddError] = useState('')
      const [promptOpen, setPromptOpen] = useState(false)
      const [promptDraft, setPromptDraft] = useState({})
      const [sectionsDraft, setSectionsDraft] = useState([])
      const [busy, setBusy] = useState(false)
      const [busyId, setBusyId] = useState('')
      const [busyLabel, setBusyLabel] = useState('')
      const [text, setText] = useState('')
      const [toast, setToast] = useState('')
      const [confirmDelete, setConfirmDelete] = useState('')
      const [viewMode, setViewMode] = useState(() => {
        try { return sessionStorage.getItem('pos.ai.view') === 'board' ? 'board' : 'single' } catch { return 'single' }
      })
      const [boardStatus, setBoardStatus] = useState({})
      const [boardRunning, setBoardRunning] = useState(false)
      const [chartOpen, setChartOpen] = useState(() => {
        try { return sessionStorage.getItem('pos.ai.chart') !== '0' } catch { return true }
      })
      const [chartPeriod, setChartPeriod] = useState('daily')
      const [chartData, setChartData] = useState(null)
      const [chartBusy, setChartBusy] = useState(false)
      const [chartError, setChartError] = useState('')
      const [chartSize, setChartSize] = useState(0)
      const [chartStart, setChartStart] = useState(0)
      const threadRef = useRef(null)
      const toastTimer = useRef(null)
      const boardStopRef = useRef(false)
      const chartSeqRef = useRef(0)

      const load = () => {
        fetch('/ai/state', { cache: 'no-store' })
          .then((r) => r.json())
          .then((json) => {
            if (!json.ok) throw new Error(json.error || '读取失败')
            setData(json.ai || { stocks: [], prompts: {} })
            setError('')
          })
          .catch((e) => setError(String(e.message || e)))
      }
      useEffect(() => { load() }, [])

      const showToast = (msg) => {
        setToast(msg)
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(''), 2600)
      }

      const act = async (type, payload) => {
        const res = await fetch('/ai/action', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type, payload })
        })
        const json = await res.json()
        if (!json.ok) throw new Error(json.error || '操作失败')
        setData(json.ai)
        setError('')
        return json
      }

      const stocks = data ? data.stocks || [] : []
      const prompts = data ? data.prompts || {} : {}
      const current = stocks.find((stock) => stock.id === selected) || stocks[0] || null
      const latestSnapshot = current && current.messages && current.messages.length
        ? current.messages.slice().reverse().find((message) => message.role === 'assistant' && message.snapshot) || null
        : null
      const board = (data && data.board) || { selection: { stockIds: [], periods: [] }, cells: {} }
      const boardSelection = board.selection || { stockIds: [], periods: [] }
      const boardSelectedIds = stocks
        .filter((stock) => (boardSelection.stockIds || []).includes(stock.id))
        .map((stock) => stock.id)
      const boardSelectedPeriods = AI_PERIOD_LIST
        .map((period) => period.key)
        .filter((key) => (boardSelection.periods || []).includes(key))
      const boardCells = board.cells || {}
      const boardTotalCells = boardSelectedIds.length * boardSelectedPeriods.length
      let boardMissing = 0
      for (const id of boardSelectedIds) {
        for (const key of boardSelectedPeriods) {
          const cell = boardCells[id + '|' + key]
          if (!cell || cell.failed) boardMissing++
        }
      }

      useEffect(() => {
        if (!data) return
        const list = data.stocks || []
        if (!list.length) { if (selected) setSelected(''); return }
        if (!list.some((stock) => stock.id === selected)) setSelected(list[0].id)
      }, [data])

      useEffect(() => {
        const el = threadRef.current
        if (el && typeof el.scrollHeight === 'number') el.scrollTop = el.scrollHeight
      })

      useEffect(() => {
        if (!addOpen) return undefined
        const query = addQ.trim()
        if (!query) { setAddResults([]); return undefined }
        let alive = true
        setAddSearching(true)
        const timer = setTimeout(async () => {
          try {
            const res = await fetch('/ai/action', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ type: 'searchStock', payload: { q: query } })
            })
            const json = await res.json()
            if (!alive) return
            if (!json.ok) throw new Error(json.error || '搜索失败')
            setAddResults((json.ai && json.ai.search && json.ai.search.results) || [])
            setAddError('')
          } catch (e) {
            if (alive) { setAddResults([]); setAddError(String(e.message || e)) }
          } finally {
            if (alive) setAddSearching(false)
          }
        }, 350)
        return () => { alive = false; clearTimeout(timer) }
      }, [addQ, addOpen])

      // 顶部 K 线：跟随股票/图表周期加载；不调用 AI（只取行情）
      useEffect(() => {
        if (!current || !chartOpen) return undefined
        const seq = ++chartSeqRef.current
        let alive = true
        setChartBusy(true)
        setChartError('')
        setChartData(null)
        fetch('/ai/chart?id=' + encodeURIComponent(current.id) + '&period=' + encodeURIComponent(chartPeriod), { cache: 'no-store' })
          .then((r) => r.json())
          .then((json) => {
            if (!alive || seq !== chartSeqRef.current) return
            if (!json.ok) throw new Error(json.error || '读取K线失败')
            setChartData(json.chart || null)
            setChartError('')
          })
          .catch((e) => {
            if (!alive || seq !== chartSeqRef.current) return
            setChartData(null)
            setChartError(String(e.message || e))
          })
          .finally(() => {
            if (alive && seq === chartSeqRef.current) setChartBusy(false)
          })
        return () => { alive = false }
      }, [selected, chartPeriod, chartOpen])

      // 图表默认窗口：日线 120 根 / 周线 60 / 月线 36 / 分时全部；可配合下方滑动条看更早
      useEffect(() => {
        if (!chartData) return
        const len = Array.isArray(chartData.bars)
          ? chartData.bars.length
          : (Array.isArray(chartData.points) ? chartData.points.length : 0)
        if (!len) return
        const fallback = chartData.period === 'daily' ? 120 : (chartData.period === 'weekly' ? 60 : (chartData.period === 'monthly' ? 36 : len))
        const nextSize = Math.max(10, Math.min(len, fallback))
        setChartSize(nextSize)
        setChartStart(Math.max(0, len - nextSize))
      }, [chartData])

      const toggleChart = () => {
        const next = !chartOpen
        setChartOpen(next)
        try { sessionStorage.setItem('pos.ai.chart', next ? '1' : '0') } catch { /* ignore */ }
      }

      const runAnalyze = async (id, period, extra) => {
        if (!id || busy) return
        setChartPeriod(period)
        setBusy(true)
        setBusyId(id)
        setBusyLabel(aiPeriodLabel(period))
        setError('')
        try {
          await act('analyze', { id, period, text: extra || '' })
        } catch (e) {
          setError(String(e.message || e))
        } finally {
          setBusy(false)
          setBusyId('')
          setBusyLabel('')
        }
      }

      const send = async () => {
        const raw = text.trim()
        if (!raw || !current || busy) return
        setText('')
        const hit = /@(分时|日线|周线|月线)/.exec(raw)
        if (hit) {
          const period = aiPeriodByLabel(hit[1])
          const cleaned = raw.replace(/@(分时|日线|周线|月线)/g, '').trim()
          await runAnalyze(current.id, period, cleaned)
          return
        }
        setBusy(true)
        setBusyId(current.id)
        setBusyLabel('对话')
        setError('')
        try {
          await act('ask', { id: current.id, text: raw })
        } catch (e) {
          setError(String(e.message || e))
        } finally {
          setBusy(false)
          setBusyId('')
          setBusyLabel('')
        }
      }

      const openAdd = () => {
        setAddQ('')
        setAddResults([])
        setAddSearching(false)
        setAddChosen(null)
        setAddText('')
        setAddPeriod('daily')
        setAddError('')
        setAddOpen(true)
      }

      const submitAdd = async () => {
        if (!addChosen || addBusy) return
        setAddBusy(true)
        setError('')
        try {
          const json = await act('addStock', {
            code: addChosen.code,
            name: addChosen.name,
            quoteId: addChosen.quoteId,
            market: addChosen.market
          })
          const nextStocks = (json.ai && json.ai.stocks) || []
          const created = nextStocks.find((stock) => stock.quoteId === addChosen.quoteId) || nextStocks[0]
          setAddOpen(false)
          if (created) {
            setSelected(created.id)
            await runAnalyze(created.id, addPeriod, addText.trim())
          }
        } catch (e) {
          setAddError(String(e.message || e))
        } finally {
          setAddBusy(false)
        }
      }

      const askRemove = async (id) => {
        if (confirmDelete !== id) { setConfirmDelete(id); return }
        setConfirmDelete('')
        try { await act('removeStock', { id }) } catch (e) { setError(String(e.message || e)) }
      }

      const openPrompts = () => {
        setPromptDraft(Object.assign({}, prompts))
        setSectionsDraft(((data && data.outputSections) || []).map((s) => Object.assign({}, s)))
        setPromptOpen(true)
      }

      const setView = (mode) => {
        setViewMode(mode)
        try { sessionStorage.setItem('pos.ai.view', mode) } catch { /* ignore */ }
      }

      const saveBoardSelection = async (stockIds, periods) => {
        try {
          await act('saveBoardSelection', { stockIds, periods })
        } catch (e) {
          showToast('保存选择失败：' + String(e.message || e))
        }
      }

      const toggleBoardStock = async (id) => {
        if (boardRunning) return
        const ids = boardSelection.stockIds || []
        const next = ids.includes(id) ? ids.filter((x) => x !== id) : ids.concat([id])
        await saveBoardSelection(next, boardSelection.periods || [])
      }

      const toggleBoardPeriod = async (key) => {
        if (boardRunning) return
        const periods = boardSelection.periods || []
        const next = periods.includes(key) ? periods.filter((x) => x !== key) : periods.concat([key])
        await saveBoardSelection(boardSelection.stockIds || [], next)
      }

      const boardSelectAll = async () => {
        if (boardRunning) return
        await saveBoardSelection(stocks.map((stock) => stock.id), boardSelection.periods || [])
      }

      const boardClear = async () => {
        if (boardRunning) return
        await saveBoardSelection([], boardSelection.periods || [])
      }

      // 逐格生成：前端并发 2 个，每个格子一次模型调用；缓存的格子不重复请求
      const runBoardTargets = async (targets, force) => {
        if (boardRunning || !targets || !targets.length) return
        setBoardRunning(true)
        boardStopRef.current = false
        const initial = {}
        targets.forEach((target) => { initial[target.key] = 'queued' })
        setBoardStatus(initial)
        let next = 0
        const worker = async () => {
          while (!boardStopRef.current) {
            const index = next++
            if (index >= targets.length) return
            const target = targets[index]
            setBoardStatus((prev) => Object.assign({}, prev, { [target.key]: 'running' }))
            try {
              const json = await act('analyzeBoardCell', { id: target.id, period: target.period, force: Boolean(force) })
              const cell = json && json.ai && json.ai.board && json.ai.board.cells && json.ai.board.cells[target.key]
              const failed = !cell || cell.failed === true
              setBoardStatus((prev) => Object.assign({}, prev, { [target.key]: failed ? 'failed' : 'done' }))
            } catch (e) {
              setBoardStatus((prev) => Object.assign({}, prev, { [target.key]: 'failed' }))
            }
          }
        }
        await Promise.all(Array.from({ length: Math.min(2, targets.length) }, () => worker()))
        setBoardStatus((prev) => {
          const kept = {}
          for (const key of Object.keys(prev)) {
            if (prev[key] !== 'queued' && prev[key] !== 'running') kept[key] = prev[key]
          }
          return kept
        })
        setBoardRunning(false)
        showToast(boardStopRef.current ? '已停止（进行中的请求会完成）' : '对比生成完成')
      }

      const runBoard = async (force) => {
        if (boardRunning) return
        const targets = []
        for (const id of boardSelectedIds) {
          for (const period of boardSelectedPeriods) {
            const key = id + '|' + period
            const cell = boardCells[key]
            if (!force && cell && !cell.failed) continue
            targets.push({ id, period, key })
          }
        }
        if (!targets.length) {
          showToast(force ? '还没有可重算的格子' : '没有需要生成的格子（都已缓存）')
          return
        }
        await runBoardTargets(targets, force)
      }

      // 输出结构编辑：改标题/说明、↑↓ 排序、增删
      const patchSection = (index, patch) => {
        setSectionsDraft(sectionsDraft.map((s, k) => (k === index ? Object.assign({}, s, patch) : s)))
      }
      const moveSection = (index, dir) => {
        const to = index + dir
        if (to < 0 || to >= sectionsDraft.length) return
        const next = sectionsDraft.slice()
        const item = next.splice(index, 1)[0]
        next.splice(to, 0, item)
        setSectionsDraft(next)
      }
      const removeSection = (index) => {
        if (sectionsDraft.length <= 1) return
        setSectionsDraft(sectionsDraft.filter((_, k) => k !== index))
      }
      const addSection = () => {
        setSectionsDraft(sectionsDraft.concat([{ id: 'sec-' + Date.now().toString(36), title: '新的一项', hint: '' }]))
      }

      const renderSnapshot = (snapshot) => {
        if (!snapshot) return null
        const ind = snapshot.indicators || {}
        const chips = []
        const add = (label, value) => {
          if (value === null || value === undefined || value === '' || value === '—') return
          chips.push([label, value])
        }
        add('现价', aiFmt(snapshot.price))
        add('涨跌', aiPctText(snapshot.changePct))
        add('均价', snapshot.avgPrice === null || snapshot.avgPrice === undefined ? null : aiFmt(snapshot.avgPrice))
        add('MA5', ind.ma5 === null || ind.ma5 === undefined ? null : aiFmt(ind.ma5))
        add('MA20', ind.ma20 === null || ind.ma20 === undefined ? null : aiFmt(ind.ma20))
        add('RSI6', ind.rsi6 === null || ind.rsi6 === undefined ? null : aiFmt(ind.rsi6, 1))
        add('RSI12', ind.rsi12 === null || ind.rsi12 === undefined ? null : aiFmt(ind.rsi12, 1))
        add('量比', ind.volRatio === null || ind.volRatio === undefined ? null : aiFmt(ind.volRatio, 2))
        return h('div', { className: 'pos-ai-data' },
          chips.map((pair, i) => h('span', { key: i, className: 'pos-ai-kv' }, pair[0] + ' ', h('b', null, pair[1]))),
          snapshot.asOf ? h('span', { key: 'asof', className: 'pos-ai-kv' }, '截至 ' + snapshot.asOf) : null
        )
      }

      const renderMessage = (message, index) => {
        const isUser = message.role === 'user'
        const cls = 'pos-ai-msg ' + (isUser ? 'user' : 'assistant') + (message.failed ? ' failed' : '')
        if (isUser) {
          return h('div', { key: message.id || index, className: cls },
            h('div', { className: 'pos-ai-bubble' }, message.text))
        }
        return h('div', { key: message.id || index, className: cls },
          h('div', { className: 'pos-ai-bubble' },
            h('div', { className: 'pos-ai-meta' },
              h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10 } }, aiPeriodLabel(message.period)),
              h('span', null, aiClock(message.at)),
              message.snapshot ? h('span', null, '行情：东方财富') : null
            ),
            renderSnapshot(message.snapshot),
            h('div', { className: 'pos-ai-text' }, aiRichText(message.text))
          )
        )
      }

      const renderComposer = () => h('div', { className: 'pos-ai-composer' },
        h('div', { className: 'pos-ai-periods' },
          h('span', { className: 'pos-muted' }, '分析的类别：'),
          AI_PERIOD_LIST.map((period) => h('button', {
            key: period.key,
            className: 'pos-mini',
            disabled: busy,
            title: '点一下：拉取最新' + period.label + '行情并让 AI 分析',
            onClick: () => runAnalyze(current.id, period.key, '')
          }, period.label)),
          h('span', { className: 'pos-muted' }, '点周期直接分析；也可以输入 @日线 再发送')
        ),
        h('div', { className: 'pos-ai-inputrow' },
          h('textarea', {
            className: 'pos-input pos-ai-textarea',
            value: text,
            placeholder: '补充你想让 AI 关注的点（可空），例如：重点看 RSI 和量能。Enter 发送，Shift+Enter 换行。',
            onChange: (e) => setText(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() }
            }
          }),
          h('button', { className: 'pos-btn primary', disabled: busy || !text.trim(), onClick: send }, busy ? '分析中…' : '发送')
        )
      )

      const renderChart = () => {
        const chartLen = chartData
          ? (Array.isArray(chartData.bars) ? chartData.bars.length : (Array.isArray(chartData.points) ? chartData.points.length : 0))
          : 0
        const size = chartLen ? Math.max(10, Math.min(chartSize || chartLen, chartLen)) : 0
        const maxStart = Math.max(0, chartLen - size)
        const start = Math.max(0, Math.min(chartStart || 0, maxStart))
        let visibleChart = chartData
        let rangeText = ''
        if (chartData && chartLen) {
          const seriesKey = Array.isArray(chartData.bars) ? 'bars' : 'points'
          const series = chartData[seriesKey].slice(start, start + size)
          visibleChart = Object.assign({}, chartData, {
            [seriesKey]: series,
            asOf: series.length ? series[series.length - 1].t : chartData.asOf
          })
          const firstT = series[0] && series[0].t ? String(series[0].t) : ''
          const lastT = series.length && series[series.length - 1].t ? String(series[series.length - 1].t) : ''
          rangeText = firstT + ' ~ ' + lastT
        }
        const changeSize = (raw) => {
          if (!chartLen) return
          const nextSize = Math.max(10, Math.min(Number(raw) || 10, chartLen))
          const nextMax = Math.max(0, chartLen - nextSize)
          setChartSize(nextSize)
          setChartStart(Math.min(start, nextMax))
        }
        return h('div', { className: 'pos-ai-chart' },
          h('div', { className: 'pos-ai-chart-head' },
            h('strong', null, 'K线'),
            h('div', { className: 'pos-ai-chart-periods' },
              AI_PERIOD_LIST.map((period) => h('button', {
                key: period.key,
                className: 'pos-mini' + (chartPeriod === period.key ? ' on' : ''),
                title: '切换K线周期（只换图，不调用 AI）',
                onClick: () => setChartPeriod(period.key)
              }, period.label))),
            h('span', { className: 'pos-muted', style: { fontSize: 11 } },
              chartBusy ? '加载中…' : (chartError ? '' : (chartData && chartData.asOf ? '截至 ' + chartData.asOf : ''))),
            h('button', { className: 'pos-link', style: { marginLeft: 'auto' }, onClick: toggleChart },
              chartOpen ? '收起K线' : '展开K线')
          ),
          chartOpen
            ? (chartError
                ? h('div', { className: 'pos-ai-chart-err' }, 'K线读取失败：' + chartError)
                : (chartData && visibleChart
                    ? h('div', null,
                        AiChart({ chart: visibleChart }),
                        h('div', { className: 'pos-ai-chart-controls' },
                          h('span', null, '显示'),
                          h('input', {
                            type: 'range',
                            className: 'pos-ai-range',
                            min: 10,
                            max: Math.max(10, chartLen),
                            step: 1,
                            value: size,
                            disabled: chartLen <= 10,
                            title: '调整显示的历史长度',
                            onChange: (e) => changeSize(e.target.value)
                          }),
                          h('span', { className: 'pos-ai-chart-range-label' }, size + ' / ' + chartLen + ' 根'),
                          h('span', null, '位置'),
                          h('input', {
                            type: 'range',
                            className: 'pos-ai-range',
                            min: 0,
                            max: Math.max(0, maxStart),
                            step: 1,
                            value: start,
                            disabled: maxStart === 0,
                            title: '拖动查看更早/更近的K线',
                            onChange: (e) => setChartStart(Math.max(0, Math.min(Number(e.target.value) || 0, maxStart)))
                          }),
                          h('button', {
                            className: 'pos-link',
                            style: { fontSize: 11 },
                            disabled: maxStart === 0 || start >= maxStart,
                            onClick: () => setChartStart(maxStart)
                          }, '回到最新'),
                          h('span', { style: { marginLeft: 'auto' } }, rangeText)))
                    : (chartBusy ? null : h('div', { className: 'pos-ai-chart-err' }, '暂无K线数据'))))
            : null
        )
      }

      const renderThread = () => h('div', { className: 'pos-ai-main' },
        h('div', { className: 'pos-ai-head' },
          h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } },
            h('strong', { style: { fontSize: 16 } }, current.name),
            h('span', { style: { fontSize: 12, color: '#667085' } }, current.code + (current.market ? ' · ' + current.market : '')),
            latestSnapshot ? h('span', { className: 'pos-chip ok', style: { height: 22, fontSize: 11 } },
              aiFmt(latestSnapshot.snapshot.price) + ' · ' + aiPctText(latestSnapshot.snapshot.changePct)) : null
          ),
          h('div', { style: { marginLeft: 'auto', display: 'flex', gap: 10, alignItems: 'center' } },
            h('span', { style: { fontSize: 11, color: '#98a2b3' } }, '行情：东方财富公开接口'),
            h('button', { className: 'pos-link danger', onClick: () => askRemove(current.id) },
              confirmDelete === current.id ? '再点一次确认删除' : '删除这只')
          )
        ),
        renderChart(),
        h('div', { className: 'pos-ai-thread', ref: threadRef },
          current.messages.length === 0
            ? h('div', { className: 'pos-ai-empty' }, '还没有分析记录。点下面的「日线 / 分时 / 周线」直接分析，或输入 @日线 再发送。')
            : null,
          current.messages.map(renderMessage),
          busy && busyId === current.id
            ? h('div', { className: 'pos-ai-msg assistant' },
                h('div', { className: 'pos-ai-bubble' },
                  h('div', { className: 'pos-ai-meta' }, h('span', null, '正在获取' + (busyLabel || '') + '数据')),
                  h('div', { className: 'pos-ai-text' }, '正在获取最新行情并让 AI 分析，请稍候…')))
            : null
        ),
        renderComposer()
      )

      const renderBoardCell = (stock, periodKey) => {
        const composite = stock.id + '|' + periodKey
        const cell = boardCells[composite]
        const state = boardStatus[composite] || (cell ? (cell.failed ? 'failed' : 'done') : 'empty')
        if (state === 'queued' || state === 'running') {
          return h('div', { className: 'pos-ai-cell' },
            h('div', { className: 'pos-ai-cell-state' }, state === 'running' ? '生成中…' : '排队中'))
        }
        if (state === 'failed' || (cell && cell.failed)) {
          return h('div', {
            className: 'pos-ai-cell',
            title: (cell && (cell.error || cell.lastError)) || '生成失败',
            onClick: () => {
              if (boardRunning) return
              runBoardTargets([{ id: stock.id, period: periodKey, key: composite }], true)
            }
          },
          h('div', { className: 'pos-ai-cell-note' }, '失败 · 点击重试'))
        }
        if (!cell) {
          return h('div', { className: 'pos-ai-cell' },
            h('div', { className: 'pos-ai-cell-state' }, '—'))
        }
        return h('div', {
          className: 'pos-ai-cell',
          title: '点击切到单股页 · 生成于 ' + aiClock(cell.at) +
            (cell.snapshot && cell.snapshot.asOf ? ' · 行情截至 ' + cell.snapshot.asOf : ''),
          onClick: () => {
            if (boardRunning) return
            setSelected(stock.id)
            setView('single')
          }
        },
        h('div', { className: 'pos-ai-cell-top' },
          h('span', { className: 'pos-ai-cell-concl' + aiVerdictClass(cell.conclusion) }, cell.conclusion || '—'),
          cell.action ? h('span', { className: 'pos-ai-cell-action' }, cell.action) : null),
        cell.key ? h('div', { className: 'pos-ai-cell-key' }, cell.key) : null,
        cell.lastError ? h('div', { className: 'pos-ai-cell-note', title: cell.lastError }, '上次重算失败，显示缓存') : null)
      }

      const renderBoard = () => {
        const rows = stocks.filter((stock) => boardSelectedIds.includes(stock.id))
        const cols = boardSelectedPeriods
        const statusValues = Object.values(boardStatus)
        const statusTotal = statusValues.length
        const statusDone = statusValues.filter((value) => value === 'done' || value === 'failed').length
        const hint = boardTotalCells
          ? '已选 ' + rows.length + ' 只 × ' + cols.length + ' 个周期 = ' + boardTotalCells + ' 格；每格 1 次 AI 调用（约 1~2 千 tokens，含行情与提示词）；已缓存 ' + (boardTotalCells - boardMissing) + ' 格' +
            (boardMissing
              ? '，点「开始生成」只算剩余的 ' + boardMissing + ' 格'
              : '，点「全部重算」才会重新调用')
          : '在左侧勾选股票、上面勾选周期，再点「开始生成」；每格调用 1 次 AI（约 1~2 千 tokens），生成过的格子会缓存，不会自动重复调用。'
        return h('div', { className: 'pos-ai-board' },
          h('div', { className: 'pos-ai-board-toolbar' },
            h('strong', { style: { fontSize: 14 } }, '对比面板'),
            h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '维度：'),
            AI_PERIOD_LIST.map((period) => h('button', {
              key: period.key,
              className: 'pos-mini' + (boardSelectedPeriods.includes(period.key) ? ' on' : ''),
              disabled: boardRunning,
              onClick: () => toggleBoardPeriod(period.key)
            }, period.label)),
            h('div', { style: { marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
              boardRunning
                ? h('button', { className: 'pos-mini', onClick: () => { boardStopRef.current = true; showToast('停止中…') } }, '停止')
                : null,
              h('button', {
                className: 'pos-btn primary',
                disabled: boardRunning || !rows.length || !cols.length || boardMissing === 0,
                title: '只生成还没有缓存（或上次失败）的格子',
                onClick: () => runBoard(false)
              }, boardRunning ? '生成中…' : (boardMissing > 0 ? '开始生成（' + boardMissing + ' 格）' : '开始生成')),
              h('button', {
                className: 'pos-btn',
                disabled: boardRunning || !rows.length || !cols.length,
                title: '忽略缓存，全部重新调用 AI（耗时/耗 token）',
                onClick: () => runBoard(true)
              }, '全部重算（' + boardTotalCells + ' 格）'))
          ),
          h('div', { className: 'pos-ai-board-hint' },
            hint + (boardRunning && statusTotal ? ' · 进行中 ' + statusDone + '/' + statusTotal : '')),
          !rows.length
            ? h('div', { className: 'pos-ai-empty' }, '在左侧勾选股票（可多选），再点「开始生成」。')
            : !cols.length
              ? h('div', { className: 'pos-ai-empty' }, '在上面勾选至少一个周期。')
              : h('div', { className: 'pos-ai-board-wrap' },
                  h('table', { className: 'pos-ai-board-table' },
                    h('thead', null,
                      h('tr', null,
                        h('th', { className: 'first' }, '股票名称'),
                        cols.map((key) => h('th', { key }, aiPeriodLabel(key))))),
                    h('tbody', null,
                      rows.map((stock) => h('tr', { key: stock.id },
                        h('td', { className: 'first' },
                          h('div', { className: 'pos-ai-board-row-name', title: stock.name }, stock.name),
                          h('div', { className: 'pos-ai-board-row-code' },
                            stock.code + (stock.market ? ' · ' + stock.market : ''))),
                        cols.map((key) => h('td', { key }, renderBoardCell(stock, key))))))))
        )
      }

      const renderAddModal = () => {
        if (!addOpen) return null
        return h(Modal, { title: '新增一只股票', maxWidth: 840, onClose: () => { if (!addBusy) setAddOpen(false) } },
          h('p', { className: 'pos-sub', style: { marginTop: 0 } },
            '先选股票，再选分析周期；确认后自动拉取最新行情，让 AI 给出分析建议。'),
          h('div', { className: 'pos-ai-box' },
            h('div', { className: 'pos-ai-box-title' }, '1. 选择股票（按代码或名称搜索）'),
            h('input', {
              className: 'pos-input',
              style: { width: '100%' },
              placeholder: '例如 600519 / 贵州茅台 / 宁德时代',
              value: addQ,
              onChange: (e) => { setAddQ(e.target.value); setAddChosen(null) }
            }),
            addSearching ? h('div', { style: { fontSize: 11, color: '#98a2b3', marginTop: 6 } }, '搜索中…') : null,
            addError ? h('div', { style: { fontSize: 11, color: '#b42318', marginTop: 6 } }, addError) : null,
            addQ.trim() && !addSearching && addResults.length === 0
              ? h('div', { style: { fontSize: 11, color: '#98a2b3', marginTop: 6 } }, '没搜到，换个代码或名称试试')
              : null,
            addResults.length
              ? h('div', { className: 'pos-ai-results' },
                  addResults.map((result) => h('div', {
                    key: result.quoteId,
                    className: 'pos-ai-result' + (addChosen && addChosen.quoteId === result.quoteId ? ' active' : ''),
                    onClick: () => setAddChosen(result)
                  },
                  h('strong', { style: { fontSize: 13 } }, result.name),
                  h('span', { style: { fontSize: 12, color: '#667085', marginLeft: 8 } },
                    result.code + (result.market ? ' · ' + result.market : '')),
                  addChosen && addChosen.quoteId === result.quoteId
                    ? h('span', { style: { marginLeft: 'auto', fontSize: 12, color: '#047857' } }, '已选择')
                    : null)))
              : null
          ),
          h('div', { className: 'pos-ai-box' },
            h('div', { className: 'pos-ai-box-title' }, '2. 让 AI 分析'),
            h('div', { className: 'pos-ai-periods' },
              AI_PERIOD_LIST.map((period) => h('button', {
                key: period.key,
                className: 'pos-mini' + (addPeriod === period.key ? ' on' : ''),
                onClick: () => setAddPeriod(period.key)
              }, period.label)),
              h('span', { className: 'pos-muted' }, '选日线会拉取最近 120 根日线')
            ),
            h('textarea', {
              className: 'pos-input pos-ai-textarea',
              placeholder: '（可选）补充要求，例如：重点看 RSI、量能和支撑位',
              value: addText,
              onChange: (e) => setAddText(e.target.value)
            }),
            h('div', { style: { fontSize: 11, color: '#98a2b3', marginTop: 6 } },
              '每个周期的默认分析要求，可以在左侧「分析提示词设置」里改。')
          ),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
            h('button', { className: 'pos-btn', disabled: addBusy, onClick: () => setAddOpen(false) }, '取消'),
            h('button', { className: 'pos-btn primary', disabled: !addChosen || addBusy || busy, onClick: submitAdd },
              addBusy ? '添加并分析中…' : '开始分析'))
        )
      }

      const renderPromptModal = () => {
        if (!promptOpen) return null
        return h(Modal, { title: '分析提示词', maxWidth: 880, onClose: () => setPromptOpen(false) },
          h('p', { className: 'pos-sub', style: { marginTop: 0 } },
            '每个周期一套分析要求；触发分析时会自动带上最新行情和指标。可用占位符：{股票} {代码} {周期}。'),
          AI_PERIOD_LIST.map((period) => h('div', { key: period.key, style: { marginBottom: 10 } },
            h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 4 } }, period.label),
            h('textarea', {
              className: 'pos-input pos-ai-textarea',
              style: { height: 84 },
              value: promptDraft[period.key] || '',
              onChange: (e) => setPromptDraft(Object.assign({}, promptDraft, { [period.key]: e.target.value }))
            })
          )),
          h('div', { style: { marginTop: 6, paddingTop: 10, borderTop: '1px solid #eef1f6' } },
            h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 2 } }, '输出结构（AI 按这个顺序写，每一项一段「标题：内容」）'),
            h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 8 } },
              '左侧股票卡片上的「结论 / 操作建议」是按这里的标题取的；改标题后旧分析仍能显示，只是按新标题取不到就退回整段。'),
            sectionsDraft.map((sec, i) => h('div', {
              key: sec.id || i,
              style: { display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }
            },
            h('span', { className: 'pos-muted', style: { fontSize: 11, width: 16 } }, String(i + 1)),
            h('input', {
              className: 'pos-input', style: { width: 110 }, value: sec.title,
              onChange: (e) => patchSection(i, { title: e.target.value })
            }),
            h('input', {
              className: 'pos-input', style: { flex: 1, minWidth: 220 },
              placeholder: '这一项要写什么（会拼进提示词）',
              value: sec.hint,
              onChange: (e) => patchSection(i, { hint: e.target.value })
            }),
            h('button', { className: 'pos-mini', disabled: i === 0, onClick: () => moveSection(i, -1) }, '↑'),
            h('button', { className: 'pos-mini', disabled: i === sectionsDraft.length - 1, onClick: () => moveSection(i, 1) }, '↓'),
            h('button', { className: 'pos-link danger', disabled: sectionsDraft.length <= 1, onClick: () => removeSection(i) }, '删'))),
            h('button', { className: 'pos-mini', onClick: addSection }, '+ 新增一项')),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
            h('button', {
              className: 'pos-btn',
              onClick: async () => {
                try {
                  const json = await act('resetPrompts')
                  const json2 = await act('resetOutputSections')
                  setPromptDraft(Object.assign({}, json.ai.prompts))
                  setSectionsDraft(((json2 && json2.ai && json2.ai.outputSections) || []).map((s) => Object.assign({}, s)))
                  showToast('已恢复默认值')
                } catch (e) { showToast('恢复失败：' + String(e.message || e)) }
              }
            }, '恢复默认'),
            h('button', { className: 'pos-btn', onClick: () => setPromptOpen(false) }, '取消'),
            h('button', {
              className: 'pos-btn primary',
              onClick: async () => {
                try {
                  const cleanSections = sectionsDraft.filter((s) => String(s.title || '').trim())
                  if (!cleanSections.length) { showToast('输出结构至少要留一项有标题的'); return }
                  await act('savePrompts', { prompts: promptDraft })
                  await act('saveOutputSections', { sections: cleanSections })
                  setPromptOpen(false)
                  showToast('已保存')
                } catch (e) { showToast('保存失败：' + String(e.message || e)) }
              }
            }, '保存'))
        )
      }

      return h('div', { className: 'pos-root pos-ai-root' },
        h('style', null, CSS),
        netOpen ? h(NetModal, {
          net,
          onChange: (next) => { setNet(next); writeNet(next) },
          onClose: () => setNetOpen(false)
        }) : null,
        h('div', { className: 'pos-wrap' },
          h('div', { className: 'pos-head' },
            h('div', null,
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' } },
                h(PageTabs, { tab: 'ai', onChange: props && props.onTab }),
                h('div', { className: 'pos-ai-modes', title: '单股：逐只对话；对比：多股票 × 多周期矩阵' },
                  h('button', {
                    className: 'pos-ai-mode' + (viewMode === 'single' ? ' on' : ''),
                    onClick: () => setView('single')
                  }, '单股'),
                  h('button', {
                    className: 'pos-ai-mode' + (viewMode === 'board' ? ' on' : ''),
                    onClick: () => setView('board')
                  }, '对比'))),
              h('p', { className: 'pos-sub' },
                '单股逐只对话；对比模式勾选多只股票 × 多个周期，AI 一起出关键字 · 数据来自东方财富公开接口')
            ),
            h('button', { className: 'pos-icon-btn', title: '联网设置', style: { marginLeft: 'auto' }, onClick: () => setNetOpen(true) }, '⚙')
          ),
          error ? h('div', { className: 'pos-error' }, error) : null,
          !data
            ? h('div', { className: 'pos-empty' }, '加载中…')
            : h('div', { className: 'pos-ai-layout' },
                h('div', { className: 'pos-ai-side' },
                  h('button', { className: 'pos-btn primary pos-ai-add', onClick: openAdd }, '＋ 新增一只股票'),
                  h('div', { className: 'pos-ai-count' }, stocks.length ? '共 ' + stocks.length + ' 只' : '还没有股票'),
                  viewMode === 'board'
                    ? h('div', { style: { display: 'flex', gap: 8, margin: '0 2px 6px', alignItems: 'center' } },
                        h('button', { className: 'pos-link', disabled: boardRunning, onClick: boardSelectAll }, '全选'),
                        h('button', { className: 'pos-link', disabled: boardRunning, onClick: boardClear }, '清空'),
                        h('span', { style: { fontSize: 10, color: '#98a2b3', marginLeft: 'auto' } }, '已选 ' + boardSelectedIds.length + ' 只'))
                    : null,
                  stocks.map((stock, index) => h('div', {
                    key: stock.id,
                    className: 'pos-ai-item' + (viewMode === 'board'
                      ? (boardSelectedIds.includes(stock.id) ? ' active' : '')
                      : (current && current.id === stock.id ? ' active' : '')),
                    draggable: viewMode !== 'board',
                    onDragStart: (e) => {
                      if (viewMode === 'board') return
                      try { e.dataTransfer.setData('text/plain', stock.id) } catch { /* ignore */ }
                    },
                    onDragOver: (e) => e.preventDefault(),
                    onDrop: async (e) => {
                      e.preventDefault()
                      let dragId = ''
                      try { dragId = e.dataTransfer.getData('text/plain') } catch { /* ignore */ }
                      if (!dragId || dragId === stock.id) return
                      try { await act('moveStock', { id: dragId, to: index }) } catch (err) { showToast('移动失败：' + (err.message || err)) }
                    },
                    onClick: () => {
                      if (viewMode === 'board') { toggleBoardStock(stock.id); return }
                      setSelected(stock.id); setConfirmDelete('')
                    }
                  },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
                    viewMode === 'board'
                      ? h('span', { className: 'pos-ai-check' + (boardSelectedIds.includes(stock.id) ? ' on' : '') },
                          boardSelectedIds.includes(stock.id) ? '✓' : '')
                      : null,
                    h('strong', { style: { fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, stock.name),
                    stock.messages && stock.messages.length
                      ? (busyId === stock.id
                          ? h('span', { style: { marginLeft: 'auto', fontSize: 10, color: '#2457d6' } }, '分析中…')
                          : h('span', { style: { marginLeft: 'auto', fontSize: 10, color: '#98a2b3' } },
                              aiClock(stock.messages[stock.messages.length - 1].at)))
                      : null),
                  h('div', { style: { fontSize: 11, color: '#667085' } },
                    stock.code + (stock.market ? ' · ' + stock.market : '')),
                  (() => {
                    const last = stock.messages && stock.messages[stock.messages.length - 1]
                    if (!last) return h('div', { style: { fontSize: 10, color: '#98a2b3' } }, '还没分析')
                    if (last.failed) return h('div', { style: { fontSize: 10, color: '#b42318', marginTop: 2 } }, '分析失败')
                    const text = String(last.text || '')
                    // 标题从「输出结构」里取（用户可能改过名字），取不到再退回默认四段
                    const schema = (data && data.outputSections) || []
                    const titles = schema.length
                      ? schema.map((s) => String(s.title || '').trim()).filter(Boolean)
                      : ['结论', '依据', '操作建议', '风险和失败']
                    const titleAlt = (titles.length ? titles : ['结论', '依据', '操作建议', '风险和失败'])
                      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
                    const section = (name) => {
                      const m = text.match(new RegExp(name + '[:：]\\s*([\\s\\S]*?)(?=\\n\\s*(?:' + titleAlt + ')[:：]|$)'))
                      return m ? m[1] : ''
                    }
                    const clean = (s) => String(s).replace(/[#*>`]/g, ' ').replace(/\s+/g, ' ').trim()
                    const conclTitle = titles[0] || '结论'
                    const advTitle = (schema.find((s) => /操作|建议/.test(String(s.title || ''))) || { title: '操作建议' }).title
                    const concl = clean(section(conclTitle) || text)
                    const adv = clean(section(advTitle))
                    const dirMatch = adv.match(/(持有|减仓|加仓|回补|买入|卖出|观望|止损|止盈|清仓)/)
                    const prices = Array.from(new Set((adv.match(/\d+(?:\.\d+)?/g) || []))).slice(0, 1)
                    // 第一行：当前情况（周期：结论）；第二行：简短操作建议
                    const stateLine = aiPeriodLabel(last.period) + '：' + (concl.slice(0, 30) || '—')
                    let actionLine = adv.split(/[。；;]/)[0].slice(0, 20)
                    if (!actionLine && dirMatch) actionLine = dirMatch[1]
                    if (prices.length && !actionLine.includes(prices[0])) actionLine += (actionLine ? ' · ' : '') + prices[0]
                    return h('div', { style: { marginTop: 3 } },
                      h('div', {
                        style: {
                          fontSize: 10, color: '#667085', lineHeight: 1.5,
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
                        }
                      }, stateLine),
                      h('div', {
                        style: {
                          fontSize: 10, color: '#2457d6', lineHeight: 1.5, marginTop: 1,
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
                        }
                      }, '操作：' + (actionLine || '待定')))
                  })()
                  )),
                  stocks.length ? null : h('div', { style: { fontSize: 11, color: '#98a2b3', padding: '8px 2px', lineHeight: 1.7 } },
                    '点上面的按钮，输入代码或名称，选好后让 AI 分析。'),
                  h('div', { style: { marginTop: 'auto', paddingTop: 10, borderTop: '1px solid #eef1f6' } },
                    h('button', { className: 'pos-link', onClick: openPrompts }, '分析提示词设置'),
                    h('button', {
                      className: 'pos-link', style: { marginLeft: 10 },
                      onClick: async () => {
                        try {
                          const r = await act('probe')
                          const p = r && r.ai && r.ai.netProbe
                          if (!p) { showToast('自检完成'); return }
                          showToast(p.ok ? '网络正常（' + p.ms + 'ms）' : '网络异常：' + p.error)
                        } catch (err) {
                          showToast('自检失败：' + (err.message || err))
                        }
                      }
                    }, '网络自检'))
                ),
                viewMode === 'board'
                  ? renderBoard()
                  : current
                    ? renderThread()
                    : h('div', { className: 'pos-ai-main' },
                        h('div', { className: 'pos-ai-empty' }, '左侧「新增一只股票」开始；每只股票一个页面。'))
              )
        ),
        renderAddModal(),
        renderPromptModal(),
        toast ? h('div', { className: 'pos-toast' }, toast) : null
      )
    }

    function Workbench() {
      // 记住上次停留的顶层页签（存在 sessionStorage：刷新/切走后还在，DSH 重启后恢复默认）
      const readTab = () => {
        const visible = readTabs()
        try {
          const v = sessionStorage.getItem('pos.workbench.tab')
          if (v && visible[v]) return v
        } catch { /* ignore */ }
        const first = TAB_ITEMS.find((item) => visible[item.key])
        return first ? first.key : 'positions'
      }
      const [tab, setTab0] = useState(readTab)
      const setTab = (next) => {
        setTab0(next)
        try { sessionStorage.setItem('pos.workbench.tab', next) } catch { /* ignore */ }
      }
      useEffect(() => {
        const onSettingsClose = () => {
          const visible = readTabs()
          if (visible[tab]) return
          const first = TAB_ITEMS.find((item) => visible[item.key])
          if (first) setTab(first.key)
        }
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener(SETTINGS_CLOSE_EVENT, onSettingsClose)
        return () => {
          if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener(SETTINGS_CLOSE_EVENT, onSettingsClose)
        }
      }, [tab])
      // 各页面各自挂载一次、用 display 切换：来回切页签不再重新拉数据
      return h('div', { style: { position: 'relative', height: '100%', minHeight: 0 } },
        h('div', { style: { position: 'absolute', inset: 0, display: tab === 'positions' ? 'block' : 'none' } }, h(Page, { onTab: setTab })),
        h('div', { style: { position: 'absolute', inset: 0, display: tab === 'dividend' ? 'block' : 'none' } }, h(DividendPage, { onTab: setTab })),
        h('div', { style: { position: 'absolute', inset: 0, display: tab === 'theory' ? 'block' : 'none' } }, h(TheoryPage, { onTab: setTab })),
        h('div', { style: { position: 'absolute', inset: 0, display: tab === 'market' ? 'block' : 'none' } }, h(MarketPage, { onTab: setTab })),
        h('div', { style: { position: 'absolute', inset: 0, display: tab === 'ai' ? 'block' : 'none' } }, h(AiPage, { onTab: setTab })))
    }

    /* ------------------------------------------------------------ 大盘环境 */
    const MARKET_LEVEL_STYLES = {
      3: { color: '#047857', bg: '#e8f7f0', border: '#b7e4cf' },
      2: { color: '#1d4ac0', bg: '#eef4ff', border: '#c7d7fe' },
      1: { color: '#b54708', bg: '#fffaeb', border: '#fedf89' },
      0: { color: '#b42318', bg: '#fef3f2', border: '#fecdca' }
    }
    const marketCheckShort = (c) => {
      const label = String((c && c.label) || '')
      if (c && c.key === 'ma20Rising') return label.replace(' 向上', ' 向下')
      return label.replace(' > ', '<')
    }
    const marketClone = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v))
    const fmtMarketNum = (v, digits = 2) => (Number.isFinite(Number(v)) ? Number(v).toFixed(digits) : '—')
    const fmtMarketPct = (v) => (Number.isFinite(Number(v)) ? (Number(v) >= 0 ? '+' : '') + Number(v).toFixed(2) + '%' : '—')

    function MarketPage(props) {
      const [data, setData] = useState(null)
      const [draft, setDraft] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [net, setNet] = useState(readNet)
      const [netOpen, setNetOpen] = useState(false)
      const [rulesOpen, setRulesOpen] = useState(false)
      const [historyDays, setHistoryDays] = useState(60)
      const [dayDetail, setDayDetail] = useState(null)
      const [toast, setToast] = useState('')
      const [addOpen, setAddOpen] = useState(false)
      const [addForm, setAddForm] = useState({ name: '', code: '', market: 'SH', secid: '', tencent: '', role: 'ref' })
      const toastTimer = useRef(null)

      const showToast = (msg) => {
        setToast(msg)
        try { if (toastTimer.current) clearTimeout(toastTimer.current) } catch { /* ignore */ }
        toastTimer.current = setTimeout(() => setToast(''), 2800)
      }
      const acceptMarket = (market) => {
        setData((prev) => Object.assign({}, prev || {}, { market }))
        setDraft(market && market.config ? marketClone(market.config) : null)
      }
      const load = () => {
        setBusy(true)
        setError('')
        fetch('/market/state', { cache: 'no-store' })
          .then((res) => res.json())
          .then((json) => {
            if (!json.ok) throw new Error(json.error || '读取失败')
            acceptMarket(json.market)
          })
          .catch((err) => setError(String(err.message || err)))
          .finally(() => setBusy(false))
      }
      useEffect(() => { load() }, [])

      const act = async (type, payload) => {
        setBusy(true)
        setError('')
        try {
          const res = await fetch('/market/action', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ type, payload })
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '操作失败')
          if (json.market) acceptMarket(json.market)
          return json
        } catch (err) {
          setError(String(err.message || err))
          return null
        } finally {
          setBusy(false)
        }
      }
      const patchDraft = (fn) => setDraft((prev) => {
        if (!prev) return prev
        const next = marketClone(prev)
        fn(next)
        return next
      })
      const addBenchmark = () => {
        if (!draft) return
        const name = String(addForm.name || '').trim()
        const code = String(addForm.code || '').replace(/\D/g, '')
        if (!name && !code) { showToast('请填写基准名称或代码'); return }
        const marketCode = addForm.market === 'SZ' ? 'SZ' : 'SH'
        const id = 'custom-' + Date.now().toString(36)
        const next = marketClone(draft)
        next.benchmarks = (next.benchmarks || []).concat([{
          id,
          name: name || code,
          code,
          market: marketCode,
          secid: String(addForm.secid || '').trim() || ((marketCode === 'SZ' ? '0.' : '1.') + code),
          tencent: String(addForm.tencent || '').trim() || ((marketCode === 'SZ' ? 'sz' : 'sh') + code),
          role: addForm.role || 'ref',
          enabled: true,
          datasetId: 'ds-market-' + (code || id)
        }])
        setDraft(next)
        setAddOpen(false)
        setAddForm({ name: '', code: '', market: 'SH', secid: '', tencent: '', role: 'ref' })
        showToast('已加入草稿，点「保存配置」后生效')
      }
      const removeBenchmark = (index) => {
        if (!draft) return
        const b = (draft.benchmarks || [])[index]
        if (!b) return
        if (window.confirm('从配置里移除「' + b.name + '」？（只删配置，不删数据集）')) {
          patchDraft((d) => { d.benchmarks.splice(index, 1) })
        }
      }
      const saveConfig = async () => {
        if (!draft) return
        const res = await act('saveMarketConfig', { config: draft })
        if (res) showToast(res.warnings && res.warnings.length ? ('已保存（' + res.warnings.length + ' 处非法值已回退默认）') : '已保存')
      }
      const updateBars = async (benchmarkId) => {
        const res = await act('updateMarketBars', { benchmarkId })
        if (res && res.update) {
          const u = res.update
          showToast('已更新 ' + u.name + '：' + u.rows + ' 行（新增 ' + u.added + '，覆盖 ' + u.updated + '）· 最新 ' + u.latestDate + ' · ' + u.source)
        } else {
          showToast('更新失败，原因见上方提示')
        }
      }
      const resetConfig = () => {
        if (!window.confirm('恢复默认大盘配置？（基准 / 规则 / 全局过滤会被重置，不删数据集）')) return
        act('resetMarketConfig', {}).then((res) => { if (res) showToast('已恢复默认配置') })
      }

      const market = data && data.market
      if (!market) {
        return h('div', { className: 'pos-root' },
          h('style', null, CSS),
          h('div', { className: 'pos-wrap' },
            h('div', { className: 'pos-head' },
              h('div', null,
                h(PageTabs, { tab: 'market', onChange: props && props.onTab }),
                h('p', { className: 'pos-sub' }, '用规则读大盘日线：档位 / 仓位上限 / 历史环境。'))),
            error ? h('div', { className: 'pos-error' }, error) : h('div', { className: 'pos-empty' }, '加载中…'),
            error ? h('button', { className: 'pos-btn', style: { marginTop: 10 }, onClick: load }, '重试') : null))
      }

      const current = market.current
      const config = draft || market.config
      const levelsCfg = config.levels || {}
      const liveById = {}
      for (const b of market.benchmarks || []) liveById[b.id] = b
      const mainB = (market.benchmarks || []).find((b) => b.role === 'main' && b.enabled)
        || (market.benchmarks || []).find((b) => b.role === 'main')
      const histAll = (market.history || []).slice().reverse()
      const histShown = histAll.slice(0, historyDays)
      const netMarketOn = net.market !== false
      const exportHistoryCsv = () => {
        try {
          const esc = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"'
          const header = ['日期', '档位', '名称', '基础分', '收盘', '涨跌%', '标签', '理由']
          const lines = [header].concat(histShown.map((item) => [
            item.asOf || item.date || '',
            item.levelCode || '',
            item.levelName || '',
            item.score === null || item.score === undefined ? '' : item.score + '/4',
            item.close === null || item.close === undefined ? '' : item.close,
            item.changePct === null || item.changePct === undefined ? '' : item.changePct,
            (item.tags || []).join('/'),
            (item.reasons || []).join('；')
          ])).map((r) => r.map(esc).join(','))
          const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = '大盘环境历史_' + ((histShown[0] && (histShown[0].asOf || histShown[0].date)) || '历史') + '.csv'
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)
          setTimeout(() => URL.revokeObjectURL(url), 1000)
          showToast('已导出 ' + histShown.length + ' 天环境历史（CSV）')
        } catch (err) {
          showToast('导出失败：' + (err.message || err))
        }
      }

      const ruleNum = (label, value, onChange) => h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 12, marginBottom: 6, fontSize: 12 } },
        h('span', { className: 'pos-muted' }, label),
        h('input', {
          className: 'pos-input num', type: 'number', step: 'any', style: { width: 80 },
          value: value === undefined || value === null ? '' : value,
          onChange: (e) => onChange(e.target.value === '' ? '' : Number(e.target.value))
        }))
      const ruleCheck = (label, checked, onChange) => h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 12, marginBottom: 6, fontSize: 12 } },
        h('input', { type: 'checkbox', checked: checked !== false, onChange: (e) => onChange(e.target.checked) }),
        h('span', null, label))

      const detailModal = dayDetail ? h(Modal, { title: '环境详情 · ' + (dayDetail.asOf || dayDetail.date || ''), onClose: () => setDayDetail(null), maxWidth: 660 },
        h('div', { style: { fontSize: 13 } },
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' } },
            h('strong', null, (dayDetail.levelCode || '—') + ' ' + (dayDetail.levelName || '数据不足')),
            h('span', { className: 'pos-muted' }, '基础分 ' + (dayDetail.score === null || dayDetail.score === undefined ? '—' : dayDetail.score + '/4') + ' · 基础档 L' + (dayDetail.baseLevel === null || dayDetail.baseLevel === undefined ? '—' : dayDetail.baseLevel)),
            h('span', { className: 'pos-muted', style: { marginLeft: 'auto' } }, '收盘 ' + fmtMarketNum(dayDetail.close) + ' · ' + fmtMarketPct(dayDetail.changePct))),
          (dayDetail.checks || []).map((c) => h('div', { key: c.key, style: { fontSize: 12, padding: '2px 0' } }, (c.pass ? '✓ ' : '✗ ') + c.label + '：' + fmtMarketNum(c.actual) + ' / ' + fmtMarketNum(c.target))),
          (dayDetail.modifiers || []).filter((m) => m.enabled !== false).map((m) => h('div', { key: m.key, style: { fontSize: 12, padding: '2px 0' } },
            (m.hit ? '● ' : '○ ') + m.label + (m.hit && m.delta ? '（' + m.delta + ' 档）' : '') + '：' + (m.detail || ''))),
          (dayDetail.reasons || []).length ? h('div', { style: { marginTop: 8 } },
            h('div', { style: { fontSize: 12, fontWeight: 600, color: '#344054' } }, '理由'),
            dayDetail.reasons.map((r, i) => h('div', { key: i, style: { fontSize: 12, color: '#475467', padding: '1px 0' } }, '· ' + r))) : null,
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 12 } },
            h('button', { className: 'pos-btn', onClick: () => setDayDetail(null) }, '关闭'))))
        : null

      return h('div', { className: 'pos-root' },
        h('style', null, CSS),
        netOpen ? h(NetModal, {
          net,
          onChange: (next) => { setNet(next); writeNet(next) },
          onClose: () => setNetOpen(false)
        }) : null,
        detailModal,
        toast ? h('div', { className: 'pos-toast' }, toast) : null,
        h('div', { className: 'pos-wrap' },
          h('div', { className: 'pos-head' },
            h('div', null,
              h(PageTabs, { tab: 'market', onChange: props && props.onTab }),
              h('p', { className: 'pos-sub' }, '用规则读大盘日线：档位 / 仓位上限 / 历史环境。第一版只做日线；策略卡回测接入环境过滤在 0.52.0。')),
            h('div', { className: 'pos-head-actions' },
              h('button', { className: 'pos-icon-btn', title: '联网设置', onClick: () => setNetOpen(true) }, '⚙'),
              h('button', { className: 'pos-btn', disabled: busy, onClick: load }, '重新读取'))),
          error ? h('div', { className: 'pos-error' }, error) : null,
          (market.warnings || []).length
            ? h('div', { className: 'pos-note' }, '配置已回退默认（' + market.warnings.length + ' 处）：' + market.warnings.join('；'))
            : null,

          h('div', { className: 'pos-card pos-mkt-section' },
            h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
              h('strong', { style: { fontSize: 14 } }, '今日环境'),
              current && current.level !== null
                ? h('span', {
                    className: 'pos-mkt-level',
                    style: {
                      color: (MARKET_LEVEL_STYLES[current.level] || MARKET_LEVEL_STYLES[0]).color,
                      background: (MARKET_LEVEL_STYLES[current.level] || MARKET_LEVEL_STYLES[0]).bg,
                      borderColor: (MARKET_LEVEL_STYLES[current.level] || MARKET_LEVEL_STYLES[0]).border
                    }
                  }, current.levelCode + ' ' + current.levelName)
                : h('span', { className: 'pos-mkt-level', style: { color: '#667085', background: '#f8fafc', borderColor: '#dde3ee' } }, '数据不足'),
              current && current.level !== null ? h('span', { className: 'pos-muted' }, '仓位上限 ' + Math.round(Number(current.positionCap || 0) * 100) + '%') : null,
              h('span', { className: 'pos-muted', style: { marginLeft: 'auto', fontSize: 12 } }, '截至 ' + ((current && current.asOf) || '—')),
              h('button', { className: 'pos-mini', onClick: () => setRulesOpen(!rulesOpen) }, '规则：档位设置 ' + (rulesOpen ? '▾' : '▸'))),
            mainB ? h('div', { style: { marginTop: 6, fontSize: 13, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
              h('strong', null, mainB.name),
              h('span', null, fmtMarketNum(current && current.close)),
              h('span', { style: { color: Number(current && current.changePct) >= 0 ? '#b42318' : '#047857' } }, fmtMarketPct(current && current.changePct)),
              (market.benchmarks || []).filter((b) => b.enabled && b.role !== 'main').map((b) => h('span', { key: b.id, className: 'pos-muted', style: { fontSize: 12 } },
                (b.role === 'aux' ? '辅 ' : '参考 ') + b.name + '：' + (b.status && b.status.hasData ? (b.status.latestDate + ' · ' + b.status.rows + ' 行') : '数据待更新')))) : null,
            !market.hasMain ? h('div', { className: 'pos-note' }, '先启用一个主基准：在下方基准行勾「启用」并把角色设为「主基准」，然后保存配置。') : null,
            current && current.tags && current.tags.length
              ? h('div', { className: 'pos-chips', style: { marginTop: 8 } }, current.tags.map((t) => h('span', { key: t, className: 'pos-chip' }, t)))
              : null,
            current && current.checks && current.checks.length
              ? h('div', { style: { marginTop: 8, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '3px 14px' } },
                  current.checks.map((c) => h('div', { key: c.key, style: { fontSize: 12, color: c.pass ? '#344054' : '#98a2b3' } },
                    (c.pass ? '✓ ' : '✗ ') + c.label + '：' + fmtMarketNum(c.actual) + ' / ' + fmtMarketNum(c.target))))
              : null,
            current && current.modifiers && current.modifiers.length
              ? h('div', { style: { marginTop: 8, fontSize: 12 } },
                  current.modifiers.filter((m) => m.enabled !== false).map((m) => h('div', { key: m.key, style: { color: m.hit ? '#b42318' : '#475467', padding: '1px 0' } },
                    (m.hit ? '● ' : '○ ') + m.label + (m.hit && m.delta ? '（' + m.delta + ' 档）' : '') + '：' + (m.detail || ''))))
              : null,
            current && current.reasons && current.reasons.length
              ? h('details', { style: { marginTop: 8, fontSize: 12 } },
                  h('summary', { style: { cursor: 'pointer', color: '#2457d6' } }, '理由（' + current.reasons.length + ' 条）'),
                  current.reasons.map((r, i) => h('div', { key: i, style: { color: '#475467', padding: '1px 0' } }, '· ' + r)))
              : null,
            h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 8 } },
              '结论版本 ' + ((current && current.version) || market.version || 'market-v1') + ' · 配置指纹 ' + ((current && current.configHash) || market.configHash || '—')
              + ' · 环境按当前配置与已存日线现算，改配置后历史结论会变')),

          h('div', { className: 'pos-card pos-mkt-section' },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
              h('strong', { style: { fontSize: 13, fontWeight: 700 } }, '基准'),
              h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '主基准决定档位；辅基准走弱参与降档修正；参考只展示'),
              h('div', { style: { marginLeft: 'auto', display: 'flex', gap: 6 } },
                h('button', { className: 'pos-mini', onClick: () => setAddOpen(!addOpen) }, '＋ 添加基准'),
                h('button', { className: 'pos-btn', disabled: busy, onClick: resetConfig }, '恢复默认'),
                h('button', { className: 'pos-btn primary', disabled: busy, onClick: saveConfig }, '保存配置'))),
            (config.benchmarks || []).map((b, i) => {
              const live = liveById[b.id] || {}
              const st = live.status || { rows: 0, latestDate: '', datasetName: '' }
              const dsKnown = (market.datasets || []).some((x) => x.id === b.datasetId)
              return h('div', { key: b.id || i, style: { borderTop: '1px solid #eef1f6', padding: '8px 0', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
                h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 } },
                  h('input', { type: 'checkbox', checked: b.enabled !== false, onChange: (e) => patchDraft((d) => { d.benchmarks[i].enabled = e.target.checked }) }),
                  h('span', null, '启用')),
                h('input', { className: 'pos-input', style: { width: 120 }, value: b.name || '', title: '基准名称', onChange: (e) => patchDraft((d) => { d.benchmarks[i].name = e.target.value }) }),
                h('select', {
                  className: 'pos-select', title: '角色', value: b.role || 'ref',
                  onChange: (e) => patchDraft((d) => {
                    const role = e.target.value
                    if (role === 'main') {
                      for (let j = 0; j < d.benchmarks.length; j++) {
                        if (j !== i && d.benchmarks[j].role === 'main') d.benchmarks[j].role = 'aux'
                      }
                    }
                    d.benchmarks[i].role = role
                  })
                },
                  h('option', { value: 'main' }, '主基准'), h('option', { value: 'aux' }, '辅基准'), h('option', { value: 'ref' }, '参考')),
                h('input', { className: 'pos-input', style: { width: 84 }, value: b.code || '', title: '代码', onChange: (e) => patchDraft((d) => { d.benchmarks[i].code = e.target.value }) }),
                h('input', { className: 'pos-input', style: { width: 96 }, value: b.secid || '', title: '东财 secid（如 0.399001）', placeholder: 'secid', onChange: (e) => patchDraft((d) => { d.benchmarks[i].secid = e.target.value }) }),
                h('input', { className: 'pos-input', style: { width: 88 }, value: b.tencent || '', title: '腾讯代码（如 sz399001）', placeholder: '腾讯代码', onChange: (e) => patchDraft((d) => { d.benchmarks[i].tencent = e.target.value }) }),
                h('select', { className: 'pos-select', style: { maxWidth: 200 }, title: '数据源数据集（可指向数据库页导入的指数日线）', value: b.datasetId || '', onChange: (e) => patchDraft((d) => { d.benchmarks[i].datasetId = e.target.value }) },
                  h('option', { value: '' }, '（默认自动数据集）'),
                  b.datasetId && !dsKnown ? h('option', { value: b.datasetId }, b.datasetId + '（未创建）') : null,
                  (market.datasets || []).map((ds) => h('option', { key: ds.id, value: ds.id }, ds.name + '（' + (ds.rowCount || 0) + ' 行）'))),
                h('span', { className: 'pos-muted', style: { fontSize: 11 } },
                  st.rows ? ('最新 ' + st.latestDate + ' · ' + st.rows + ' 行' + (st.datasetName ? ' · ' + st.datasetName : '')) : '数据待更新'),
                h('button', {
                  className: 'pos-mini',
                  disabled: busy || !netMarketOn,
                  title: netMarketOn ? '联网抓取日线（东方财富，失败自动回退腾讯）' : '已关闭「大盘页允许联网」：到 ⚙ 打开，或到数据库页导入指数日线 CSV 后在左侧指定数据集',
                  onClick: () => updateBars(b.id)
                }, busy ? '更新中…' : '更新数据'),
                h('button', { className: 'pos-link danger', onClick: () => removeBenchmark(i) }, '删除'))
            }),
            addOpen ? h('div', { style: { borderTop: '1px solid #eef1f6', paddingTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
              h('input', { className: 'pos-input', style: { width: 140 }, placeholder: '名称（如 汽车零部件）', value: addForm.name, onChange: (e) => setAddForm(Object.assign({}, addForm, { name: e.target.value })) }),
              h('input', { className: 'pos-input', style: { width: 80 }, placeholder: '代码', value: addForm.code, onChange: (e) => setAddForm(Object.assign({}, addForm, { code: e.target.value })) }),
              h('select', { className: 'pos-select', value: addForm.market, onChange: (e) => setAddForm(Object.assign({}, addForm, { market: e.target.value })) },
                h('option', { value: 'SH' }, 'SH'), h('option', { value: 'SZ' }, 'SZ')),
              h('input', { className: 'pos-input', style: { width: 110 }, placeholder: 'secid（1.000300）', value: addForm.secid, onChange: (e) => setAddForm(Object.assign({}, addForm, { secid: e.target.value })) }),
              h('input', { className: 'pos-input', style: { width: 100 }, placeholder: '腾讯代码', value: addForm.tencent, onChange: (e) => setAddForm(Object.assign({}, addForm, { tencent: e.target.value })) }),
              h('select', { className: 'pos-select', value: addForm.role, onChange: (e) => setAddForm(Object.assign({}, addForm, { role: e.target.value })) },
                h('option', { value: 'ref' }, '参考'), h('option', { value: 'aux' }, '辅基准'), h('option', { value: 'main' }, '主基准')),
              h('button', { className: 'pos-btn primary', onClick: addBenchmark }, '确定添加')) : null,
            h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 6 } },
              '指数 secid 显式保存（不要用股票代码自动判断，000300 应为 1.000300）。也可到「数据库」页导入指数日线 CSV，再在对应基准行选为数据源。')),

          h('div', { className: 'pos-card pos-mkt-section' },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
              h('strong', { style: { fontSize: 13, fontWeight: 700 } }, '环境历史'),
              h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '逐日按当天及以前的日线计算，不使用未来数据'),
              h('select', { className: 'pos-select', style: { marginLeft: 'auto' }, value: historyDays, onChange: (e) => setHistoryDays(Number(e.target.value)) },
                h('option', { value: 60 }, '最近 60 日'), h('option', { value: 120 }, '最近 120 日'), h('option', { value: 250 }, '最近 250 日')),
              h('button', { className: 'pos-mini', disabled: !histShown.length, onClick: exportHistoryCsv }, '导出 CSV')),
            histShown.length
              ? h('div', { className: 'pos-table-wrap', style: { maxHeight: 360, overflow: 'auto' } },
                  h('table', { className: 'pos-table' },
                    h('thead', null, h('tr', null, ['日期', '档位', '收盘', '涨跌%', '摘要'].map((t) => h('th', { key: t }, t)))),
                    h('tbody', null, histShown.map((item) => {
                      const fails = (item.checks || []).filter((c) => !c.pass).map(marketCheckShort)
                      const summary = (item.score === null || item.score === undefined ? '数据不足' : item.score + '/4') + (fails.length ? ' · ' + fails.join(' ') : '')
                      return h('tr', { key: item.asOf || item.date, style: { cursor: 'pointer' }, onClick: () => setDayDetail(item) },
                        h('td', null, item.asOf || item.date || '—'),
                        h('td', null, (item.levelCode || '—') + ' ' + (item.levelName || '')),
                        h('td', null, fmtMarketNum(item.close)),
                        h('td', null, fmtMarketPct(item.changePct)),
                        h('td', null, summary))
                    }))))
              : h('div', { className: 'pos-muted', style: { fontSize: 12 } }, '还没有可算的环境历史：先给主基准「更新数据」，或到数据库页导入指数日线 CSV 后在基准行指定数据集。'),
            h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 6 } }, '点某一行看当天完整理由。')),

          h('div', { className: 'pos-card pos-mkt-section' },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h('strong', { style: { fontSize: 13, fontWeight: 700 } }, '规则与档位设置'),
              h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '默认收起；改完点「保存配置」即时重算历史与当前'),
              h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => setRulesOpen(!rulesOpen) }, rulesOpen ? '收起 ▾' : '展开 ▸')),
            rulesOpen ? h('div', { style: { marginTop: 10 } },
              h('div', { style: { fontSize: 12, fontWeight: 600, color: '#344054', marginBottom: 6 } }, '基础分检查（主基准日线）'),
              h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center' } },
                ruleNum('短均线 MA', config.rules.maShort, (v) => patchDraft((d) => { d.rules.maShort = v })),
                ruleNum('长均线 MA', config.rules.maLong, (v) => patchDraft((d) => { d.rules.maLong = v })),
                ruleNum('斜率回看（根）', config.rules.slopeLookback, (v) => patchDraft((d) => { d.rules.slopeLookback = v }))),
              h('div', { style: { fontSize: 12, fontWeight: 600, color: '#344054', marginBottom: 6 } }, '修正项（只降不升）'),
              h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center' } },
                ruleCheck('急跌保护', config.rules.crash.enabled, (v) => patchDraft((d) => { d.rules.crash.enabled = v })),
                ruleNum('单日跌幅≤(%)', config.rules.crash.dayDropPct, (v) => patchDraft((d) => { d.rules.crash.dayDropPct = v })),
                ruleNum('5日累计≤(%)', config.rules.crash.ret5Pct, (v) => patchDraft((d) => { d.rules.crash.ret5Pct = v }))),
              h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center' } },
                ruleCheck('辅基准走弱', config.rules.auxWeak.enabled, (v) => patchDraft((d) => { d.rules.auxWeak.enabled = v })),
                ruleCheck('过热保护', config.rules.overheat.enabled, (v) => patchDraft((d) => { d.rules.overheat.enabled = v })),
                ruleNum('20日涨幅≥(%)', config.rules.overheat.ret20Pct, (v) => patchDraft((d) => { d.rules.overheat.ret20Pct = v })),
                ruleNum('偏离MA20≥(%)', config.rules.overheat.ma20BiasPct, (v) => patchDraft((d) => { d.rules.overheat.ma20BiasPct = v }))),
              h('div', { className: 'pos-muted', style: { fontSize: 11, marginBottom: 8 } },
                '分时确认（0.54.0 才接入，目前只用日线）：' + (config.rules.intraday && config.rules.intraday.enabled ? '已开' : '已关') + '，日线环境忽略该项。'),
              h('div', { style: { fontSize: 12, fontWeight: 600, color: '#344054', marginBottom: 6 } }, '档位名称与仓位上限'),
              [3, 2, 1, 0].map((lv) => h('div', { key: lv, style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' } },
                h('span', { style: { width: 28, fontSize: 12, fontWeight: 600 } }, 'L' + lv),
                h('input', { className: 'pos-input', style: { width: 110 }, value: (levelsCfg[lv] && levelsCfg[lv].name) || '', onChange: (e) => patchDraft((d) => { d.levels[lv].name = e.target.value }) }),
                h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 } },
                  h('span', { className: 'pos-muted' }, '仓位上限 %'),
                  h('input', {
                    className: 'pos-input num', type: 'number', step: 'any', style: { width: 76 },
                    value: Math.round(Number((levelsCfg[lv] && levelsCfg[lv].positionCap) || 0) * 100),
                    onChange: (e) => patchDraft((d) => { d.levels[lv].positionCap = e.target.value === '' ? 0 : Number(e.target.value) / 100 })
                  })))),
              h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 6 } }, '均线周期或修正阈值非法时保存会回退默认并在顶部提示；主基准只能有一个。')
            ) : null),

          h('div', { className: 'pos-card pos-mkt-section' },
            h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
              h('strong', { style: { fontSize: 13, fontWeight: 700 } }, '全局默认过滤'),
              h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 } },
                h('input', { type: 'checkbox', checked: config.globalFilter.enabled === true, onChange: (e) => patchDraft((d) => { d.globalFilter.enabled = e.target.checked }) }),
                h('span', null, '启用（默认关，旧结果不变）')),
              h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '允许档位：'),
              [3, 2, 1, 0].map((lv) => h('button', {
                key: lv,
                className: 'pos-mini' + ((config.globalFilter.levels || []).includes(lv) ? ' on' : ''),
                onClick: () => patchDraft((d) => {
                  const set = new Set(d.globalFilter.levels || [])
                  if (set.has(lv)) set.delete(lv)
                  else set.add(lv)
                  d.globalFilter.levels = Array.from(set).sort((a, b) => b - a)
                })
              }, 'L' + lv + ' ' + ((levelsCfg[lv] && levelsCfg[lv].name) || ''))),
              h('button', { className: 'pos-btn primary', style: { marginLeft: 'auto' }, disabled: busy, onClick: saveConfig }, '保存全局过滤')),
            h('div', { style: { fontSize: 12, fontWeight: 600, color: '#344054', marginTop: 10, marginBottom: 2 } }, '今天各策略卡允许开多'),
            (market.cards || []).length
              ? (market.cards || []).map((card) => h('div', { key: card.id, style: { display: 'flex', gap: 8, fontSize: 12, padding: '2px 0', alignItems: 'center' } },
                  h('span', { style: { color: card.allowedToday ? '#047857' : '#b42318', fontWeight: 600, width: 34 } }, card.allowedToday ? '允许' : '暂停'),
                  h('span', { style: { fontWeight: 500 } }, card.name),
                  h('span', { className: 'pos-muted' }, card.effective.active
                    ? ((card.effective.source === 'global' ? '跟随全局' : (card.effective.source === 'card' ? '本卡覆盖' : '已启用')) + '：只做 ' + (card.effective.levels || []).map((l) => 'L' + l).join('/'))
                    : '未启用环境过滤')))
              : h('div', { className: 'pos-muted', style: { fontSize: 12 } }, '还没有策略卡'),
            h('div', { className: 'pos-muted', style: { fontSize: 11, marginTop: 8 } }, '策略卡级别的覆盖（继承 / 不用 / 只在某些档位）与回测接入在 0.52.0；本版仅保存全局设置。'))
        ))
    }

    function apply(ctx) {
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 8, label: () => '持仓成本台' }, Icon)
      )
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Workbench))
      )
    }

    return { inject: ['slots'], apply, __test: { TheoryPage, Page, AiPage, AiChart, DividendPage, MarketPage, computeWaves, waveYearMap, yearEndQty, dividendTaxByYear, cardStats } }
  }
})
