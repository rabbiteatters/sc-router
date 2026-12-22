import {
  getLocation,
  isCustomLocationId,
  placeCustomLocation,
  scopedCustomId,
} from '../store/catalog'
import {
  bodySphere,
  nearestOnRing,
  nudgeOnSurface,
  onSurface,
  readingRing,
  solvePlace,
  type BodySphere,
  type GmPoint,
  type PlaceFix,
} from './placeSolver'
import type { Location, Mission, MissionStop, PlaceReading } from '../types'

export type MissionPlaceFix = PlaceFix & { system?: string; body?: string }

function allStops(m: Mission): MissionStop[] {
  return [
    ...(m.pickups ?? []),
    ...(m.dropoffs ?? []),
    ...(m.objectives ?? []).flatMap((o) => [...o.pickups, ...o.dropoffs]),
  ]
}

/** Custom stops on this mission, in first-seen order. */
export function missionCustomStopIds(m: Mission): string[] {
  return [...new Set(allStops(m).map((s) => s.locationId).filter(isCustomLocationId))]
}

/** Give each mission its own copy of its custom stops. */
export function scopeMissionCustomStops(m: Mission): Mission {
  let changed = false
  const rename = (s: MissionStop): MissionStop => {
    const id = scopedCustomId(s.locationId, m.id)
    if (id === s.locationId) return s
    changed = true
    return { ...s, locationId: id }
  }
  const next: Mission = {
    ...m,
    pickups: (m.pickups ?? []).map(rename),
    dropoffs: (m.dropoffs ?? []).map(rename),
    objectives: m.objectives?.map((o) => ({
      ...o,
      pickups: o.pickups.map(rename),
      dropoffs: o.dropoffs.map(rename),
    })),
  }
  return changed ? next : m
}

/** Stops of this mission with a catalog position. */
function knownStops(m: Mission): Location[] {
  const out = new Map<string, Location>()
  for (const s of allStops(m)) {
    if (isCustomLocationId(s.locationId)) continue
    const loc = getLocation(s.locationId)
    if (loc) out.set(loc.id, loc)
  }
  return [...out.values()]
}

function commonBody(locs: Location[]): { system?: string; body: string } | null {
  const counts = new Map<string, { system?: string; body: string; n: number }>()
  for (const l of locs) {
    const key = `${l.system ?? ''}|${l.body}`
    const entry = counts.get(key) ?? { system: l.system, body: l.body, n: 0 }
    entry.n += 1
    counts.set(key, entry)
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0]
  return best ? { system: best.system, body: best.body } : null
}

function centroid(locs: GmPoint[]): GmPoint | null {
  if (!locs.length) return null
  const n = locs.length
  return locs.reduce(
    (a, l) => ({ x: a.x + l.x / n, y: a.y + l.y / n, z: a.z + l.z / n }),
    { x: 0, y: 0, z: 0 },
  )
}

/** How far an unread guess sits from its mission's other stops. */
const GUESS_OFFSET_KM = 2

/**
 * Guess on the surface a little way off the known stops, in a direction fixed
 * per stop so two contracts' campsites never share a spot or sit on an outpost.
 */
function guessNear(near: GmPoint, sphere: BodySphere, id: string): GmPoint {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return nudgeOnSurface(onSurface(near, sphere), sphere, GUESS_OFFSET_KM, (h >>> 0) / 2 ** 32)
}

export function missionPlaceReadings(m: Mission, stopId: string): PlaceReading[] {
  return m.places?.[stopId]?.readings ?? []
}

/** Fix for one custom stop: on the body its readings were taken on, else the mission's body. */
export function missionPlaceFix(m: Mission, stopId: string): MissionPlaceFix {
  const readings = missionPlaceReadings(m, stopId)
  const readingLocs = readings
    .map((r) => getLocation(r.fromId))
    .filter((l): l is Location => Boolean(l && !l.unplaced))
  const where = commonBody(readingLocs) ?? commonBody(knownStops(m))
  return { ...solvePlace(readings, where?.system, where?.body), ...where }
}

/**
 * Position every mission's custom stops: at the fix when the readings settle
 * it, otherwise a marked guess near the mission's other stops. Returns a key
 * that changes whenever a stop moves.
 */
export function placeMissionStops(missions: Mission[]): string {
  const key: string[] = []
  for (const m of missions) {
    const ids = missionCustomStopIds(m)
    if (!ids.length) continue
    const anchors = knownStops(m)
    const home = commonBody(anchors)
    const near = centroid(anchors)
    for (const id of ids) {
      const fix = missionPlaceFix(m, id)
      const system = fix.system ?? home?.system
      const body = fix.body ?? home?.body ?? 'Unknown'
      let at: GmPoint | null = fix.at
      if (!at && fix.sphere && near) {
        const first = missionPlaceReadings(m, id)
          .map((r) => readingRing(r, fix.sphere!))
          .find(Boolean)
        at = first ? nearestOnRing(first, near) : guessNear(near, fix.sphere, id)
      }
      if (!at && near) {
        const sphere = home ? bodySphere(home.system, home.body) : null
        at = sphere ? guessNear(near, sphere, id) : near
      }
      if (!at) continue
      const unplaced = fix.status !== 'located'
      placeCustomLocation(id, { ...at, system, body }, unplaced)
      key.push(`${id}@${[at.x, at.y, at.z].map((v) => v.toFixed(9)).join(',')}${unplaced ? '?' : ''}`)
    }
  }
  return key.join('|')
}
