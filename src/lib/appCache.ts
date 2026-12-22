import {
  DEFAULT_COURIER_RANK,
  DEFAULT_DELIVERY_TYPE,
  COURIER_RANKS,
  DELIVERY_TYPES,
  parseCourierRank,
} from './haulTypes'
import {
  createEmptyObjective,
  DEFAULT_PACKAGE_ITEM,
  legacyMissionToObjectives,
  missionTotalPackages,
  newObjectiveId,
  withObjectiveAggregates,
  type DraftObjective,
} from './objectives'
import { clampPackagesPerScu, DEFAULT_PACKAGES_PER_SCU } from './optimizer'
import { clampMissionCode } from './spread'
import type { DeliveryType, Mission, MissionPlace, MissionStop, PlaceReading } from '../types'

const STORAGE_KEY = 'sc-packages-app-cache-v1'

export type CapacityMode = 'ship' | 'custom'

export interface DraftCache {
  code: string
  name: string
  giver: string
  rank: string
  /** @deprecated prefer objectives — kept for migration / mirrors */
  pickupIds: string[]
  dropoffIds: string[]
  total: number
  rewardAuec: number
  item: string
  objectives: DraftObjective[]
  /** Sample delivery — auto title keeps a (DEMO) prefix */
  demo?: boolean
}

export interface AppCache {
  capacityMode: CapacityMode
  shipId: string
  customScu: number
  /** Hand-held packages that fit in one SCU of hold (grids that don't snap fit fewer). */
  packagesPerScu: number
  startId: string
  draftDelivery: DeliveryType
  draft: DraftCache
  missions: Mission[]
  /**
   * True after missions have been seeded or user-edited (incl. purge).
   * Prevents reloading demos over an intentionally empty list.
   */
  missionsInitialized: boolean
}

function defaultDraftObjective(): DraftObjective {
  return createEmptyObjective({
    item: DEFAULT_PACKAGE_ITEM,
    total: 1,
    pickups: [],
    dropoffs: [],
  })
}

export const DEFAULT_DRAFT: DraftCache = {
  code: 'C01',
  name: '',
  giver: '',
  rank: DEFAULT_COURIER_RANK,
  pickupIds: [],
  dropoffIds: [],
  total: 1,
  rewardAuec: 0,
  item: DEFAULT_PACKAGE_ITEM,
  objectives: [defaultDraftObjective()],
  demo: false,
}

export const DEFAULT_APP_CACHE: AppCache = {
  capacityMode: 'ship',
  shipId: '',
  customScu: 4,
  packagesPerScu: DEFAULT_PACKAGES_PER_SCU,
  startId: '',
  draftDelivery: DEFAULT_DELIVERY_TYPE,
  draft: { ...DEFAULT_DRAFT, objectives: [defaultDraftObjective()] },
  missions: [],
  missionsInitialized: false,
}

function isDeliveryType(v: unknown): v is DeliveryType {
  return typeof v === 'string' && (DELIVERY_TYPES as string[]).includes(v)
}

function sanitizeStops(raw: unknown, withConfirmed: boolean): MissionStop[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((p) => p && typeof (p as MissionStop).locationId === 'string')
    .map((p) => {
      const s = p as MissionStop
      return {
        locationId: s.locationId,
        count: Math.max(0, Math.round(Number(s.count)) || 0),
        ...(withConfirmed ? { confirmed: Boolean(s.confirmed) } : {}),
      }
    })
}

function sanitizeDraftObjective(raw: unknown): DraftObjective | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Partial<DraftObjective>
  return {
    id: typeof o.id === 'string' && o.id ? o.id : newObjectiveId(),
    item: typeof o.item === 'string' ? o.item : '',
    total: Math.max(0, Math.round(Number(o.total)) || 0),
    pickups: sanitizeStops(o.pickups, true),
    dropoffs: sanitizeStops(o.dropoffs, false),
    ...(typeof o.pickupAuto === 'boolean' ? { pickupAuto: o.pickupAuto } : {}),
    ...(typeof o.dropoffAuto === 'boolean' ? { dropoffAuto: o.dropoffAuto } : {}),
  }
}

