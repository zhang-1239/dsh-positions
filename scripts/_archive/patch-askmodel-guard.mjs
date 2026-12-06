import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const old = `      const askModel = async (tbl, baseMapping) => {
        try {`

if (!s.includes(old)) throw new Error('askModel not found')

const neu = `      const askModel = async (tbl, baseMapping) => {
        if (!tbl || !Array.isArray(tbl.header) || tbl.header.length === 0) {
          setNote('没有可识别的表头（文件可能是空的，或第一行不是标题）')
          return
        }
        try {`

s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('askModel guard added')
