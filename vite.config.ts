import react from '@vitejs/plugin-react'
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { defineConfig, type Plugin } from 'vite'
import { cachedRepDescription, ensureRepDescriptions } from './scripts/repDescCache.mjs'
import { cachedRepIcon, ensureRepIcons } from './scripts/repIconCache.mjs'

const rootDir = dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8')) as {
  version: string
}
const appVersion = pkg.version
const buildTime = new Date().toISOString()

function versionJsonPlugin(): Plugin {
  const payload = () =>
    JSON.stringify({ version: appVersion, builtAt: buildTime }, null, 0)

  return {
    name: 'version-json',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0] ?? ''
        if (
          url === '/version.json' ||
          url === '/sc-router/version.json'
        ) {
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(payload())
          return
        }
        next()
      })
    },
    writeBundle(options) {
      const outDir = options.dir ?? resolve(rootDir, 'dist')
      writeFileSync(resolve(outDir, 'version.json'), payload())
    },
  }
}

interface ShotInfo {
  name: string
  mtime: number
  url: string
}

function screenshotDir(): string {
  return join(homedir(), 'Pictures', 'Star Citizen')
}

function isShotName(name: string): boolean {
  return /^ScreenShot-.*\.(jpe?g|png)$/i.test(name)
}

function latestShot(dir: string, base: string): ShotInfo | null {
  if (!existsSync(dir)) return null
  let best: { name: string; mtime: number } | null = null
  for (const name of readdirSync(dir)) {
    if (!isShotName(name)) continue
    const mtime = statSync(join(dir, name)).mtimeMs
    if (!best || mtime > best.mtime) best = { name, mtime }
  }
  if (!best) return null
  return {
    name: best.name,
    mtime: best.mtime,
    url: `${base}__shots/file?name=${encodeURIComponent(best.name)}`,
  }
}

function waitForStableFile(path: string): Promise<void> {
  return new Promise((resolveWait) => {
    let last = -1
    let same = 0
    const tick = () => {
      try {
        const size = statSync(path).size
        if (size > 0 && size === last) same += 1
        else same = 0
        last = size
        if (same >= 2) {
          resolveWait()
          return
        }
      } catch {
        /* file still being written */
      }
      setTimeout(tick, 180)
    }
    tick()
  })
}

/** Watch Star Citizen Print Screen files so the app can OCR them locally. */
function screenshotWatchPlugin(): Plugin {
  const dir = screenshotDir()
  const clients = new Set<ServerResponse>()
  let watcher: ReturnType<typeof watch> | null = null

  const send = (payload: ShotInfo) => {
    const line = `data: ${JSON.stringify(payload)}\n\n`
    for (const client of clients) client.write(line)
  }

  const handleFile = async (name: string, base: string) => {
    if (!isShotName(name)) return
    const path = join(dir, name)
    await waitForStableFile(path)
    if (!existsSync(path)) return
    send({
      name,
      mtime: statSync(path).mtimeMs,
      url: `${base}__shots/file?name=${encodeURIComponent(name)}`,
    })
  }

  const attach = (base: string) => {
    if (watcher || !existsSync(dir)) return
    watcher = watch(dir, (_event, filename) => {
      const name = typeof filename === 'string' ? filename : ''
      if (!name || !isShotName(name)) return
      void handleFile(name, base)
    })
  }

  const middleware = (base: string) => {
    return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      const raw = req.url ?? ''
      const pathOnly = raw.split('?')[0] ?? ''
      const prefix = `${base}__shots`
      if (!pathOnly.startsWith(prefix) && !pathOnly.startsWith('/__shots')) {
        next()
        return
      }
      attach(base)
      const route = pathOnly.replace(prefix, '').replace('/__shots', '') || '/'
      if (route === '/status') {
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        res.end(
          JSON.stringify({
            watching: existsSync(dir),
            dir,
            latest: latestShot(dir, base),
          }),
        )
        return
      }
      if (route === '/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
        })
        res.write('\n')
        clients.add(res)
        req.on('close', () => clients.delete(res))
        return
      }
      if (route === '/file') {
        const name = new URL(raw, 'http://local').searchParams.get('name') ?? ''
        if (!isShotName(name) || name.includes('..') || name.includes('/') || name.includes('\\')) {
          res.statusCode = 400
          res.end('Bad screenshot name')
          return
        }
        const file = join(dir, name)
        if (!existsSync(file)) {
          res.statusCode = 404
          res.end('Screenshot missing')
          return
        }
        const ext = extname(file).toLowerCase()
        res.setHeader('Content-Type', ext === '.png' ? 'image/png' : 'image/jpeg')
        res.setHeader('Cache-Control', 'no-store')
        res.end(readFileSync(file))
        return
      }
      next()
    }
  }

  return {
    name: 'sc-screenshot-watch',
    configureServer(server) {
      const base = server.config.base || '/'
      attach(base)
      server.middlewares.use(middleware(base))
    },
    configurePreviewServer(server) {
      const base = server.config.base || '/'
      attach(base)
      server.middlewares.use(middleware(base))
    },
    closeBundle() {
      watcher?.close()
      watcher = null
    },
  }
}

