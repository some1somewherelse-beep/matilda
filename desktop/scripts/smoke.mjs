// Launches the desktop app and checks that it opens, serves the web app, keeps data
// between launches, and can reach a local AI server as strict as Ollama about origins.
// Run after `npm run web`, or as `node scripts/smoke.mjs <path to packaged executable>`. On Linux CI, wrap it in xvfb-run.
import { createRequire } from 'node:module'
import http from 'node:http'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const playwright = require('playwright-core')
// Pass a packaged app's executable to test the build itself, otherwise this folder runs in Electron.
const packaged = process.argv[2]
const electronPath = packaged || require('electron')
const dir = fileURLToPath(new URL('..', import.meta.url))
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'matilda-smoke-'))

// Behaves like Ollama: requests from unknown origins get 403.
const allowed = /^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|app:\/\/.*|file:\/\/.*)$/
const seen = []
const server = http.createServer((req, res) => {
  const origin = req.headers.origin
  seen.push(`${req.method} ${origin ?? '(none)'}`)
  if (origin && !allowed.test(origin)) {
    res.writeHead(403).end()
    return
  }
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin)
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    res.setHeader('Access-Control-Allow-Methods', 'POST')
    res.writeHead(204).end()
    return
  }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ message: { content: 'hello from the local model' } }))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port

const args = [...(packaged ? [] : [dir]), `--user-data-dir=${userData}`]
// Chromium's sandbox can't start as root or on locked-down CI machines.
if (process.getuid?.() === 0 || process.env.CI) args.unshift('--no-sandbox')
const fail = (msg) => {
  console.error(`✗ ${msg}`)
  process.exitCode = 1
}

async function launch() {
  const app = await playwright._electron.launch({ executablePath: electronPath, args })
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => document.getElementById('root')?.childElementCount > 0, null, { timeout: 20000 })
  return { app, page, errors }
}

try {
  const first = await launch()
  const { page } = first
  const url = page.url()
  if (url !== 'matilda://app/') fail(`window opened ${url}`)
  else console.log('✓ window opens matilda://app/')
  console.log(`✓ app renders (title "${await page.title()}")`)

  const assets = await page.evaluate(async () => {
    const out = {}
    for (const p of ['/manifest.webmanifest', '/favicon.svg', '/sw.js', '/no/such/route']) {
      const r = await fetch(p)
      out[p] = `${r.status} ${r.headers.get('content-type')}`
    }
    return out
  })
  console.log('  assets:', assets)
  if (!assets['/favicon.svg'].startsWith('200')) fail('favicon not served')
  if (!assets['/sw.js'].startsWith('404')) fail('offline worker should not be offered')

  const outside = await page.evaluate(() => fetch('/../../main.js').then((r) => r.text()).then((t) => t.includes('registerSchemesAsPrivileged')))
  if (outside) fail('files outside web/ are readable')
  else console.log('✓ files outside web/ stay private')

  const ai = await page.evaluate(async (port) => {
    try {
      const r = await fetch(`http://localhost:${port}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      return r.ok ? (await r.json()).message.content : `status ${r.status}`
    } catch (e) {
      return `error ${e}`
    }
  }, port)
  if (ai !== 'hello from the local model') fail(`local AI request: ${ai} (server saw ${seen.join(', ')})`)
  else console.log(`✓ local AI server reachable (server saw ${seen.join(', ')})`)

  await page.evaluate(() => localStorage.setItem('matilda-smoke', 'kept'))
  // The on-device AI model is kept in Cache Storage under its https address.
  const cache = await page.evaluate(async () => {
    const c = await caches.open('matilda-smoke')
    await c.put('https://huggingface.co/smoke', new Response('weights'))
    return (await (await c.match('https://huggingface.co/smoke'))?.text()) ?? 'missing'
  })
  if (cache !== 'weights') fail(`cache storage: ${cache}`)
  else console.log('✓ cache storage works for downloaded AI models')
  if (first.errors.length) fail(`page errors: ${first.errors.join(' | ')}`)
  await first.app.close()

  const second = await launch()
  const kept = await second.page.evaluate(() => localStorage.getItem('matilda-smoke'))
  if (kept !== 'kept') fail('local data lost between launches')
  else console.log('✓ local data kept between launches')
  await second.page.screenshot({ path: path.join(userData, 'smoke.png') })
  console.log(`  screenshot: ${path.join(userData, 'smoke.png')}`)
  await second.app.close()
} finally {
  server.close()
}
