import { DEFAULT_DELIVERY_TYPE, inferDeliveryType } from './haulTypes'
import {
  createEmptyObjective,
  legacyMissionToObjectives,
  withObjectiveAggregates,
} from './objectives'
import type { DeliveryType, Mission, MissionObjective, MissionStop } from '../types'

/**
 * Split a package total across locations when the contract only shows a total.
 * Deals one package at a time, round-robin, so earlier stops get any remainder.
 */
export function spreadPackages(total: number, locationCount: number): number[] {
  const n = Math.max(0, Math.floor(locationCount))
  if (n === 0) return []
  const packages = Math.max(0, Math.round(total) || 0)
  const base = Math.floor(packages / n)
  const extra = packages % n
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0))
}

/**
 * Confirm the actual package count at a pickup; re-spread the remainder
 * across following unconfirmed pickups on the same line.
 */
function amendObjectivePickup(
  objective: MissionObjective,
  locationId: string,
  actual: number,
  missionTotalFallback: number,
  lockedLocationIds?: ReadonlySet<string>,
): MissionObjective | null {
  const idx = objective.pickups.findIndex((p) => p.locationId === locationId)
  if (idx < 0) return null

  const pickups = objective.pickups.map((p) => ({ ...p }))
  pickups[idx] = { ...pickups[idx], count: Math.max(0, Math.round(actual)), confirmed: true }

  const objTotal = objective.total > 0 ? objective.total : missionTotalFallback
  const usedThrough = pickups.slice(0, idx + 1).reduce((s, p) => s + p.count, 0)
  const laterFixedSum = pickups
    .filter(
      (p, i) =>
        i > idx && (p.confirmed || Boolean(lockedLocationIds?.has(p.locationId))),
    )
    .reduce((s, p) => s + p.count, 0)
  const toSpread = Math.max(0, objTotal - usedThrough - laterFixedSum)

  const followingIdx = pickups
    .map((_, i) => i)
    .filter(
      (i) =>
        i > idx &&
        !pickups[i].confirmed &&
        !lockedLocationIds?.has(pickups[i].locationId),
    )

  if (followingIdx.length) {
    const amounts = spreadPackages(toSpread, followingIdx.length)
    followingIdx.forEach((fi, j) => {
      pickups[fi] = { ...pickups[fi], count: amounts[j] ?? 0, confirmed: false }
    })
  }

  const pickupSum = pickups.reduce((s, p) => s + p.count, 0)
  const dropoffs =
    objective.dropoffs.length === 1
      ? [{ ...objective.dropoffs[0], count: pickupSum }]
      : objective.dropoffs

  return {
    ...objective,
    pickups,
    dropoffs,
    total: Math.max(objective.total, pickupSum),
  }
}

export function amendPickupActual(
  mission: Mission,
  locationId: string,
  actual: number,
  item?: string,
  lockedLocationIds?: ReadonlySet<string>,
): Mission {
  const objectives = legacyMissionToObjectives(mission)
  const wanted = item?.trim()
  let found = false
  const apply = (o: MissionObjective, requireItem: boolean) => {
    if (found) return o
    if (requireItem && wanted && o.item.trim() !== wanted) return o
    const amended = amendObjectivePickup(o, locationId, actual, mission.total, lockedLocationIds)
    if (!amended) return o
    found = true
    return amended
  }
  let nextObjectives = objectives.map((o) => apply(o, true))
  if (!found && wanted) nextObjectives = objectives.map((o) => apply(o, false))
  if (!found) return mission
  return withObjectiveAggregates({ ...mission, objectives: nextObjectives })
}

