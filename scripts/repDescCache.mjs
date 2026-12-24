/**
 * Read Reputation & Career dossier text from the local Star Citizen
 * language file. The descriptions stay on this computer and are not
 * copied into the project.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const CACHE_DIR = join(homedir(), 'AppData', 'Local', 'sc-router', 'rep-desc')
const CACHE_FILE = join(CACHE_DIR, 'dossiers.json')

const ALIASES = {
  covalexindependentcontractors: 'covalex',
  academyofscience: 'academyofscience',
  academyofsciences: 'academyofscience',
  tarpits: 'tarpits',
}

export function factionDescKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function findIni() {
  const roots = [
    process.env.STAR_CITIZEN_DIR,
    'D:\\Roberts Space Industries\\StarCitizen',
    'C:\\Program Files\\Roberts Space Industries\\StarCitizen',
    'E:\\Roberts Space Industries\\StarCitizen',
    join(homedir(), 'Roberts Space Industries', 'StarCitizen'),
  ].filter(Boolean)
  for (const root of roots) {
    for (const channel of ['LIVE', 'PTU', 'EPTU', 'HOTFIX']) {
      for (const data of ['Data', 'data']) {
        const ini = join(root, channel, data, 'Localization', 'english', 'global.ini')
        if (existsSync(ini)) return ini
      }
    }
  }
  return ''
}

function decodeIni(value) {
  return value
    .replace(/\\n/g, '\n')
    .replace(/\\"/g, '"')
    .trim()
}

function readDossiers(iniPath) {
  const text = readFileSync(iniPath, 'utf8').replace(/^\uFEFF/, '')
  const groups = new Map()
  for (const line of text.split(/\r?\n/)) {
    const split = line.indexOf('=')
    if (split < 1) continue
    const rawKey = line.slice(0, split)
    const marker = rawKey.indexOf('_RepUI_')
    if (marker < 1) continue
    const prefix = rawKey.slice(0, marker)
    const field = rawKey.slice(marker + '_RepUI_'.length).replace(/,P$/, '')
    const value = decodeIni(line.slice(split + 1))
    if (!value) continue
    const group = groups.get(prefix) ?? {}
    group[field] = value
    groups.set(prefix, group)
  }

  const dossiers = {}
  for (const group of groups.values()) {
    const name = group.Name || group.DisplayName || ''
    const key = factionDescKey(name)
    if (!key) continue
    dossiers[key] = {
      name,
      description: group.Description || group.Biography || '',
      area: group.Area || group.Location || '',
      focus: group.Focus || group.Occupation || '',
      founded: group.Founded || '',
      headquarters: group.Headquarters || group.Headquaters || group.HQ || '',
      leadership: group.Leadership || '',
    }
  }
  return dossiers
}

function cacheIsFresh(iniPath) {
  if (!existsSync(CACHE_FILE) || !iniPath) return false
  try {
    const cached = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
    return cached.ini === iniPath && cached.mtime === statSync(iniPath).mtimeMs
  } catch {
    return false
  }
}

let pending = null

/** Build the dossier cache from the local language file when it is available. */
export function ensureRepDescriptions() {
  if (pending) return pending
  pending = Promise.resolve().then(() => {
    const iniPath = findIni()
    if (cacheIsFresh(iniPath)) return CACHE_FILE
    if (!iniPath) return existsSync(CACHE_FILE) ? CACHE_FILE : ''
    const dossiers = readDossiers(iniPath)
    mkdirSync(dirname(CACHE_FILE), { recursive: true })
    writeFileSync(
      CACHE_FILE,
      JSON.stringify({ ini: iniPath, mtime: statSync(iniPath).mtimeMs, dossiers }),
    )
    return CACHE_FILE
  }).finally(() => {
    pending = null
  })
  return pending
}

export function cachedRepDescription(name) {
  if (!existsSync(CACHE_FILE)) return null
  try {
    const cached = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
    const key = factionDescKey(name)
    const alias = ALIASES[key] || key
    return cached.dossiers?.[alias] ?? cached.dossiers?.[key] ?? null
  } catch {
    return null
  }
}
