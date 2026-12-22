import bundled from '../data/scmdbDeliveries.json'
import { createMission, formatDemoMissionCode, spreadPackages } from './spread'
import { MAX_DELIVERY_STOPS, parseDeliveryType } from './haulTypes'
import { haulScopeOf, locationsShareScope } from './haulScope'
import { createEmptyObjective, DEFAULT_PACKAGE_ITEM } from './objectives'
import {
  buildDeliveryCatalog,
  type ScmdbDeliveryCatalog,
  type ScmdbDeliveryTemplate,
} from './scmdbDeliveries'
import { findLocationByName, getAllLocations, getLocation } from '../store/catalog'
import type { Location, Mission, MissionObjective } from '../types'
import { createDemoMission } from '../data/demoMissions'
import { templateGiver, templateTitle } from './contractText'
import type { LanguagePack } from './languagePack'

export type { ScmdbDeliveryTemplate } from './scmdbDeliveries'

const CACHE_KEY = 'sc-packages-scmdb-deliveries-v1'
const REFRESHED_AT_KEY = 'sc-packages-scmdb-refreshed-at'
/** Local wall-clock hours when SCMDB is auto-refreshed. */
export const SCMDB_REFRESH_HOURS = [0, 6, 12, 18] as const

let catalog: ScmdbDeliveryCatalog | null = null
let refreshPromise: Promise<ScmdbDeliveryCatalog> | null = null

function asCatalog(raw: unknown): ScmdbDeliveryCatalog | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Partial<ScmdbDeliveryCatalog>
  if (!Array.isArray(c.deliveries) || !c.deliveries.length) return null
  const deliveries = c.deliveries as ScmdbDeliveryTemplate[]
  const givers = Array.isArray(c.givers)
    ? c.givers.filter((g): g is string => typeof g === 'string' && Boolean(g.trim()))
    : [...new Set(deliveries.map((d) => d.giver).filter((g): g is string => Boolean(g)))]
  return {
    version: String(c.version || 'bundled'),
    generatedAt: String(c.generatedAt || ''),
    count: deliveries.length,
    givers: [...new Set(givers)].sort((a, b) => a.localeCompare(b)),
    deliveries,
  }
}

function readCache(): ScmdbDeliveryCatalog | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    return asCatalog(JSON.parse(raw))
  } catch {
    return null
  }
}

function writeCache(c: ScmdbDeliveryCatalog): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(c))
    localStorage.setItem(REFRESHED_AT_KEY, String(Date.now()))
  } catch {
    // Quota / private mode — keep in-memory only
  }
}

function getRefreshedAt(): number {
  const n = Number(localStorage.getItem(REFRESHED_AT_KEY) || 0)
  return Number.isFinite(n) ? n : 0
}

/** Most recent 00/06/12/18 slot at or before `now` (local time). */
export function lastScmdbRefreshSlot(now = new Date()): Date {
  const d = new Date(now)
  for (let i = SCMDB_REFRESH_HOURS.length - 1; i >= 0; i--) {
    d.setHours(SCMDB_REFRESH_HOURS[i], 0, 0, 0)
    if (d.getTime() <= now.getTime()) return new Date(d)
  }
  d.setDate(d.getDate() - 1)
  d.setHours(SCMDB_REFRESH_HOURS[SCMDB_REFRESH_HOURS.length - 1], 0, 0, 0)
  return d
}

/** Next 00/06/12/18 slot strictly after `now`. */
export function nextScmdbRefreshSlot(now = new Date()): Date {
  for (let day = 0; day <= 1; day++) {
    for (const hour of SCMDB_REFRESH_HOURS) {
      const t = new Date(now)
      t.setDate(t.getDate() + day)
      t.setHours(hour, 0, 0, 0)
      if (t.getTime() > now.getTime()) return t
    }
  }
  const fallback = new Date(now)
  fallback.setDate(fallback.getDate() + 1)
  fallback.setHours(0, 0, 0, 0)
  return fallback
}

function emptyCatalog(): ScmdbDeliveryCatalog {
  return { version: 'empty', generatedAt: '', count: 0, givers: [], deliveries: [] }
}

/** Active courier givers from SCMDB delivery contracts, as the language pack names them. */
export function listScmdbGivers(): string[] {
  const c = loadScmdbDeliveryCatalog()
  const named = c.deliveries.map((d) => templateGiver(d)).filter((g): g is string => Boolean(g))
  return [...new Set(named.length ? named : c.givers)].sort((a, b) => a.localeCompare(b))
}

/** Contract titles for the mission-name suggestions (titles that need a stop omitted). */
export function listScmdbMissionTitles(): string[] {
  const titles = loadScmdbDeliveryCatalog()
    .deliveries.map((d) => templateTitle(d))
    .filter((t) => !t.unresolved)
    .map((t) => t.text)
  return [...new Set(titles)].sort((a, b) => a.localeCompare(b))
}

