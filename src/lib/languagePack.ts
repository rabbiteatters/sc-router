/**
 * Star Citizen language packs: a community `global.ini` (StarStrings,
 * ScCompLangPack, translations, …) that rewrites in-game text by key.
 * Loaded from a file or a GitHub link, kept in IndexedDB.
 */

export type LanguagePackSource =
  | { kind: 'file'; fileName: string }
  | { kind: 'github'; input: string; rawUrl: string; path: string }

export interface LanguagePackInfo {
  name: string
  source: LanguagePackSource
  loadedAt: number
  keyCount: number
}

export interface LanguagePack extends LanguagePackInfo {
  /** Lower-cased key → raw value */
  strings: Map<string, string>
}

export function decodeIniBytes(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf)
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2))
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2))
  return new TextDecoder('utf-8').decode(b)
}

/** `key=value` lines; `key,P=` marks a placeholder string in CIG's files. */
export function parseGlobalIni(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const eq = line.indexOf('=')
    if (eq <= 0 || line[0] === ';' || line[0] === '#') continue
    const key = line.slice(0, eq).trim().replace(/,P$/i, '')
    if (!key || /\s/.test(key)) continue
    out.set(key.toLowerCase(), line.slice(eq + 1))
  }
  return out
}

export function buildLanguagePack(
  text: string,
  name: string,
  source: LanguagePackSource,
  loadedAt = Date.now(),
): LanguagePack {
  const strings = parseGlobalIni(text)
  if (!strings.size) throw new Error('No key=value lines found — is this a global.ini?')
  return { name, source, loadedAt, keyCount: strings.size, strings }
}

export function packInfo(pack: LanguagePack): LanguagePackInfo {
  const { name, source, loadedAt, keyCount } = pack
  return { name, source, loadedAt, keyCount }
}

// ---------------------------------------------------------------------------
// GitHub links

export interface GithubIniTarget {
  rawUrl: string
  path: string
  name: string
}

const RAW_HOST = /^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/(.+)$/i
const GITHUB_URL =
  /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s?#]+)(?:\/(blob|tree|raw)\/([^?#]+))?/i
const SHORTHAND = /^([\w.-]+)\/([\w.-]+)$/
/** Folders that hold build leftovers rather than the pack people install. */
const SCRATCH_DIR = /(?:^|\/)(?:old|backup|merge-process|archive)\//i

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

async function githubJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } })
  if (res.status === 403 || res.status === 429) {
    throw new Error('GitHub rate limit reached — try again later or upload the file')
  }
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${url.replace('https://api.github.com/repos/', '')}`)
  return (await res.json()) as T
}

function rankIniPath(path: string, sub: string): number {
  let score = path.length
  if (SCRATCH_DIR.test(path)) score += 10_000
  if (!/localization\/english\//i.test(path)) score += 1_000
  if (/(?:^|\/)ptu\//i.test(path)) score += 500
  if (sub && !path.toLowerCase().startsWith(sub.toLowerCase())) score += 100_000
  return score
}

/**
 * Accepts a raw file link, a blob/tree link, a repo link, or `owner/repo`.
 * Repo and folder links are searched for the pack's `global.ini`.
 */
export async function resolveGithubIni(input: string): Promise<GithubIniTarget> {
  const trimmed = input.trim().replace(/\/+$/, '')
  const raw = trimmed.match(RAW_HOST)
  if (raw) {
    return { rawUrl: trimmed, path: decodeURIComponent(raw[3]), name: `${raw[1]}/${raw[2]}` }
  }

  const m = trimmed.match(GITHUB_URL) ?? trimmed.match(SHORTHAND)
  if (!m) throw new Error('Not a GitHub link — use github.com/owner/repo or a raw global.ini link')
  const owner = m[1]
  const repo = m[2].replace(/\.git$/i, '')
  const name = `${owner}/${repo}`
  const kind = m[3]?.toLowerCase()
  const rest = m[4] ? decodeURIComponent(m[4]) : ''

  if ((kind === 'blob' || kind === 'raw') && /\.ini$/i.test(rest)) {
    const [ref, ...parts] = rest.split('/')
    return {
      rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${encodePath(rest)}`,
      path: parts.join('/') || rest,
      name: `${name}@${ref}`,
    }
  }

  let ref = ''
  let sub = ''
  if (rest) {
    const [first, ...parts] = rest.split('/')
    ref = first
    sub = parts.join('/')
  }
  if (!ref) {
    const meta = await githubJson<{ default_branch?: string }>(
      `https://api.github.com/repos/${owner}/${repo}`,
    )
    ref = meta.default_branch || 'main'
  }
  const tree = await githubJson<{ tree?: Array<{ path: string; type: string }> }>(
    `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
  )
  const inis = (tree.tree ?? [])
    .filter((x) => x.type === 'blob' && /(?:^|\/)global\.ini$/i.test(x.path))
    .map((x) => x.path)
    .sort((a, b) => rankIniPath(a, sub) - rankIniPath(b, sub))
  const path = inis[0]
  if (!path) throw new Error(`No global.ini found in ${name}${sub ? `/${sub}` : ''}`)
  return {
    rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${encodePath(path)}`,
    path,
    name,
  }
}

