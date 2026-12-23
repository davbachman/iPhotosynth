import { readFile, writeFile } from 'node:fs/promises'
const licenses = [
  'three',
  'lucide',
  'js-aruco2',
  'colmap-wasm',
  '@fontsource-variable/inter',
  '@fontsource-variable/manrope',
]
const notices = await Promise.all(
  licenses.map(async (name) => {
    const path = 'node_modules/' + name + '/LICENSE' + (name === 'js-aruco2' ? '.txt' : '')
    return name + '\n\n' + (await readFile(path, 'utf8')).trim()
  }),
)
notices.push(await readFile('node_modules/colmap-wasm/THIRD_PARTY_NOTICES.md', 'utf8'))
await writeFile('dist/third-party.txt', notices.join('\n\n--------------------------------\n\n') + '\n')
