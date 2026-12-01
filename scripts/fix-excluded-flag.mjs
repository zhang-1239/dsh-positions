import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const oldDiv = `              cost: cumQty > 0 ? cumInvest / cumQty : null,
              amount, feeFromImport: true
            }`

if (!s.includes(oldDiv)) throw new Error('dividend return not found')

s = s.replace(oldDiv, `              cost: cumQty > 0 ? cumInvest / cumQty : null,
              amount, excluded: r.excluded === true, feeFromImport: true
            }`)

const oldNor = `            cost: cumQty > 0 ? cumInvest / cumQty : null,
            feeFromImport: r.feeOverride !== undefined
          }`

if (!s.includes(oldNor)) throw new Error('normal return not found')

s = s.replace(oldNor, `            cost: cumQty > 0 ? cumInvest / cumQty : null,
            excluded: r.excluded === true,
            feeFromImport: r.feeOverride !== undefined
          }`)

writeFileSync(p, s, 'utf8')
console.log('excluded flag carried into computed records')
