import react from '@vitejs/plugin-react'
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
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

function screenshotDir(): string {
  return join(homedir(), 'Pictures', 'Star Citizen')
}

function isShotName(name: string): boolean {
  return /^ScreenShot-.*\.(jpe?g|png)$/i.test(name)
}

/** Capture times by file name. Reading ~2,000 of them on every check is slow. */
const shotTimes = new Map<string, number>()

function listShots(dir: string): Array<{ name: string; mtime: number }> {
  if (!existsSync(dir)) return []
  const shots: Array<{ name: string; mtime: number }> = []
  for (const name of readdirSync(dir)) {
    if (!isShotName(name)) continue
    let mtime = shotTimes.get(name)
    if (mtime === undefined || Date.now() - mtime < 10_000) {
      const stats = statSync(join(dir, name), { throwIfNoEntry: false })
      if (!stats) continue
      mtime = stats.mtimeMs
      shotTimes.set(name, mtime)
    }
    shots.push({ name, mtime })
  }
  return shots.sort((a, b) => b.mtime - a.mtime)
}

/** Let the page read Star Citizen Print Screen files, so it can OCR them locally. */
function screenshotPlugin(): Plugin {
  const dir = screenshotDir()

  const middleware = (base: string) => {
    return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      const url = new URL(req.url ?? '/', 'http://local')
      const prefix = `${base}__shots`
      if (url.pathname === `${prefix}/list`) {
        const minutes = Number(url.searchParams.get('minutes')) || 0
        const max = Number(url.searchParams.get('max')) || 1
        const since = minutes > 0 ? Date.now() - minutes * 60_000 : 0
        const shots = listShots(dir)
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        res.end(
          JSON.stringify({
            dir: existsSync(dir) ? dir : '',
            newestAt: shots[0]?.mtime ?? 0,
            shots: shots
              .filter((shot) => shot.mtime >= since)
              .slice(0, max)
              .map((shot) => ({
                ...shot,
                url: `${prefix}/file?name=${encodeURIComponent(shot.name)}`,
              })),
          }),
        )
        return
      }
      if (url.pathname === `${prefix}/file`) {
        const name = url.searchParams.get('name') ?? ''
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
    name: 'sc-screenshots',
    configureServer(server) {
      server.middlewares.use(middleware(server.config.base || '/'))
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware(server.config.base || '/'))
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
    screenshotPlugin(),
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
