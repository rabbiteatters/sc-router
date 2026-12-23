import { locationLabel } from '../store/catalog'
import type { Mission, MissionObjective, MissionStop } from '../types'
import { buildDropoffs, buildStops } from './spread'

/** Item name used when the contract only says "package". */
export const DEFAULT_PACKAGE_ITEM = 'Package'

/** Common hand-carried contract items; missions add their own names on top. */
export const PACKAGE_ITEM_SUGGESTIONS = [
  DEFAULT_PACKAGE_ITEM,
  'Black Box',
  'Data Drive',
  'Medical Supplies',
  'Supplies',
  'Ship Component',
]

export function packageItemSuggestions(missions: { objectives: MissionObjective[] }[]): string[] {
  const used = missions.flatMap((m) => m.objectives.map((o) => o.item.trim())).filter(Boolean)
  return [...new Set([...PACKAGE_ITEM_SUGGESTIONS, ...used])]
}

export function newObjectiveId(): string {
  return crypto.randomUUID()
}

export function createEmptyObjective(
  partial?: Partial<MissionObjective>,
): MissionObjective {
  return {
    id: partial?.id ?? newObjectiveId(),
    item: partial?.item ?? '',
    total: Math.max(0, Math.round(partial?.total ?? 0)),
    pickups: partial?.pickups?.map(cloneStop) ?? [],
    dropoffs: partial?.dropoffs?.map(cloneStop) ?? [],
    ...(typeof partial?.pickupAuto === 'boolean' ? { pickupAuto: partial.pickupAuto } : {}),
    ...(typeof partial?.dropoffAuto === 'boolean' ? { dropoffAuto: partial.dropoffAuto } : {}),
    ...(partial?.loadNote ? { loadNote: partial.loadNote } : {}),
  }
}

function cloneStop(s: MissionStop): MissionStop {
  return {
    locationId: s.locationId,
    count: Math.max(0, Math.round(s.count) || 0),
    confirmed: Boolean(s.confirmed),
  }
}

export function sanitizeObjective(raw: unknown): MissionObjective | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Partial<MissionObjective>
  const pickups: MissionStop[] = Array.isArray(o.pickups)
    ? o.pickups
        .filter((p) => p && typeof p.locationId === 'string')
        .map((p) => ({
          locationId: p.locationId,
          count: Math.max(0, Math.round(Number(p.count)) || 0),
          confirmed: Boolean(p.confirmed),
        }))
    : []
  const dropoffs: MissionStop[] = Array.isArray(o.dropoffs)
    ? o.dropoffs
        .filter((d) => d && typeof d.locationId === 'string')
        .map((d) => ({
          locationId: d.locationId,
          count: Math.max(0, Math.round(Number(d.count)) || 0),
        }))
    : []
  return {
    id: typeof o.id === 'string' && o.id ? o.id : newObjectiveId(),
    item: typeof o.item === 'string' ? o.item : '',
    total: Math.max(0, Math.round(Number(o.total)) || 0),
    pickups,
    dropoffs,
    ...optionalAuto(o.pickupAuto, o.dropoffAuto),
    ...(typeof o.loadNote === 'string' && o.loadNote.trim()
      ? { loadNote: o.loadNote.trim().slice(0, 80) }
      : {}),
  }
}

function optionalAuto(
  pickupAuto: unknown,
  dropoffAuto: unknown,
): { pickupAuto?: boolean; dropoffAuto?: boolean } {
  return {
    ...(typeof pickupAuto === 'boolean' ? { pickupAuto } : {}),
    ...(typeof dropoffAuto === 'boolean' ? { dropoffAuto } : {}),
  }
}

/** Wrap flat mission stops into a single objective. */
export function legacyMissionToObjectives(
  m: Pick<Mission, 'item' | 'total' | 'pickups' | 'dropoffs'> & {
    objectives?: MissionObjective[]
  },
): MissionObjective[] {
  if (Array.isArray(m.objectives) && m.objectives.length) {
    return m.objectives.map((o) => sanitizeObjective(o)).filter((o): o is MissionObjective => o != null)
  }
  return [
    createEmptyObjective({
      item: m.item ?? '',
      total: Math.max(0, Number(m.total) || 0),
      pickups: m.pickups ?? [],
      dropoffs: m.dropoffs ?? [],
    }),
  ]
}

