import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

const old = `        let ocrLines = []
        let ocrError = ''
        let ocrTextOut = ''
        try {
          ocrLines = ocrImage(image)
        } catch (error) {`

if (!s.includes(old)) throw new Error('ocr try block not found')

const neu = `        let ocrLines = []
        let ocrError = ''
        let ocrTextOut = ''
        const skipOcr = body?.skipOcr === true
        try {
          if (!skipOcr) ocrLines = ocrImage(image)
        } catch (error) {`

s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('skipOcr flag added')
