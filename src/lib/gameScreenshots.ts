/**
 * Where reputation screenshots come from: a folder picked in the browser, or the
 * default Star Citizen folder served by the local Vite server. The published
 * site has no server, so only the picked folder works there.
 */

export interface Shot {
  /** See `shotKey`. */
  key: string
  name: string
  /** Capture time in milliseconds. */
  at: number
  read: () => Promise<File>
}

export interface ShotWindow {
  /** Only screenshots from the last X minutes. 0 means any age. */
  minutes: number
  maxImages: number
}

export interface ShotList {
  /** Matching screenshots, newest first. */
  shots: Shot[]
  /** Newest screenshot of any age, or 0 when the folder has none. */
  newestAt: number
}

export interface ShotSource {
  label: string
  list: (window: ShotWindow) => Promise<ShotList>
}

type PermissionMode = { mode: 'read' }

/** Permission calls are Chromium-only and missing from the TypeScript DOM types. */
export type ShotFolder = FileSystemDirectoryHandle & {
  values: () => AsyncIterable<FileSystemHandle>
  queryPermission?: (options: PermissionMode) => Promise<PermissionState>
  requestPermission?: (options: PermissionMode) => Promise<PermissionState>
}

type FolderPicker = (options: {
  id?: string
  mode?: 'read'
  startIn?: string
}) => Promise<ShotFolder>