export function missionTotalPackages(objectives: MissionObjective[]): number {
  return objectives.reduce((s, o) => s + Math.max(0, o.total), 0)
}

export function missionItemLabel(objectives: MissionObjective[]): string {
  const names = [
    ...new Set(objectives.map((o) => o.item.trim()).filter(Boolean)),
  ]
  if (!names.length) return ''
  if (names.length === 1) return names[0]
  return `${names.length} items`
}

/** Name to match on the marker. A note replaces the contract-board name. */
export function packageMarkerName(item: string | undefined, note?: string): string {
  return note?.trim() || item?.trim() || DEFAULT_PACKAGE_ITEM
}

/** Contract-board name, when a note has replaced it for the marker. */
export function packageContractName(item: string | undefined, note?: string): string {
  const contract = item?.trim() || DEFAULT_PACKAGE_ITEM
  const marker = note?.trim()
  return marker && marker !== contract ? contract : ''
}

/** Marker names for the mission list, falling back to contract-board names. */
export function missionMarkerLabel(objectives: MissionObjective[]): string {
  const names = [
    ...new Set(
      objectives
        .map((o) => packageMarkerName(o.item, o.loadNote))
        .filter((name) => name && name !== DEFAULT_PACKAGE_ITEM),
    ),
  ]
  if (!names.length) return ''
  if (names.length === 1) return names[0]
  return `${names.length} items`
}

/** "1 package" / "3 packages" */
export function formatPackages(n: number): string {
  const count = Math.max(0, Math.round(n) || 0)
  return `${count} ${count === 1 ? 'package' : 'packages'}`
}

/** Flatten pickups across objectives (first occurrence wins for confirmed). */
export function flattenPickups(objectives: MissionObjective[]): MissionStop[] {
  const out: MissionStop[] = []
  const seen = new Set<string>()
  for (const o of objectives) {
    for (const p of o.pickups) {
      if (seen.has(p.locationId)) continue
      seen.add(p.locationId)
      out.push(cloneStop(p))
    }
  }
  return out
}

export function flattenDropoffs(objectives: MissionObjective[]): MissionStop[] {
  const out: MissionStop[] = []
  const seen = new Set<string>()
  for (const o of objectives) {
    for (const d of o.dropoffs) {
      if (seen.has(d.locationId)) continue
      seen.add(d.locationId)
      out.push({ locationId: d.locationId, count: d.count })
    }
  }
  return out
}

/** Set mission aggregates from objectives (mutates copy). */
export function withObjectiveAggregates<T extends {
  objectives: MissionObjective[]
  item?: string
  total: number
  pickups: MissionStop[]
  dropoffs: MissionStop[]
}>(mission: T): T {
  const objectives = mission.objectives.length
    ? mission.objectives
    : legacyMissionToObjectives(mission)
  return {
    ...mission,
    objectives,
    total: Math.max(1, missionTotalPackages(objectives) || 1),
    item: missionItemLabel(objectives) || undefined,
    pickups: flattenPickups(objectives),
    dropoffs: flattenDropoffs(objectives),
  }
}

export function objectiveRouteParts(objectives: MissionObjective[]): {
  from: string
  to: string
  pickupCount: number
  dropoffCount: number
} {
  const pickupIds = [
    ...new Set(objectives.flatMap((o) => o.pickups.map((p) => p.locationId))),
  ]
  const dropoffIds = [
    ...new Set(objectives.flatMap((o) => o.dropoffs.map((d) => d.locationId))),
  ]
  return {
    from: pickupIds[0] ? locationLabel(pickupIds[0]) : '',
    to: dropoffIds.length
      ? locationLabel(dropoffIds[dropoffIds.length - 1])
      : '',
    pickupCount: pickupIds.length,
    dropoffCount: dropoffIds.length,
  }
}