/**
 * Load cached / bundled SCMDB deliveries only — never hits the network.
 * Live updates go through {@link refreshScmdbDeliveryCatalog}.
 */
export function loadScmdbDeliveryCatalog(): ScmdbDeliveryCatalog {
  if (catalog) return catalog
  catalog = readCache() ?? asCatalog(bundled) ?? emptyCatalog()
  return catalog
}

/** Fetch latest SCMDB dump (via Vite proxy), filter, and persist. */
export async function refreshScmdbDeliveryCatalog(): Promise<ScmdbDeliveryCatalog> {
  if (refreshPromise) return refreshPromise

  refreshPromise = (async () => {
    try {
      const versionsRes = await fetch('/scmdb-data/versions.json', {
        headers: { Accept: 'application/json' },
      })
      if (!versionsRes.ok) throw new Error(`SCMDB versions ${versionsRes.status}`)
      const versions = (await versionsRes.json()) as Array<{ version: string; file: string }>
      const latest = versions?.[0]
      if (!latest?.file) throw new Error('No SCMDB version listed')

      const dataRes = await fetch(`/scmdb-data/${latest.file}`, {
        headers: { Accept: 'application/json' },
      })
      if (!dataRes.ok) throw new Error(`SCMDB dump ${dataRes.status}`)
      const built = buildDeliveryCatalog(await dataRes.json(), latest.version)
      if (!built.deliveries.length) throw new Error('SCMDB delivery filter returned empty')

      catalog = built
      writeCache(built)
      return built
    } catch (err) {
      if (!catalog) catalog = loadScmdbDeliveryCatalog()
      throw err
    } finally {
      refreshPromise = null
    }
  })()

  return refreshPromise
}

/**
 * Auto-refresh at 00:00 / 06:00 / 12:00 / 18:00 local time.
 * Also catches up once if the last successful refresh is older than the
 * most recent slot (e.g. app was closed over a boundary).
 * Returns a dispose function.
 */