const IMAGE_NAME = /\.(png|jpe?g|webp|bmp)$/i
const GAME_NAME_TIME = /^ScreenShot-(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-(\d\d)/i
/** A file this new may still be written by the game. */
const FRESH_MS = 3000

/** Capture time from the game's file name, which survives copying, else the file time. */
export function captureTime(name: string, lastModified: number): number {
  const match = name.match(GAME_NAME_TIME)
  if (!match) return lastModified
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
  const at = new Date(year, month - 1, day, hour, minute, second).getTime()
  return Number.isFinite(at) ? at : lastModified
}

/** Stable id for a screenshot, so auto scan reads each one once. */
export function shotKey(name: string, lastModified: number): string {
  return GAME_NAME_TIME.test(name) ? name : `${name}|${Math.trunc(lastModified)}`
}

/** Newest images inside the time window, up to the maximum. */
export function pickRecent<T extends { at: number }>(items: T[], window: ShotWindow): T[] {
  const since = window.minutes > 0 ? Date.now() - window.minutes * 60_000 : 0
  return items
    .filter((item) => item.at >= since)
    .sort((a, b) => b.at - a.at)
    .slice(0, window.maxImages)
}

async function settle(at: number): Promise<void> {
  if (Date.now() - at < FRESH_MS) await new Promise((resolve) => setTimeout(resolve, 700))
}

// ---------------------------------------------------------------------------
// Local Vite server

interface LocalShots {
  dir: string
  newestAt: number
  shots: Array<{ name: string; mtime: number; url: string }>
}

async function fetchLocalShots(window: ShotWindow): Promise<LocalShots | null> {
  const base = import.meta.env.BASE_URL || '/'
  const query = `minutes=${window.minutes}&max=${window.maxImages}`
  try {
    const res = await fetch(`${base}__shots/list?${query}`, { cache: 'no-store' })
    if (!res.ok) return null
    return (await res.json()) as LocalShots
  } catch {
    return null
  }
}

/** The default screenshot folder, or null when the page has no local server. */
export async function openLocalSource(): Promise<ShotSource | null> {
  const probe = await fetchLocalShots({ minutes: 1, maxImages: 1 })
  if (!probe?.dir) return null
  return {
    label: probe.dir,
    list: async (window) => {
      const found = await fetchLocalShots(window)
      if (!found) throw new Error('The local screenshot server is not running')
      return {
        newestAt: found.newestAt,
        shots: found.shots.map((shot) => ({
          key: shotKey(shot.name, shot.mtime),
          name: shot.name,
          at: captureTime(shot.name, shot.mtime),
          read: async () => {
            await settle(shot.mtime)
            const res = await fetch(shot.url, { cache: 'no-store' })
            if (!res.ok) throw new Error(`Could not read ${shot.name}`)
            const blob = await res.blob()
            return new File([blob], shot.name, {
              type: blob.type || 'image/jpeg',
              lastModified: Math.trunc(shot.mtime),
            })
          },
        })),
      }
    },
  }
}

// ---------------------------------------------------------------------------
// Folder picked in the browser

function folderPicker(): FolderPicker | undefined {
  return (window as unknown as { showDirectoryPicker?: FolderPicker }).showDirectoryPicker
}

export function canPickFolder(): boolean {
  return typeof folderPicker() === 'function'
}

/** Null when the person closes the picker. */
export async function pickShotFolder(): Promise<ShotFolder | null> {
  const pick = folderPicker()
  if (!pick) return null
  try {
    return await pick.call(window, { id: 'sc-screenshots', mode: 'read', startIn: 'pictures' })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null
    throw err
  }
}

export async function folderPermission(folder: ShotFolder, ask: boolean): Promise<boolean> {
  const check = ask ? folder.requestPermission : folder.queryPermission
  if (!check) return true
  try {
    return (await check.call(folder, { mode: 'read' })) === 'granted'
  } catch {
    return false
  }
}

export function folderSource(folder: ShotFolder): ShotSource {
  const times = new Map<string, number>()
  return {
    label: folder.name,
    list: async (window) => {
      const files: FileSystemFileHandle[] = []
      for await (const entry of folder.values()) {
        if (entry.kind === 'file' && IMAGE_NAME.test(entry.name)) {
          files.push(entry as FileSystemFileHandle)
        }
      }
      const found = await Promise.all(
        files.map(async (handle) => {
          let at = times.get(handle.name) ?? captureTime(handle.name, 0)
          if (!at) {
            const file = await handle.getFile().catch(() => null)
            if (!file) return null
            at = file.lastModified
          }
          times.set(handle.name, at)
          return {
            key: shotKey(handle.name, at),
            name: handle.name,
            at,
            read: async () => {
              await settle(at)
              return handle.getFile()
            },
          }
        }),
      )
      const shots = found.filter((shot): shot is Shot => shot !== null)
      return {
        newestAt: shots.reduce((newest, shot) => Math.max(newest, shot.at), 0),
        shots: pickRecent(shots, window),
      }
    },
  }
}

// The handle can only be kept in IndexedDB; localStorage would lose it.
const DB_NAME = 'sc-packages-rep-folder'
const STORE = 'folder'
const KEY = 'active'

async function withFolderStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Could not open the folder store'))
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = run(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = () => reject(tx.error ?? new Error('Could not save the folder'))
    })
  } finally {
    db.close()
  }
}

export async function loadShotFolder(): Promise<ShotFolder | null> {
  try {
    return (await withFolderStore<ShotFolder | undefined>('readonly', (s) => s.get(KEY))) ?? null
  } catch {
    return null
  }
}

export async function saveShotFolder(folder: ShotFolder | null): Promise<void> {
  if (folder) await withFolderStore('readwrite', (s) => s.put(folder, KEY))
  else await withFolderStore('readwrite', (s) => s.delete(KEY))
}

// ---------------------------------------------------------------------------

/**
 * Repeats `run` from a worker. Browsers slow page timers to once a minute while
 * the page is hidden, which it is whenever the game is full screen.
 */
export function startTicker(ms: number, run: () => void): () => void {
  try {
    const url = URL.createObjectURL(
      new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: 'text/javascript' }),
    )
    const worker = new Worker(url)
    URL.revokeObjectURL(url)
    worker.onmessage = run
    return () => worker.terminate()
  } catch {
    const timer = window.setInterval(run, ms)
    return () => window.clearInterval(timer)
  }
}
