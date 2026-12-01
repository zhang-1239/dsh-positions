import { readFileSync, writeFileSync } from 'node:fs'

// ---------------- 服务端：图表配置加 windowSize / workdays ----------------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

s = s.replace(
  `    state.charts[name] = {
      primary: pickMetric(chart.primary, 'cost'),
      primaryType: pickType(chart.primaryType || chart.type),
      secondary: ['none', 'imported'].includes(chart.secondary) ? chart.secondary : pickMetric(chart.secondary, 'none'),
      secondaryType: pickType(chart.secondaryType || chart.type)
    }`,
  `    state.charts[name] = {
      primary: pickMetric(chart.primary, 'cost'),
      primaryType: pickType(chart.primaryType || chart.type),
      secondary: ['none', 'imported'].includes(chart.secondary) ? chart.secondary : pickMetric(chart.secondary, 'none'),
      secondaryType: pickType(chart.secondaryType || chart.type),
      windowSize: Math.max(5, Math.min(200, Math.round(num(chart.windowSize, 30)))),
      workdays: chart.workdays === true
    }`
)

s = s.replace(
  `      charts[str(key).slice(0, 40)] = {
        primary: pickMetric(value.primary, 'cost'),
        primaryType: pickType(value.primaryType || value.type),
        secondary,
        secondaryType: pickType(value.secondaryType || value.type)
      }`,
  `      charts[str(key).slice(0, 40)] = {
        primary: pickMetric(value.primary, 'cost'),
        primaryType: pickType(value.primaryType || value.type),
        secondary,
        secondaryType: pickType(value.secondaryType || value.type),
        windowSize: Math.max(5, Math.min(200, Math.round(num(value.windowSize, 30)))),
        workdays: value.workdays === true
      }`
)

writeFileSync(sp, s, 'utf8')
console.log('server chart windowSize/workdays patched')