/** Mirror flat draft fields from objectives (first / aggregates). */
export function syncDraftFromObjectives(draft: DraftCache): DraftCache {
  const objectives =
    draft.objectives?.length > 0
      ? draft.objectives
      : [
          createEmptyObjective({
            item: draft.item,
            total: draft.total,
            pickups: draft.pickupIds.map((locationId) => ({ locationId, count: 0 })),
            dropoffs: draft.dropoffIds.map((locationId) => ({ locationId, count: 0 })),
          }),
        ]
  const first = objectives[0]
  const allPickups = [
    ...new Set(objectives.flatMap((o) => o.pickups.map((p) => p.locationId))),
  ]
  const allDropoffs = [
    ...new Set(objectives.flatMap((o) => o.dropoffs.map((d) => d.locationId))),
  ]
  const items = [...new Set(objectives.map((o) => o.item.trim()).filter(Boolean))]
  return {
    ...draft,
    objectives,
    pickupIds: allPickups,
    dropoffIds: allDropoffs,
    total: Math.max(1, missionTotalPackages(objectives) || draft.total || 1),
    item:
      items.length === 1
        ? items[0]
        : items.length > 1
          ? items.join(', ')
          : first?.item ?? draft.item,
  }
}

function sanitizeMission(raw: unknown): Mission | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Partial<Mission> & { objectives?: unknown }
  const hasFlat =
    Array.isArray(m.pickups) &&
    Array.isArray(m.dropoffs) &&
    m.pickups.length + m.dropoffs.length > 0
  const hasObjectives = Array.isArray(m.objectives) && m.objectives.length > 0
  if (!m.id || !m.name) return null
  if (!hasFlat && !hasObjectives) return null

  const deliveryType = isDeliveryType(m.deliveryType) ? m.deliveryType : DEFAULT_DELIVERY_TYPE
  const rankRaw = typeof m.rank === 'string' ? m.rank.trim() : ''
  const rank = rankRaw || parseCourierRank(String(m.name)) || undefined

  const pickups = sanitizeStops(m.pickups, true)
  const dropoffs = sanitizeStops(m.dropoffs, false)

  const objectives = legacyMissionToObjectives({
    item: typeof m.item === 'string' ? m.item : undefined,
    total: Math.max(1, Number(m.total) || 1),
    pickups,
    dropoffs,
    objectives: hasObjectives
      ? (m.objectives as Mission['objectives'])
      : undefined,
  })

  return withObjectiveAggregates({
    id: String(m.id),
    code:
      typeof m.code === 'string' && m.code.trim()
        ? clampMissionCode(m.code)
        : 'C01',
    name: String(m.name),
    ...(m.nameAuto === true ? { nameAuto: true as const } : {}),
    deliveryType,
    rank: rank
      ? (COURIER_RANKS as string[]).includes(rank)
        ? (rank as (typeof COURIER_RANKS)[number])
        : rank
      : undefined,
    giver: typeof m.giver === 'string' ? m.giver : undefined,
    item: typeof m.item === 'string' ? m.item : undefined,
    rewardAuec: typeof m.rewardAuec === 'number' ? m.rewardAuec : undefined,
    total: Math.max(1, Number(m.total) || 1),
    pickups,
    dropoffs,
    objectives,
    source:
      m.source === 'ocr' || m.source === 'demo' || m.source === 'manual'
        ? m.source
        : 'manual',
    ...(typeof m.templateId === 'string' && m.templateId ? { templateId: m.templateId } : {}),
    ...(m.enabled === false ? { enabled: false as const } : {}),
    ...sanitizePlaces(m.places),
  })
}

const MAX_READINGS = 12

/** Readings per custom stop; drops anything malformed. */
export function sanitizePlaces(raw: unknown): { places?: Record<string, MissionPlace> } {
  if (!raw || typeof raw !== 'object') return {}
  const places: Record<string, MissionPlace> = {}
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!id.startsWith('custom-') || !value || typeof value !== 'object') continue
    const list = (value as { readings?: unknown }).readings
    if (!Array.isArray(list)) continue
    const readings = list
      .filter(
        (r): r is PlaceReading =>
          Boolean(r) &&
          typeof r.fromId === 'string' &&
          r.fromId.length > 0 &&
          typeof r.km === 'number' &&
          Number.isFinite(r.km) &&
          r.km >= 0 &&
          r.km < 1e7,
      )
      .slice(0, MAX_READINGS)
      .map((r) => ({ fromId: r.fromId, km: r.km }))
    if (readings.length) places[id] = { readings }
  }
  return Object.keys(places).length ? { places } : {}
}