/** Re-spread only unconfirmed pickups (keeps confirmed actuals). */
export function respreadUnconfirmed(mission: Mission): Mission {
  const objectives = legacyMissionToObjectives(mission).map((objective) => {
    const pickups = objective.pickups.map((p) => ({ ...p }))
    const confirmedSum = pickups
      .filter((p) => p.confirmed)
      .reduce((s, p) => s + p.count, 0)
    const openIdx = pickups.map((_, i) => i).filter((i) => !pickups[i].confirmed)
    const objTotal = objective.total > 0 ? objective.total : mission.total
    const toSpread = Math.max(0, objTotal - confirmedSum)

    if (openIdx.length) {
      const amounts = spreadPackages(toSpread, openIdx.length)
      openIdx.forEach((i, j) => {
        pickups[i] = { ...pickups[i], count: amounts[j] ?? 0 }
      })
    }

    const pickupSum = pickups.reduce((s, p) => s + p.count, 0)
    const dropoffs =
      objective.dropoffs.length === 1
        ? [{ ...objective.dropoffs[0], count: pickupSum }]
        : objective.dropoffs

    return { ...objective, pickups, dropoffs, total: Math.max(objective.total, pickupSum) }
  })
  return withObjectiveAggregates({ ...mission, objectives })
}

export function buildStops(locationIds: string[], total: number): MissionStop[] {
  const unique = [...new Set(locationIds.filter(Boolean))]
  const amounts = spreadPackages(total, unique.length)
  return unique.map((locationId, i) => ({
    locationId,
    count: amounts[i] ?? 0,
    confirmed: false,
  }))
}

export function buildDropoffs(locationIds: string[], total: number): MissionStop[] {
  const unique = [...new Set(locationIds.filter(Boolean))]
  if (unique.length === 0) return []
  if (unique.length === 1) return [{ locationId: unique[0], count: total }]
  return buildStops(unique, total)
}

/** How packages are spread across stops — derived from stop counts, not the contract label. */
export type RouteShape =
  | 'direct'
  | 'multiplePickUp'
  | 'multipleDropOff'
  | 'multipleBoth'

export function inferRouteShape(pickupCount: number, dropoffCount: number): RouteShape {
  if (pickupCount > 1 && dropoffCount > 1) return 'multipleBoth'
  if (pickupCount > 1) return 'multiplePickUp'
  if (dropoffCount > 1) return 'multipleDropOff'
  return 'direct'
}

/** Max length for mission codes (title bar + persistence). */
export const MISSION_CODE_MAX_LEN = 5

/** Clamp / normalize a mission code to at most 5 characters. */
export function clampMissionCode(code: string): string {
  return code.trim().slice(0, MISSION_CODE_MAX_LEN)
}

/** Format sequential mission codes: C01, C02, … */
export function formatMissionCode(n: number): string {
  return clampMissionCode(`C${String(Math.max(1, Math.round(n))).padStart(2, '0')}`)
}

/** Format demo mission codes: D01, D02, … */
export function formatDemoMissionCode(n: number): string {
  return clampMissionCode(`D${String(Math.max(1, Math.round(n))).padStart(2, '0')}`)
}

export function missionCodeNumber(code: string): number {
  const m = /^c(\d+)$/i.exec(code.trim())
  return m ? Number(m[1]) : 0
}

export function demoMissionCodeNumber(code: string): number {
  const m = /^d(\d+)$/i.exec(code.trim())
  return m ? Number(m[1]) : 0
}

/** True unless explicitly disabled. */
export function isMissionEnabled(m: Pick<Mission, 'enabled'>): boolean {
  return m.enabled !== false
}

/** Case-insensitive natural/alphanumeric compare on mission codes. */
export function compareMissionCode(a: string, b: string): number {
  return a.trim().localeCompare(b.trim(), undefined, {
    numeric: true,
    sensitivity: 'base',
  })
}

/** Stable sort copy by mission code. */
export function sortMissionsByCode(list: Mission[]): Mission[] {
  return [...list].sort((x, y) => {
    const c = compareMissionCode(x.code, y.code)
    if (c !== 0) return c
    return x.id.localeCompare(y.id)
  })
}

/** Next unused C-series code given missions already in the list. */
export function nextMissionCode(existing: Mission[]): string {
  let max = 0
  for (const m of existing) {
    max = Math.max(max, missionCodeNumber(m.code))
  }
  return formatMissionCode(max + 1)
}

/** Next unused D-series code for demo missions. */
export function nextDemoMissionCode(existing: Mission[]): string {
  let max = 0
  for (const m of existing) {
    max = Math.max(max, demoMissionCodeNumber(m.code))
  }
  return formatDemoMissionCode(max + 1)
}