export function objectiveSummaryLine(obj: MissionObjective): string {
  const from = obj.pickups[0] ? locationLabel(obj.pickups[0].locationId) : '—'
  const to = obj.dropoffs.length
    ? locationLabel(obj.dropoffs[obj.dropoffs.length - 1].locationId)
    : '—'
  const fromPart = obj.pickups.length > 1 ? 'MULTI' : from
  const toPart = obj.dropoffs.length > 1 ? 'MULTI' : to
  const pickSum = obj.pickups.reduce((s, p) => s + p.count, 0)
  const dropSum = obj.dropoffs.reduce((s, d) => s + d.count, 0)
  return `${obj.item.trim() || DEFAULT_PACKAGE_ITEM} · ${formatPackages(obj.total)} · ${fromPart} → ${toPart} · ${obj.pickups.length}↑ ${obj.dropoffs.length}↓ · ${pickSum}/${dropSum}`
}

/** Spread total across current pickup/dropoff location lists. */
export function spreadObjectiveTotal(obj: MissionObjective): MissionObjective {
  const total = Math.max(0, Math.round(obj.total))
  const pickupIds = obj.pickups.map((p) => p.locationId)
  const dropoffIds = obj.dropoffs.map((d) => d.locationId)
  return {
    ...obj,
    total,
    pickups: pickupIds.length ? buildStops(pickupIds, total) : [],
    dropoffs: dropoffIds.length ? buildDropoffs(dropoffIds, total) : [],
  }
}

/** Respread one side from Total; leaves the other side unchanged. */
export function spreadObjectiveSide(
  obj: MissionObjective,
  side: 'pickup' | 'dropoff',
): MissionObjective {
  const total = Math.max(0, Math.round(obj.total))
  if (side === 'pickup') {
    const pickupIds = obj.pickups.map((p) => p.locationId)
    return { ...obj, pickups: pickupIds.length ? buildStops(pickupIds, total) : [] }
  }
  const dropoffIds = obj.dropoffs.map((d) => d.locationId)
  return { ...obj, dropoffs: dropoffIds.length ? buildDropoffs(dropoffIds, total) : [] }
}

/**
 * When a side has exactly one location, keep that stop's count equal to Total.
 * Multi-location sides are left unchanged.
 */
function syncSingletonStops(obj: MissionObjective, nextTotal: number): MissionObjective {
  const total = Math.max(0, Math.round(nextTotal) || 0)
  let pickups = obj.pickups
  let dropoffs = obj.dropoffs
  if (pickups.length === 1 && pickups[0].count !== total) {
    pickups = [{ ...pickups[0], count: total }]
  }
  if (dropoffs.length === 1 && dropoffs[0].count !== total) {
    dropoffs = [{ ...dropoffs[0], count: total }]
  }
  return { ...obj, total, pickups, dropoffs }
}

/**
 * True when this side's per-stop counts are an unset split of the total.
 * Older missions with several unconfirmed stops are treated as unset.
 */
export function sideAutoBalance(
  obj: MissionObjective,
  side: 'pickup' | 'dropoff',
): boolean {
  const stops = side === 'pickup' ? obj.pickups : obj.dropoffs
  if (stops.length < 2) return false
  const flag = side === 'pickup' ? obj.pickupAuto : obj.dropoffAuto
  if (flag === true) return true
  if (flag === false) return false
  return stops.some((s) => !s.confirmed)
}

/** This stop's count is an unconfirmed auto balance, not an entered amount. */
export function stopIsAutoBalance(
  objective: MissionObjective,
  side: 'pickup' | 'dropoff',
  locationId: string,
): boolean {
  const stops = side === 'pickup' ? objective.pickups : objective.dropoffs
  const match = stops.find((s) => s.locationId === locationId)
  if (!match || match.confirmed || stops.length < 2) return false
  const flag = side === 'pickup' ? objective.pickupAuto : objective.dropoffAuto
  if (flag === false) return false
  return true
}

