import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 图表配置：支持主/副指标各自的类型
const oldSet = `  setChart(state, payload) {
    const name = str(payload?.name).trim()
    if (!name) throw bad('缺少股票名称')
    const chart = isObject(payload?.chart) ? payload.chart : {}
    state.charts[name] = {
      primary: ['cost', 'cumInvest', 'cumQty', 'net'].includes(chart.primary) ? chart.primary : 'cost',
      compare: ['none', 'cost', 'cumInvest', 'cumQty', 'net', 'imported'].includes(chart.compare) ? chart.compare : 'none',
      type: ['line', 'bar', 'area'].includes(chart.type) ? chart.type : 'line'
    }
    return state
  },`

if (!s.includes(oldSet)) throw new Error('setChart not found')

const newSet = `  setChart(state, payload) {
    const name = str(payload?.name).trim()
    if (!name) throw bad('缺少股票名称')
    const chart = isObject(payload?.chart) ? payload.chart : {}
    const metrics = ['cost', 'cumInvest', 'cumQty', 'net']
    const types = ['line', 'bar', 'area']
    const pickType = (v) => (types.includes(v) ? v : 'line')
    const pickMetric = (v, fallback) => (metrics.includes(v) ? v : fallback)
    state.charts[name] = {
      primary: pickMetric(chart.primary, 'cost'),
      primaryType: pickType(chart.primaryType || chart.type),
      secondary: ['none', 'imported'].includes(chart.secondary) ? chart.secondary : pickMetric(chart.secondary, 'none'),
      secondaryType: pickType(chart.secondaryType || chart.type)
    }
    return state
  },`

s = s.replace(oldSet, newSet)

// 状态规范化同步
const oldNorm = `      charts[str(key).slice(0, 40)] = {
        primary: ['cost', 'cumInvest', 'cumQty', 'net'].includes(value.primary) ? value.primary : 'cost',
        compare: ['none', 'cost', 'cumInvest', 'cumQty', 'net', 'imported'].includes(value.compare) ? value.compare : 'none',
        type: ['line', 'bar', 'area'].includes(value.type) ? value.type : 'line'
      }`

if (!s.includes(oldNorm)) throw new Error('charts normalize not found')

const newNorm = `      const metrics = ['cost', 'cumInvest', 'cumQty', 'net']
      const types = ['line', 'bar', 'area']
      const pickType = (v) => (types.includes(v) ? v : 'line')
      const pickMetric = (v, fallback) => (metrics.includes(v) ? v : fallback)
      const secondary = ['none', 'imported'].includes(value.secondary)
        ? value.secondary
        : (['none', 'imported'].includes(value.compare) ? value.compare : pickMetric(value.secondary || value.compare, 'none'))
      charts[str(key).slice(0, 40)] = {
        primary: pickMetric(value.primary, 'cost'),
        primaryType: pickType(value.primaryType || value.type),
        secondary,
        secondaryType: pickType(value.secondaryType || value.type)
      }`

s = s.replace(oldNorm, newNorm)

writeFileSync(p, s, 'utf8')
console.log('chart config schema updated')