function sanitizeDraft(raw: unknown): DraftCache {
  const d = raw && typeof raw === 'object' ? (raw as Partial<DraftCache>) : {}
  const rank =
    typeof d.rank === 'string' && d.rank.trim()
      ? d.rank.trim()
      : parseCourierRank(typeof d.name === 'string' ? d.name : '') || DEFAULT_DRAFT.rank

  const pickupIds = Array.isArray(d.pickupIds)
    ? d.pickupIds.filter((x): x is string => typeof x === 'string')
    : []
  const dropoffIds = Array.isArray(d.dropoffIds)
    ? d.dropoffIds.filter((x): x is string => typeof x === 'string')
    : []
  const total = Math.max(1, Math.round(Number(d.total)) || DEFAULT_DRAFT.total)
  const item = typeof d.item === 'string' ? d.item : DEFAULT_DRAFT.item

  let objectives: DraftObjective[] = []
  if (Array.isArray(d.objectives) && d.objectives.length) {
    objectives = d.objectives
      .map(sanitizeDraftObjective)
      .filter((o): o is DraftObjective => o != null)
  }
  if (!objectives.length) {
    objectives = [
      createEmptyObjective({
        item,
        total,
        pickups: pickupIds.map((locationId) => ({ locationId, count: 0 })),
        dropoffs: dropoffIds.map((locationId) => ({ locationId, count: 0 })),
      }),
    ]
  }

  return syncDraftFromObjectives({
    code:
      typeof d.code === 'string' && d.code.trim()
        ? clampMissionCode(d.code)
        : DEFAULT_DRAFT.code,
    name: typeof d.name === 'string' ? d.name : DEFAULT_DRAFT.name,
    giver: typeof d.giver === 'string' ? d.giver : '',
    rank,
    pickupIds,
    dropoffIds,
    total,
    rewardAuec: Math.max(0, Number(d.rewardAuec) || 0),
    item,
    objectives,
    demo:
      typeof d.demo === 'boolean'
        ? d.demo
        : typeof d.name === 'string' && /^\(DEMO\)/i.test(d.name.trim()),
  })
}

export function coerceMissions(raw: unknown): Mission[] {
  if (!Array.isArray(raw)) return []
  return raw.map(sanitizeMission).filter((m): m is Mission => m != null)
}

export function loadAppCache(): AppCache {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw)
      return {
        ...DEFAULT_APP_CACHE,
        draft: { ...DEFAULT_DRAFT, objectives: [defaultDraftObjective()] },
      }
    const parsed = JSON.parse(raw) as Partial<AppCache>
    const missions = coerceMissions(parsed.missions)
    // Caches without the flag: treat non-empty as initialized; empty as not
    // (so first visit still gets demos). Explicit false/true from newer saves wins.
    const missionsInitialized =
      typeof parsed.missionsInitialized === 'boolean'
        ? parsed.missionsInitialized
        : missions.length > 0
    return {
      capacityMode: parsed.capacityMode === 'custom' ? 'custom' : 'ship',
      shipId: typeof parsed.shipId === 'string' ? parsed.shipId : '',
      customScu: Math.max(0, Number(parsed.customScu) || DEFAULT_APP_CACHE.customScu),
      packagesPerScu: clampPackagesPerScu(
        Number(parsed.packagesPerScu) || DEFAULT_PACKAGES_PER_SCU,
      ),
      startId: typeof parsed.startId === 'string' ? parsed.startId : '',
      draftDelivery: isDeliveryType(parsed.draftDelivery)
        ? parsed.draftDelivery
        : DEFAULT_DELIVERY_TYPE,
      draft: sanitizeDraft(parsed.draft),
      missions,
      missionsInitialized,
    }
  } catch {
    return {
      ...DEFAULT_APP_CACHE,
      draft: { ...DEFAULT_DRAFT, objectives: [defaultDraftObjective()] },
    }
  }
}

export function saveAppCache(partial: AppCache): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(partial))
  } catch {
    // Quota / private mode — ignore
  }
}