/**
 * Split the unknown remainder of Total across unconfirmed stops.
 * Confirmed on-site amounts stay put.
 */
export function applyAutoBalance(
  obj: MissionObjective,
  side: 'pickup' | 'dropoff',
): MissionObjective {
  const total = Math.max(0, Math.round(obj.total))
  const stops = (side === 'pickup' ? obj.pickups : obj.dropoffs).map((s) => ({ ...s }))
  const open = stops.filter((s) => !s.confirmed)
  const fixedSum = stops.filter((s) => s.confirmed).reduce((sum, s) => sum + s.count, 0)
  const spread = open.length
    ? buildStops(open.map((s) => s.locationId), Math.max(0, total - fixedSum))
    : []
  const byId = new Map(spread.map((s) => [s.locationId, s.count]))
  const nextStops = stops.map((s) =>
    s.confirmed ? s : { ...s, count: byId.get(s.locationId) ?? 0, confirmed: false },
  )
  return {
    ...obj,
    ...(side === 'pickup'
      ? { pickups: nextStops, pickupAuto: true }
      : { dropoffs: nextStops, dropoffAuto: true }),
  }
}

/** User changed Total — singleton stops follow Total; unset sides rebalance. */
export function setObjectiveTotal(obj: MissionObjective, total: number): MissionObjective {
  let next = syncSingletonStops(obj, total)
  if (sideAutoBalance(next, 'pickup')) next = applyAutoBalance(next, 'pickup')
  if (sideAutoBalance(next, 'dropoff')) next = applyAutoBalance(next, 'dropoff')
  return next
}

export type ObjectiveLoadBalance = {
  pickSum: number
  dropSum: number
  total: number
  /** Delta to set total = pickup sum (null if no pickups or already matches) */
  pickDelta: number | null
  /** Delta to set total = dropoff sum */
  dropDelta: number | null
  /** This side’s counts don’t match Total (false when 1 location already equals Total) */
  pickMismatch: boolean
  dropMismatch: boolean
  /** Any side/total inconsistency worth flagging */
  mismatch: boolean
  message: string | null
}

export function objectiveLoadBalance(obj: MissionObjective): ObjectiveLoadBalance {
  const pickSum = obj.pickups.reduce((s, p) => s + p.count, 0)
  const dropSum = obj.dropoffs.reduce((s, d) => s + d.count, 0)
  const total = Math.max(0, Math.round(obj.total) || 0)

  const pickDelta =
    obj.pickups.length > 0 && pickSum !== total ? pickSum - total : null
  const dropDelta =
    obj.dropoffs.length > 0 && dropSum !== total ? dropSum - total : null

  const pickMismatch = obj.pickups.length > 0 && pickSum !== total
  const dropMismatch = obj.dropoffs.length > 0 && dropSum !== total
  const pickDropMismatch =
    obj.pickups.length > 0 &&
    obj.dropoffs.length > 0 &&
    pickSum !== dropSum

  const mismatch = pickMismatch || dropMismatch || pickDropMismatch
  let message: string | null = null
  if (pickMismatch && dropMismatch) {
    message = `Total ${total} ≠ pick ${pickSum} / drop ${dropSum}`
  } else if (pickMismatch) {
    message = `Pickups (${pickSum}) don't match total (${total})`
  } else if (dropMismatch) {
    message = `Dropoffs (${dropSum}) don't match total (${total})`
  } else if (pickDropMismatch) {
    message = `Pickups (${pickSum}) and dropoffs (${dropSum}) don't match`
  }

  return {
    pickSum,
    dropSum,
    total,
    pickDelta,
    dropDelta,
    pickMismatch,
    dropMismatch,
    mismatch,
    message,
  }
}

/** True when any objective is incomplete or has count mismatch (block Add/Save). */
export function objectivesHaveErrors(objectives: MissionObjective[]): boolean {
  if (!objectives.length) return true
  for (const o of objectives) {
    if (!o.item.trim()) return true
    if (!o.pickups.length || !o.dropoffs.length) return true
    if (o.total <= 0) return true
    if (objectiveLoadBalance(o).mismatch) return true
  }
  return false
}

