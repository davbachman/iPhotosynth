// Build the inventory from the finished Vite output, including code which
// a first visit may never load (workers, WebAssembly and sample modules).
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'

const template = await readFile('web/service-worker.js', 'utf8')
const entries = await readdir('dist', { recursive: true, withFileTypes: true })
const files = entries
  .filter((e) => e.isFile() && e.name !== 'sw.js')
  .map((e) => (e.parentPath + '/' + e.name).replaceAll('\\', '/').split('dist/').at(-1))
  .sort()
if (
  !files.includes('index.html') ||
  !files.some((path) => path.endsWith('.wasm')) ||
  files.filter((path) => path.match(/worker-.*\.js$/)).length < 2
) {
  throw Error('Incomplete scanner build. Refusing to create the offline cache.')
}
const inventory = {}
for (const path of files) {
  const digest = createHash('sha256')
    .update(await readFile('dist/' + path))
    .digest('base64')
  inventory[path] = 'sha256-' + digest
}
const manifest = JSON.stringify(inventory, null, 2)
const version = createHash('sha256').update(template).update(manifest).digest('hex').slice(0, 16)
await writeFile('dist/sw.js', template.replace('__INVENTORY__', manifest).replace('__VERSION__', version))
console.log('Offline scanner', version, files.length, 'files')