/** Serve faction and guild icons pulled from the local Star Citizen install. */
function reputationIconPlugin(): Plugin {
  const middleware = (base: string) => {
    return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      const raw = req.url ?? ''
      const pathOnly = raw.split('?')[0] ?? ''
      if (pathOnly !== `${base}__rep-icons` && pathOnly !== '/__rep-icons') {
        next()
        return
      }
      const name = new URL(raw, 'http://local').searchParams.get('name') ?? ''
      void ensureRepIcons()
        .then(() => {
          const file = cachedRepIcon(name)
          if (!file) {
            res.statusCode = 404
            res.end('Icon missing')
            return
          }
          res.setHeader('Content-Type', 'image/png')
          res.setHeader('Cache-Control', 'no-store')
          res.end(readFileSync(file))
        })
        .catch(() => {
          res.statusCode = 500
          res.end('Icon cache failed')
        })
    }
  }
  return {
    name: 'sc-reputation-icons',
    configureServer(server) {
      const base = server.config.base || '/'
      void ensureRepIcons()
      server.middlewares.use(middleware(base))
    },
    configurePreviewServer(server) {
      const base = server.config.base || '/'
      void ensureRepIcons()
      server.middlewares.use(middleware(base))
    },
  }
}

/** Serve faction dossier text pulled from the local Star Citizen language file. */
function reputationDescPlugin(): Plugin {
  const middleware = (base: string) => {
    return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      const raw = req.url ?? ''
      const pathOnly = raw.split('?')[0] ?? ''
      if (pathOnly !== `${base}__rep-desc` && pathOnly !== '/__rep-desc') {
        next()
        return
      }
      const name = new URL(raw, 'http://local').searchParams.get('name') ?? ''
      void ensureRepDescriptions()
        .then(() => {
          const dossier = cachedRepDescription(name)
          if (!dossier) {
            res.statusCode = 404
            res.end('Description missing')
            return
          }
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify(dossier))
        })
        .catch(() => {
          res.statusCode = 500
          res.end('Description cache failed')
        })
    }
  }
  return {
    name: 'sc-reputation-descriptions',
    configureServer(server) {
      const base = server.config.base || '/'
      void ensureRepDescriptions()
      server.middlewares.use(middleware(base))
    },
    configurePreviewServer(server) {
      const base = server.config.base || '/'
      void ensureRepDescriptions()
      server.middlewares.use(middleware(base))
    },
  }
}

/** Serve the faction reputation app at its own path, separate from the package router. */
function reputationPagePlugin(): Plugin {
  const rewrite = (req: IncomingMessage, _res: ServerResponse, next: () => void) => {
    const raw = req.url ?? ''
    const pathOnly = raw.split('?')[0] ?? ''
    if (pathOnly === '/sc-reputation' || pathOnly === '/sc-reputation/') {
      const query = raw.includes('?') ? raw.slice(raw.indexOf('?')) : ''
      req.url = `/sc-router/reputation.html${query}`
    }
    next()
  }
  return {
    name: 'sc-reputation-page',
    configureServer(server) {
      server.middlewares.use(rewrite)
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // Project site: https://<user>.github.io/sc-router/
  base: '/sc-router/',
  appType: 'mpa',
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_BUILD_TIME__: JSON.stringify(buildTime),
  },
  plugins: [
    react(),
    versionJsonPlugin(),
    screenshotWatchPlugin(),
    reputationIconPlugin(),
    reputationDescPlugin(),
    reputationPagePlugin(),
  ],
  build: {
    rollupOptions: {
      input: {
        main: resolve(rootDir, 'index.html'),
        reputation: resolve(rootDir, 'reputation.html'),
      },
    },
  },
  server: {
    proxy: {
      // SCMDB has no CORS — proxy data dumps in dev for live Demo fills
      '/scmdb-data': {
        target: 'https://scmdb.net',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/scmdb-data/, '/data'),
      },
    },
  },
})