/** Edit one location's count — does not change Total or the other side. */
export function setObjectiveStopCount(
  obj: MissionObjective,
  side: 'pickup' | 'dropoff',
  locationId: string,
  count: number,
): MissionObjective {
  const amount = Math.max(0, Math.round(count) || 0)
  const stops = (side === 'pickup' ? obj.pickups : obj.dropoffs).map((s) =>
    s.locationId === locationId ? { ...s, count: amount, confirmed: false } : s,
  )
  return {
    ...obj,
    ...(side === 'pickup'
      ? { pickups: stops, pickupAuto: false }
      : { dropoffs: stops, dropoffAuto: false }),
  }
}

/**
 * Change pickup/dropoff location ids.
 * Keeps existing counts; new locations start at 0.
 * If a side ends up with exactly one location and Total is set, that stop follows Total.
 */
export function changeObjectiveLocationIds(
  obj: MissionObjective,
  side: 'pickup' | 'dropoff',
  nextIds: string[],
): MissionObjective {
  const unique = [...new Set(nextIds.filter(Boolean))]
  const prev = side === 'pickup' ? obj.pickups : obj.dropoffs
  const prevById = new Map(prev.map((s) => [s.locationId, s]))

  const stops: MissionStop[] = unique.map((id) => {
    const old = prevById.get(id)
    if (old) return { ...old }
    return { locationId: id, count: 0, confirmed: false }
  })

  const next: MissionObjective = {
    ...obj,
    ...(side === 'pickup' ? { pickups: stops } : { dropoffs: stops }),
  }
  if (obj.total > 0 && stops.length === 1) {
    return syncSingletonStops(next, obj.total)
  }
  const flag = side === 'pickup' ? obj.pickupAuto : obj.dropoffAuto
  if (flag !== false && stops.length > 1 && stops.some((s) => !s.confirmed)) {
    return applyAutoBalance(next, side)
  }
  return next
}

/** Apply +/- chip: adjusts Total; singleton locations follow. */
export function applyObjectiveTotalDelta(obj: MissionObjective, delta: number): MissionObjective {
  return syncSingletonStops(obj, obj.total + delta)
}

export function moveObjective(
  list: MissionObjective[],
  index: number,
  dir: -1 | 1,
): MissionObjective[] {
  const j = index + dir
  if (j < 0 || j >= list.length) return list
  const next = [...list]
  const tmp = next[index]
  next[index] = next[j]
  next[j] = tmp
  return next
}

/** Draft-friendly objective without confirmed flags required. */
export type DraftObjective = {
  id: string
  item: string
  total: number
  pickups: MissionStop[]
  dropoffs: MissionStop[]
  pickupAuto?: boolean
  dropoffAuto?: boolean
  loadNote?: string
}

export function draftObjectiveToMission(o: DraftObjective): MissionObjective {
  return createEmptyObjective(o)
}

export function objectivesFromFlat(input: {
  item?: string
  total: number
  pickupIds: string[]
  dropoffIds: string[]
  pickups?: MissionStop[]
  dropoffs?: MissionStop[]
}): MissionObjective[] {
  const total = Math.max(0, Math.round(input.total) || 0)
  if (input.pickups?.length || input.dropoffs?.length) {
    return [
      createEmptyObjective({
        item: input.item ?? '',
        total,
        pickups: input.pickups ?? [],
        dropoffs: input.dropoffs ?? [],
      }),
    ]
  }
  const pickupIds = input.pickupIds.filter(Boolean)
  const dropoffIds = input.dropoffIds.filter(Boolean)
  return [
    createEmptyObjective({
      item: input.item ?? '',
      total,
      pickups: pickupIds.length ? buildStops(pickupIds, total) : [],
      dropoffs: dropoffIds.length ? buildDropoffs(dropoffIds, total) : [],
    }),
  ]
}