export function startScmdbRefreshSchedule(onRefreshed?: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let cancelled = false

  const run = async () => {
    if (cancelled) return
    try {
      await refreshScmdbDeliveryCatalog()
      onRefreshed?.()
    } catch {
      // Soft-fail — Demo keeps using cache/bundle
    }
  }

  const scheduleNext = () => {
    if (cancelled) return
    const delay = Math.max(1000, nextScmdbRefreshSlot().getTime() - Date.now())
    timer = setTimeout(() => {
      void run().finally(scheduleNext)
    }, delay)
  }

  // Catch-up only if we previously refreshed and missed a later slot while closed.
  const refreshedAt = getRefreshedAt()
  const lastSlot = lastScmdbRefreshSlot().getTime()
  if (refreshedAt > 0 && refreshedAt < lastSlot) {
    void run().finally(scheduleNext)
  } else {
    scheduleNext()
  }

  return () => {
    cancelled = true
    if (timer) clearTimeout(timer)
  }
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function catalogStops(names: string[]): Location[] {
  const out: Location[] = []
  for (const name of names) {
    const loc = findLocationByName(name)
    if (loc && !out.some((l) => l.id === loc.id)) out.push(loc)
  }
  return out
}

/**
 * Real catalog stops for a template: its named SCMDB pools when they resolve,
 * otherwise an anchor plus neighbours inside the delivery's scope.
 */
function pickStops(t: ScmdbDeliveryTemplate): { pickups: Location[]; dropoffs: Location[] } | null {
  const pickupCount = Math.min(MAX_DELIVERY_STOPS, t.pickups)
  const dropoffCount = Math.min(MAX_DELIVERY_STOPS, t.dropoffs)
  const named = {
    pickups: shuffle(catalogStops(t.pickupPool)).slice(0, pickupCount),
    dropoffs: shuffle(catalogStops(t.dropoffPool)).slice(0, dropoffCount),
  }
  if (
    named.pickups.length === pickupCount &&
    named.dropoffs.length === dropoffCount &&
    !named.pickups.some((p) => named.dropoffs.some((d) => d.id === p.id))
  ) {
    return named
  }

  const all = getAllLocations().filter((l) => !l.id.startsWith('custom-'))
  const inSystem = t.system ? all.filter((l) => l.system === t.system) : all
  const pool = inSystem.length >= pickupCount + dropoffCount ? inSystem : all
  const scope = haulScopeOf(t.deliveryType)
  const need = pickupCount + dropoffCount
  for (const anchor of shuffle(pool).slice(0, 40)) {
    const near = pool.filter((l) => l.id !== anchor.id && locationsShareScope(anchor, l, scope))
    if (near.length < need - 1) continue
    const stops = [anchor, ...shuffle(near).slice(0, need - 1)]
    return { pickups: stops.slice(0, pickupCount), dropoffs: stops.slice(pickupCount) }
  }
  return null
}

/** Packages per pickup→drop-off pair, spread the way the contract shape implies. */
function demoObjectives(
  pickups: Location[],
  dropoffs: Location[],
  packages: number,
): MissionObjective[] {
  const pairs: Array<[Location, Location]> =
    pickups.length === 1
      ? dropoffs.map((d) => [pickups[0], d])
      : dropoffs.length === 1
        ? pickups.map((p) => [p, dropoffs[0]])
        : pickups.map((p, i) => [p, dropoffs[i % dropoffs.length]])
  const counts = spreadPackages(packages, pairs.length)
  return pairs.map(([p, d], i) =>
    createEmptyObjective({
      item: DEFAULT_PACKAGE_ITEM,
      total: counts[i],
      pickups: [{ locationId: p.id, count: counts[i], confirmed: false }],
      dropoffs: [{ locationId: d.id, count: counts[i] }],
    }),
  )
}

/**
 * Build one demo mission from SCMDB template `index` (wraps).
 * Falls back to hardcoded samples if the catalog or locations are empty.
 */
export function createScmdbDemoMission(
  templates: ScmdbDeliveryTemplate[],
  index: number,
  code?: string,
): Mission {
  if (!templates.length) return createDemoMission(index, code)
  const i = ((index % templates.length) + templates.length) % templates.length
  const t = templates[i]
  const stops = pickStops(t)
  if (!stops) return createDemoMission(index, code)

  const objectives = demoObjectives(stops.pickups, stops.dropoffs, t.packages)
  const title = templateTitle(t, {
    destination: stops.dropoffs[0].shortName,
    location: stops.pickups[0].shortName,
  }).text
  const deliveryType = parseDeliveryType(t.deliveryType) ?? parseDeliveryType(title)

  const mission = createMission({
    code: code ?? formatDemoMissionCode(i + 1),
    name: demoName(title),
    deliveryType,
    rank: t.rank,
    giver: templateGiver(t),
    item: DEFAULT_PACKAGE_ITEM,
    total: objectives.reduce((s, o) => s + o.total, 0),
    rewardAuec: t.rewardAuec || undefined,
    pickupIds: stops.pickups.map((l) => l.id),
    dropoffIds: stops.dropoffs.map((l) => l.id),
    source: 'demo',
    objectives,
  })
  return { ...mission, templateId: t.id }
}

function demoName(title: string): string {
  return `(DEMO) ${title}`.replace(/^\(DEMO\)\s*\(DEMO\)/i, '(DEMO)')
}

/**
 * Re-render a contract mission's title and giver after the language pack
 * changes. Anything the user renamed (no longer the `prev` rendering) is kept.
 */
export function retitleScmdbMission(
  m: Mission,
  prev: LanguagePack | null,
  next: LanguagePack | null,
): Mission {
  const stops = {
    destination: getLocation(m.dropoffs[0]?.locationId ?? '')?.shortName,
    location: getLocation(m.pickups[0]?.locationId ?? '')?.shortName,
  }
  const deliveries = loadScmdbDeliveryCatalog().deliveries
  const t = m.templateId
    ? deliveries.find((d) => d.id === m.templateId)
    : findTemplateByTitle(m, stops, prev)
  if (!t) return m
  const wrap = m.source === 'demo' ? demoName : (s: string) => s
  const prevName = wrap(templateTitle(t, stops, prev).text)
  const nextName = wrap(templateTitle(t, stops, next).text)
  const prevGiver = templateGiver(t, prev)
  const name = m.name.trim() === prevName ? nextName : m.name
  const giver = m.giver && m.giver === prevGiver ? templateGiver(t, next) : m.giver
  if (name === m.name && giver === m.giver && m.templateId) return m
  return { ...m, name, giver, templateId: t.id }
}

/**
 * Contract whose `prev` title is exactly this mission's name (seed demos and
 * OCR'd missions carry no template id). Giver and stop system break ties.
 */
function findTemplateByTitle(
  m: Mission,
  stops: { destination?: string; location?: string },
  prev: LanguagePack | null,
): ScmdbDeliveryTemplate | undefined {
  const name = m.name.trim().replace(/^\(DEMO\)\s*/i, '')
  let found = loadScmdbDeliveryCatalog().deliveries.filter(
    (t) => templateTitle(t, stops, prev).text === name,
  )
  if (m.giver) {
    const byGiver = found.filter((t) => templateGiver(t, prev) === m.giver || t.giver === m.giver)
    if (byGiver.length) found = byGiver
  }
  const system = getLocation(m.pickups[0]?.locationId ?? '')?.system
  if (system) {
    const bySystem = found.filter((t) => !t.system || t.system === system)
    if (bySystem.length) found = bySystem
  }
  return found[0]
}