export async function fetchGithubLanguagePack(
  input: string,
  name?: string,
): Promise<{ pack: LanguagePack; text: string }> {
  const target = await resolveGithubIni(input)
  const res = await fetch(target.rawUrl)
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${target.path}`)
  const text = decodeIniBytes(await res.arrayBuffer())
  const pack = buildLanguagePack(text, name || target.name, {
    kind: 'github',
    input: input.trim(),
    rawUrl: target.rawUrl,
    path: target.path,
  })
  return { pack, text }
}

export async function readLanguagePackFile(file: File): Promise<{ pack: LanguagePack; text: string }> {
  const text = decodeIniBytes(await file.arrayBuffer())
  const pack = buildLanguagePack(text, `${file.name} (imported)`, {
    kind: 'file',
    fileName: file.name,
  })
  return { pack, text }
}

// ---------------------------------------------------------------------------
// Persistence (the raw file is ~12 MB — too big for localStorage)

const DB_NAME = 'sc-packages-language-pack'
const STORE = 'pack'
const KEY = 'active'

type StoredPack = { info: LanguagePackInfo; text: string }

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'))
  })
}

export async function saveStoredLanguagePack(pack: LanguagePack, text: string): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put({ info: packInfo(pack), text } satisfies StoredPack, KEY)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save language pack'))
  })
  db.close()
}

export async function loadStoredLanguagePack(): Promise<LanguagePack | null> {
  try {
    const db = await openDb()
    const stored = await new Promise<StoredPack | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY)
      req.onsuccess = () => resolve(req.result as StoredPack | undefined)
      req.onerror = () => reject(req.error ?? new Error('Failed to load language pack'))
    })
    db.close()
    if (!stored?.info || typeof stored.text !== 'string') return null
    return buildLanguagePack(stored.text, stored.info.name, stored.info.source, stored.info.loadedAt)
  } catch {
    return null
  }
}

export async function clearStoredLanguagePack(): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear language pack'))
    })
    db.close()
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Active pack

let active: LanguagePack | null = null
const listeners = new Set<() => void>()

export function getLanguagePack(): LanguagePack | null {
  return active
}

export function setLanguagePack(pack: LanguagePack | null): void {
  active = pack
  listeners.forEach((fn) => fn())
}

export function subscribeLanguagePack(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// ---------------------------------------------------------------------------
// Screenshot (Tesseract) language

const FOLDER_LANG: Array<[RegExp, string]> = [
  [/chinese.*(?:tradition|taiwan|hong)|zh[-_]?(?:tw|hant)/i, 'chi_tra'],
  [/chinese|zh[-_]?(?:cn|hans)?\b/i, 'chi_sim'],
  [/japanese|\bja\b/i, 'jpn'],
  [/korean|\bko\b/i, 'kor'],
  [/russian|\bru\b/i, 'rus'],
  [/ukrain/i, 'ukr'],
  [/german|deutsch|\bde\b/i, 'deu'],
  [/french|fran[cç]ais|\bfr\b/i, 'fra'],
  [/spanish|espa[nñ]ol|\bes\b/i, 'spa'],
  [/italian|italiano|\bit\b/i, 'ita'],
  [/portugu/i, 'por'],
  [/polish|polski|\bpl\b/i, 'pol'],
  [/turkish|t[uü]rk/i, 'tur'],
  [/czech|[cč]e[sš]tina/i, 'ces'],
  [/dutch|nederlands/i, 'nld'],
]

const SCRIPT_LANG: Array<[RegExp, string]> = [
  [/[\uac00-\ud7af]/, 'kor'],
  [/[\u3040-\u30ff]/, 'jpn'],
  [/[\u4e00-\u9fff]/, 'chi_sim'],
  [/[\u0400-\u04ff]/, 'rus'],
]

/**
 * Tesseract languages for screenshots taken with this pack: English plus the
 * pack's language, from its folder name (`german_(germany)`) or its script.
 */
export function packOcrLanguages(pack: LanguagePack | null): string {
  if (!pack) return 'eng'
  const where = pack.source.kind === 'github' ? `${pack.source.path} ${pack.name}` : pack.source.fileName
  const folder = where.match(/localization\/([^/]+)\//i)?.[1] ?? where
  let lang = /english/i.test(folder) ? undefined : FOLDER_LANG.find(([re]) => re.test(folder))?.[1]
  if (!lang) {
    const sample = ['repscope_contractor_rank0', 'mission_item_0055', 'chaineddeliverymodule_drop_long_001']
      .map((k) => pack.strings.get(k) ?? '')
      .join(' ')
    lang = SCRIPT_LANG.find(([re]) => re.test(sample))?.[1]
  }
  return lang ? `eng+${lang}` : 'eng'
}

// ---------------------------------------------------------------------------
// Rendering

export function packLookup(pack: LanguagePack | null, key: string | undefined): string | undefined {
  if (!pack || !key) return undefined
  return pack.strings.get(key.trim().replace(/^@/, '').toLowerCase())
}

/** In-game markup (`<EM4>…</EM4>`), escaped newlines and extra spaces removed. */
export function cleanPackText(value: string): string {
  return value
    .replace(/\\n/g, ' ')
    .replace(/<\/?[A-Za-z][^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface PackRenderContext {
  /** SCMDB token substitutions: `Token` → literal or `@key` */
  tokens?: Record<string, string>
  /** Runtime values such as Destination / Location */
  values?: Record<string, string | undefined>
  /** Text for a token nothing resolves; defaults to `[TOKEN]` */
  placeholder?: (name: string) => string
}

const MISSION_TOKEN = /~mission\(([^)]*)\)/gi

function lookupInsensitive(
  map: Record<string, string | undefined> | undefined,
  key: string,
): string | undefined {
  if (!map) return undefined
  const lower = key.toLowerCase()
  for (const [k, v] of Object.entries(map)) {
    if (v && k.toLowerCase() === lower) return v
  }
  return undefined
}

/** Fill `~mission(Token|Modifier)` from runtime values, then SCMDB substitutions. */
export function renderPackString(
  pack: LanguagePack | null,
  raw: string,
  ctx: PackRenderContext = {},
  depth = 0,
): { text: string; unresolved: string[] } {
  const unresolved: string[] = []
  const text = raw.replace(MISSION_TOKEN, (_match, inner: string) => {
    const full = inner.trim()
    const name = full.split('|')[0].trim()
    const base = name.replace(/\d+$/, '')
    const value =
      lookupInsensitive(ctx.values, full) ??
      lookupInsensitive(ctx.values, name) ??
      lookupInsensitive(ctx.values, base)
    if (value) return value
    const sub = lookupInsensitive(ctx.tokens, full) ?? lookupInsensitive(ctx.tokens, name)
    if (sub && depth < 3) {
      const resolved = sub.startsWith('@') ? packLookup(pack, sub) : sub
      if (resolved !== undefined) {
        const inner = renderPackString(pack, resolved, ctx, depth + 1)
        unresolved.push(...inner.unresolved)
        return inner.text
      }
    }
    unresolved.push(name)
    return ctx.placeholder ? ctx.placeholder(name) : `[${name.toUpperCase()}]`
  })
  return { text: cleanPackText(text), unresolved }
}
