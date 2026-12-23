// Read-only server for the compiled app. No project tree, photo or upload routes.
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { readdirSync, readFileSync } from 'node:fs'
import { extname } from 'node:path'
import QRCode from 'qrcode'

const port = Number(process.env.PORT || 4178)
const interfaces = networkInterfaces()
const candidates = [...(interfaces.en0 || []), ...Object.values(interfaces).flat()]
const wifi =
  process.argv.includes('--lan') &&
  candidates.find(
    (x) =>
      x.family === 'IPv4' &&
      !x.internal &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(x.address) &&
      (!process.env.PHONE_IP || process.env.PHONE_IP === x.address),
  )
const types = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.html': 'text/html',
  '.txt': 'text/plain',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
}
const assets = new Map()
for (const file of readdirSync('dist', { recursive: true })) {
  if (types[extname(file)]) assets.set('/' + file, [types[extname(file)], readFileSync('dist/' + file)])
}

const localAssets = new Map(assets)
if (wifi) {
  const url = 'http://' + wifi.address + ':' + port
  const html = assets
    .get('/index.html')[1]
    .toString()
    .replace('</head>', `<meta name="phone-url" content="${url}"></head>`)
  // Keep /index.html byte-identical to the offline file inventory.
  localAssets.set('/', ['text/html', html])
  localAssets.set('/phone.svg', ['image/svg+xml', await QRCode.toString(url, { type: 'svg' })])
  console.log('On the same trusted Wi-Fi, scan to open on your phone', url)
  console.log(await QRCode.toString(url, { type: 'terminal', small: true }))
} else if (process.argv.includes('--lan')) {
  console.log('No private network address found. Join Wi-Fi and restart to use your phone.')
}
function serve(address, files) {
  createServer((req, res) => {
    const path = req.url.split('?')[0]
    const asset = files.get(path) || (path === '/' && files.get('/index.html'))
    if (!asset || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end()
    res.writeHead(200, {
      'Content-Type': asset[0],
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(asset[1])
  }).listen(port, address)
}
if (wifi) serve(wifi.address, assets)
serve('127.0.0.1', localAssets)
console.log('Open on this computer http://127.0.0.1:' + port)
