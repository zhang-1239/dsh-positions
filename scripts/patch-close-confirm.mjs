import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const marker = "      return h(Modal, { title: '录入成交', onClose, maxWidth: 900 },"
if (!s.includes(marker)) { console.log('marker missing'); process.exit(1) }

const repl = `      const requestClose = () => {
        if (rows.length && !window.confirm('还有 ' + rows.length + ' 条没有导入，确定关闭？')) return
        onClose()
      }
      return h(Modal, { title: '录入成交', onClose: requestClose, maxWidth: 900 },`

s = s.replace(marker, repl)
writeFileSync(p, s, 'utf8')
console.log('close confirm added')
