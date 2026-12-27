import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, file_source FROM datasets WHERE id = ?").get('ds-1796572551955-8460-t')
console.log('file_source:', ds && ds.file_source)
db.close()
