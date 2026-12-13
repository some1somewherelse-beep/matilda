// Matilda desktop: serves the built web app from matilda://app/ in its own window.
//
// Why a custom scheme rather than file://: the web app uses root paths (/favicon.svg),
// IndexedDB, localStorage and a service worker, which all need a stable, secure origin.
// The same scheme is registered with the operating system, so the emailed sign-in link
// for sync (which redirects to matilda://app/#access_token=...) opens straight back here.
'use strict'

const { app, BrowserWindow, Menu, net, protocol, session, shell, screen } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const SCHEME = 'matilda'
const HOST = 'app'
const ORIGIN = `${SCHEME}://${HOST}`
const WEB_ROOT = path.join(__dirname, 'web')

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, allowServiceWorkers: true, stream: true, codeCache: true },
  },
])

// Only one copy runs: a second launch (or a sign-in link) is handed to the first.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  main()
}

function main() {
  let win = null
  let pendingUrl = findAppUrl(process.argv)

  // Sign-in links: Windows and Linux pass them on the command line, macOS as an event.
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(SCHEME, process.execPath, [path.resolve(process.argv[1])])
  } else {
    app.setAsDefaultProtocolClient(SCHEME)
  }
  app.on('open-url', (event, url) => {
    event.preventDefault()
    if (win) openAppUrl(win, url)
    else pendingUrl = url
  })
  app.on('second-instance', (_event, argv) => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
    const url = findAppUrl(argv)
    if (url) openAppUrl(win, url)
  })

  app.whenReady().then(() => {
    serveWebApp()
    allowLocalAi(session.defaultSession)
    limitPermissions(session.defaultSession)
    Menu.setApplicationMenu(buildMenu())
    win = createWindow(pendingUrl)
    pendingUrl = null

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) win = createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}

const TYPES = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
}

/** matilda://app/... → the matching file in web/, falling back to index.html for app routes. */
function serveWebApp() {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url)
    if (url.host !== HOST) return new Response('Not found', { status: 404 })
    let rel = decodeURIComponent(url.pathname)
    // Cache Storage only holds http(s) addresses, so the web app's offline worker can't
    // install here. It isn't needed: every file is already on this computer.
    if (rel === '/sw.js') return new Response('Not found', { status: 404 })
    if (rel.endsWith('/')) rel += 'index.html'
    const file = path.normalize(path.join(WEB_ROOT, rel))
    if (file !== WEB_ROOT && !file.startsWith(WEB_ROOT + path.sep)) return new Response('Forbidden', { status: 403 })
    const target = fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(WEB_ROOT, 'index.html')
    const res = await net.fetch(pathToFileURL(target).toString())
    const type = TYPES[path.extname(target).toLowerCase()]
    if (!type) return res
    const headers = new Headers(res.headers)
    headers.set('Content-Type', type)
    return new Response(res.body, { status: res.status, headers })
  })
}

/**
 * The Ollama app on this computer only accepts requests from origins it knows
 * (localhost, app://, file:// and a few others). Requests from Matilda's window to a
 * local address are sent as if from http://localhost, and the reply is let back in.
 */
function allowLocalAi(ses) {
  const filter = { urls: ['http://localhost/*', 'http://127.0.0.1/*', 'http://[::1]/*', 'http://localhost:*/*', 'http://127.0.0.1:*/*', 'http://[::1]:*/*'] }
  ses.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
    const headers = { ...details.requestHeaders }
    const key = Object.keys(headers).find((k) => k.toLowerCase() === 'origin')
    if (key && headers[key] === ORIGIN) headers[key] = 'http://localhost'
    callback({ requestHeaders: headers })
  })
  ses.webRequest.onHeadersReceived(filter, (details, callback) => {
    const headers = {}
    for (const [k, v] of Object.entries(details.responseHeaders || {})) {
      if (!k.toLowerCase().startsWith('access-control-allow-')) headers[k] = v
    }
    headers['Access-Control-Allow-Origin'] = [ORIGIN]
    headers['Access-Control-Allow-Methods'] = ['GET, POST, PUT, DELETE, OPTIONS']
    headers['Access-Control-Allow-Headers'] = ['Content-Type, Authorization']
    headers['Access-Control-Allow-Private-Network'] = ['true']
    callback({ responseHeaders: headers })
  })
}

/** Reading aloud, the clipboard and full screen are allowed; nothing else (camera, location…) is. */
function limitPermissions(ses) {
  const allowed = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'persistent-storage', 'speaker-selection'])
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    callback(allowed.has(permission) && wc.getURL().startsWith(ORIGIN + '/'))
  })
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin) => allowed.has(permission) && requestingOrigin.startsWith(ORIGIN))
}

function createWindow(startUrl) {
  const state = loadWindowState()
  const win = new BrowserWindow({
    ...state.bounds,
    minWidth: 360,
    minHeight: 480,
    title: 'Matilda',
    backgroundColor: '#D9DDD0',
    show: false,
    autoHideMenuBar: true,
    icon: path.join(WEB_ROOT, 'icon-512.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  if (state.maximized) win.maximize()
  win.once('ready-to-show', () => win.show())

  // Links to other sites (Gemini keys, Ollama, Wiktionary) open in the person's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return
    event.preventDefault()
    openExternal(url)
  })

  const save = () => saveWindowState(win)
  win.on('resize', save)
  win.on('move', save)
  win.on('close', save)

  win.loadURL(startUrl && isAppUrl(startUrl) ? startUrl : `${ORIGIN}/`)
  return win
}

function openAppUrl(win, url) {
  if (isAppUrl(url)) win.loadURL(url)
}

function isAppUrl(url) {
  try {
    const u = new URL(url)
    return u.protocol === `${SCHEME}:` && u.host === HOST
  } catch {
    return false
  }
}

function findAppUrl(argv) {
  return argv.find((a) => typeof a === 'string' && a.startsWith(`${SCHEME}://`)) || null
}

function openExternal(url) {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:') shell.openExternal(u.toString())
  } catch {
    /* not a link */
  }
}

/* Window size and place are remembered between launches. */
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json')

function loadWindowState() {
  const fallback = { bounds: { width: 1100, height: 780 }, maximized: false }
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
    const b = s.bounds
    if (!b || !(b.width >= 360 && b.height >= 480)) return fallback
    // Only reuse a position that is still on a connected screen.
    const onScreen = screen.getAllDisplays().some(({ workArea: a }) => b.x >= a.x - 50 && b.y >= a.y - 50 && b.x < a.x + a.width && b.y < a.y + a.height)
    return { bounds: onScreen ? b : { width: b.width, height: b.height }, maximized: !!s.maximized }
  } catch {
    return fallback
  }
}

let saveTimer = null
function saveWindowState(win) {
  clearTimeout(saveTimer)
  const write = () => {
    if (win.isDestroyed()) return
    const maximized = win.isMaximized()
    const bounds = maximized || win.isFullScreen() ? win.getNormalBounds() : win.getBounds()
    try {
      fs.writeFileSync(stateFile(), JSON.stringify({ bounds, maximized }))
    } catch {
      /* not worth interrupting anyone over */
    }
  }
  saveTimer = setTimeout(write, 400)
}

function buildMenu() {
  const isMac = process.platform === 'darwin'
  const site = 'https://some1somewherelse-beep.github.io/matilda/'
  return Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [{ label: 'Matilda on the web', click: () => shell.openExternal(site) }],
    },
  ])
}