/** Assign C01…Cn to missions missing a code (keeps existing codes). */
export function ensureMissionCodes(missions: Mission[]): Mission[] {
  let max = 0
  for (const m of missions) {
    max = Math.max(max, missionCodeNumber(m.code))
  }
  return missions.map((m) => {
    if (m.code && missionCodeNumber(m.code) > 0) return m
    max += 1
    return { ...m, code: formatMissionCode(max) }
  })
}

export function createMission(input: {
  name: string
  pickupIds: string[]
  dropoffIds: string[]
  total: number
  item?: string
  giver?: string
  rank?: string
  rewardAuec?: number
  source: Mission['source']
  deliveryType?: DeliveryType
  id?: string
  code?: string
  /** Preserve confirmed pickups when rebuilding */
  priorPickups?: MissionStop[]
  /** When set, used as the package source of truth (flat fields ignored for stops) */
  objectives?: MissionObjective[]
}): Mission {
  const deliveryType =
    input.deliveryType ??
    inferDeliveryType(input.pickupIds.length, input.dropoffIds.length, input.name) ??
    DEFAULT_DELIVERY_TYPE

  let objectives: MissionObjective[]

  if (input.objectives?.length) {
    objectives = input.objectives.map((o) =>
      createEmptyObjective({
        ...o,
        pickups: o.pickups.map((p) => ({ ...p })),
        dropoffs: o.dropoffs.map((d) => ({ ...d })),
      }),
    )
  } else {
    const total = Math.max(1, Math.round(input.total))
    const shape = inferRouteShape(input.pickupIds.length, input.dropoffIds.length)

    let pickups: MissionStop[]
    let dropoffs: MissionStop[]

    if (shape === 'multipleBoth') {
      pickups = buildStops(input.pickupIds, total)
      dropoffs = buildDropoffs(input.dropoffIds, total)
    } else if (shape === 'multipleDropOff') {
      pickups = [{ locationId: input.pickupIds[0], count: total, confirmed: false }]
      dropoffs = buildDropoffs(input.dropoffIds, total)
    } else if (shape === 'multiplePickUp') {
      pickups = buildStops(input.pickupIds, total)
      dropoffs = [{ locationId: input.dropoffIds[0], count: total }]
    } else {
      pickups = [{ locationId: input.pickupIds[0], count: total, confirmed: false }]
      dropoffs = [{ locationId: input.dropoffIds[0], count: total }]
    }

    objectives = [
      createEmptyObjective({
        item: input.item ?? '',
        total,
        pickups,
        dropoffs,
      }),
    ]
  }

  const base: Mission = {
    id: input.id ?? crypto.randomUUID(),
    code: clampMissionCode(input.code ?? '') || formatMissionCode(1),
    name: input.name,
    deliveryType,
    rank: input.rank?.trim() || undefined,
    giver: input.giver?.trim() || undefined,
    item: input.item,
    rewardAuec: input.rewardAuec,
    total: Math.max(1, Math.round(input.total) || 1),
    pickups: [],
    dropoffs: [],
    objectives,
    source: input.source,
  }

  let mission = withObjectiveAggregates(base)

  // Restore confirmed actuals from a prior version of the same stops
  if (input.priorPickups?.length) {
    const priorByLoc = new Map(
      input.priorPickups.filter((p) => p.confirmed).map((p) => [p.locationId, p]),
    )
    const nextObjectives = mission.objectives.map((o) => ({
      ...o,
      pickups: o.pickups.map((p) => {
        const prior = priorByLoc.get(p.locationId)
        return prior ? { ...p, count: prior.count, confirmed: true } : p
      }),
    }))
    mission = withObjectiveAggregates({ ...mission, objectives: nextObjectives })
    return respreadUnconfirmed(mission)
  }

  return mission
}

export function formatStopSummary(
  stops: MissionStop[],
  getName: (id: string) => string,
  opts?: { includeCount?: boolean },
): string {
  const includeCount = opts?.includeCount !== false
  return stops
    .map((s) => {
      const mark = s.confirmed ? '✓' : ''
      if (!includeCount) return `${getName(s.locationId)}${mark}`
      return `${getName(s.locationId)} (${s.count})${mark}`
    })
    .join(' · ')
}
