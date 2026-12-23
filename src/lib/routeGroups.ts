import { formatPackages, stopIsAutoBalance } from './objectives'
import { getLocation, isCustomLocationId, parseCustomLocationId } from '../store/catalog'
import type { Mission, MissionObjective, OptimizedRoute, RouteLocationGroup, RouteStop, StopKind } from '../types'

const isUnplaced = (id: string) => getLocation(id)?.unplaced === true

/** Collapse consecutive actions at the same location into one visit card. */
export function groupRouteByLocation(stops: RouteStop[]): RouteLocationGroup[] {
  const groups: RouteLocationGroup[] = []

  for (const stop of stops) {
    const last = groups[groups.length - 1]
    if (last && last.locationId === stop.locationId && last.trip === stop.trip) {
      last.actions.push(stop)
      if (stop.kind === 'pickup') last.totalLoad += Math.abs(stop.cargoDelta)
      else last.totalDrop += Math.abs(stop.cargoDelta)
    } else {
      const approx = isUnplaced(stop.locationId) || (last ? isUnplaced(last.locationId) : false)
      groups.push({
        locationId: stop.locationId,
        locationName: stop.locationName,
        trip: stop.trip,
        legDistance: stop.legDistance,
        ...(approx ? { approx } : {}),
        actions: [stop],
        totalLoad: stop.kind === 'pickup' ? Math.abs(stop.cargoDelta) : 0,
        totalDrop: stop.kind === 'dropoff' ? Math.abs(stop.cargoDelta) : 0,
      })
    }
  }

  return groups
}

/** Campsites and other unlisted stops share a name, so show which contract owns each one. */
export function customStopLabel(
  locationId: string,
  name: string,
  missionCode?: string,
  ordinal?: number,
): string {
  if (!isCustomLocationId(locationId)) return name
  const numbered =
    ordinal && ordinal > 0 && !/\s\d+$/.test(name.trim()) ? `${name} ${ordinal}` : name
  if (!missionCode) return numbered
  const suffix = ` · ${missionCode}`
  return numbered.endsWith(suffix) ? numbered : `${numbered}${suffix}`
}

function missionCustomIds(mission: {
  pickups?: readonly { locationId: string }[]
  dropoffs?: readonly { locationId: string }[]
  objectives?: readonly {
    pickups: readonly { locationId: string }[]
    dropoffs: readonly { locationId: string }[]
  }[]
}): string[] {
  const ids = [
    ...(mission.pickups ?? []),
    ...(mission.dropoffs ?? []),
    ...(mission.objectives ?? []).flatMap((o) => [...o.pickups, ...o.dropoffs]),
  ]
    .map((s) => s.locationId)
    .filter(isCustomLocationId)
  return [...new Set(ids)]
}

/** 1-based index when this contract has more than one unlisted stop with the same name. */
export function customStopOrdinal(
  mission: Parameters<typeof missionCustomIds>[0],
  locationId: string,
): number | undefined {
  if (!isCustomLocationId(locationId)) return undefined
  const name = getLocation(locationId)?.name
  if (!name) return undefined
  const same = missionCustomIds(mission).filter((id) => getLocation(id)?.name === name)
  if (same.length < 2) return undefined
  const instances = same.map((id) => parseCustomLocationId(id).instance)
  if (new Set(instances).size === instances.length) {
    return parseCustomLocationId(locationId).instance
  }
  const index = same.indexOf(locationId)
  return index >= 0 ? index + 1 : undefined
}

export function missionCustomStopLabel(
  mission: Parameters<typeof missionCustomIds>[0] & { code: string },
  locationId: string,
): string {
  const loc = getLocation(locationId)
  const name = loc?.name ?? locationId
  if (!isCustomLocationId(locationId)) return loc?.shortName ?? name
  return customStopLabel(locationId, name, mission.code, customStopOrdinal(mission, locationId))
}

export function labelCustomGroupNames(
  groups: RouteLocationGroup[],
  missions: readonly ({ id: string; code: string } & Parameters<typeof missionCustomIds>[0])[],
): RouteLocationGroup[] {
  const byId = new Map(missions.map((m) => [m.id, m]))
  return groups.map((group) => {
    if (!isCustomLocationId(group.locationId)) return group
    const mission = byId.get(group.actions[0]?.missionId ?? '')
    const base = getLocation(group.locationId)?.name ?? group.locationName
    const locationName = customStopLabel(
      group.locationId,
      base,
      mission?.code,
      mission ? customStopOrdinal(mission, group.locationId) : undefined,
    )
    return locationName === group.locationName ? group : { ...group, locationName }
  })
}

export function leadingDoneCount(done: ReadonlySet<number>): number {
  let n = 0
  while (done.has(n)) n++
  return n
}

const MARK_SEP = '\u001f'

/** One load or unload inside a location visit. Index-based so labels can change. */
export function actionMarkKey(groupIndex: number, actionIndex: number): string {
  return `${groupIndex}${MARK_SEP}${actionIndex}`
}

export function actionKeysForGroups(
  groups: readonly { actions: readonly unknown[] }[],
  indexes: Iterable<number>,
): Set<string> {
  const keys = new Set<string>()
  for (const index of indexes) {
    const group = groups[index]
    if (!group) continue
    group.actions.forEach((_, actionIndex) => keys.add(actionMarkKey(index, actionIndex)))
  }
  return keys
}

/** Visits where every load and unload has been marked. */
export function fullyDoneGroupIndexes(
  groups: readonly { actions: readonly unknown[] }[],
  marks: ReadonlySet<string>,
): Set<number> {
  const done = new Set<number>()
  groups.forEach((group, index) => {
    if (
      group.actions.length > 0 &&
      group.actions.every((_, actionIndex) => marks.has(actionMarkKey(index, actionIndex)))
    ) {
      done.add(index)
    }
  })
  return done
}

export function remapActionMarks(
  marks: ReadonlySet<string>,
  mapIndex: (index: number) => number | null,
): Set<string> {
  const next = new Set<string>()
  for (const key of marks) {
    const sep = key.indexOf(MARK_SEP)
    const index = Number(key.slice(0, sep))
    if (!Number.isInteger(index)) continue
    const mapped = mapIndex(index)
    if (mapped == null) continue
    next.add(`${mapped}${key.slice(sep)}`)
  }
  return next
}

/** Missions whose every load and unload on this route is marked. */
export function completedMissionIds(
  groups: readonly { actions: readonly { missionId: string }[] }[],
  marks: ReadonlySet<string>,
): Set<string> {
  const seen = new Set<string>()
  const open = new Set<string>()
  groups.forEach((group, index) => {
    group.actions.forEach((action, actionIndex) => {
      if (!action.missionId) return
      seen.add(action.missionId)
      if (!marks.has(actionMarkKey(index, actionIndex))) open.add(action.missionId)
    })
  })
  const completed = new Set<string>()
  for (const id of seen) {
    if (!open.has(id)) completed.add(id)
  }
  return completed
}

export interface MissionTagState {
  id: string
  done: boolean
  /** Mission has a load or unload at the stop the route is on. */
  here: boolean
  /** Mission to track at the stop the route is on. */
  current: boolean
  /** Mission to track at the following stop. */
  next: boolean
}

/**
 * Mission tags in code order. Current and next stops stay highlighted in place.
 */
export function missionTagStates(
  groups: readonly { actions: readonly { missionId: string; kind: StopKind }[] }[],
  marks: ReadonlySet<string>,
  missions: readonly { id: string; code: string }[],
  step: number,
): MissionTagState[] {
  const done = completedMissionIds(groups, marks)
  const safeStep = Math.min(Math.max(0, step), Math.max(0, groups.length - 1))
  const hereIds = new Set(
    (groups[safeStep]?.actions ?? []).map((action) => action.missionId).filter(Boolean),
  )
  const currentId = trackMissionId(groups, marks, safeStep)
  const nextId = trackMissionId(groups, marks, safeStep + 1)

  return [...missions]
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' }))
    .map(({ id }) => {
      const finished = done.has(id)
      const current = !finished && id === currentId
      return {
        id,
        done: finished,
        here: hereIds.has(id),
        current,
        next: !finished && !current && id === nextId,
      }
    })
}

function trackMissionId(
  groups: readonly { actions: readonly { missionId: string; kind: StopKind }[] }[],
  marks: ReadonlySet<string>,
  step: number,
): string | null {
  if (step < 0 || step >= groups.length) return null
  const suggestion = suggestTrackForStop(groups, marks, step)
  return suggestion.primary?.missionId ?? suggestion.waiting[0]?.missionId ?? null
}

/** A contract whose marker can point at a stop right now. */
export interface TrackChoice {
  missionId: string
  kind: 'pickup' | 'dropoff' | 'both'
  /** This stop is the mission's next open action on the route. */
  nextForMission: boolean
}

export interface TrackSuggestion {
  /** Best contract to track, or null when nothing here can be tracked yet. */
  primary: TrackChoice | null
  /** Other contracts that also have an active marker at this stop. */
  also: TrackChoice[]
  /** Contracts with work here whose marker still points at an earlier pickup. */
  waiting: TrackChoice[]
}

/**
 * Which contract to track so the HUD shows this stop.
 * A delivery marker only appears after that contract's pickups are marked done.
 * Pickups are treated as available from the start, which matches courier contracts.
 */
export function suggestTrackForStop(
  groups: readonly { actions: readonly { missionId: string; kind: StopKind }[] }[],
  marks: ReadonlySet<string>,
  groupIndex: number,
): TrackSuggestion {
  const group = groups[groupIndex]
  if (!group) return { primary: null, also: [], waiting: [] }

  const pickupOpen = new Set<string>()
  const nextOpenGroup = new Map<string, number>()
  groups.forEach((visit, index) => {
    visit.actions.forEach((action, actionIndex) => {
      if (!action.missionId || marks.has(actionMarkKey(index, actionIndex))) return
      if (action.kind === 'pickup') pickupOpen.add(action.missionId)
      if (!nextOpenGroup.has(action.missionId)) nextOpenGroup.set(action.missionId, index)
    })
  })

  const openKinds = new Map<string, Set<StopKind>>()
  const order: string[] = []
  group.actions.forEach((action, actionIndex) => {
    if (!action.missionId || marks.has(actionMarkKey(groupIndex, actionIndex))) return
    let kinds = openKinds.get(action.missionId)
    if (!kinds) {
      kinds = new Set()
      openKinds.set(action.missionId, kinds)
      order.push(action.missionId)
    }
    kinds.add(action.kind)
  })

  const ready: TrackChoice[] = []
  const waiting: TrackChoice[] = []
  for (const missionId of order) {
    const kinds = openKinds.get(missionId)!
    const pickupHere = kinds.has('pickup')
    const dropoffReady = kinds.has('dropoff') && !pickupOpen.has(missionId)
    const choice: TrackChoice = {
      missionId,
      kind: pickupHere && dropoffReady ? 'both' : pickupHere ? 'pickup' : 'dropoff',
      nextForMission: nextOpenGroup.get(missionId) === groupIndex,
    }
    if (pickupHere || dropoffReady) ready.push(choice)
    else waiting.push(choice)
  }

  ready.sort((a, b) => Number(b.nextForMission) - Number(a.nextForMission))

  return {
    primary: ready[0] ?? null,
    also: ready.slice(1),
    waiting,
  }
}

/**
 * Stops that Calculate rest keeps: the leading done run, plus any done stop
 * after the current step.
 */
export function followingDoneIndices(
  done: ReadonlySet<number>,
  groupCount: number,
  currentStep: number,
): number[] {
  const chosen = new Set<number>()
  const lead = leadingDoneCount(done)
  for (let i = 0; i < lead && i < groupCount; i++) chosen.add(i)
  for (const i of done) {
    if (i > currentStep && i >= 0 && i < groupCount) chosen.add(i)
  }
  return [...chosen].sort((a, b) => a - b)
}

function loadNoteFor(mission: Mission | undefined, item?: string): string {
  if (!mission?.objectives?.length) return ''
  const wanted = item?.trim()
  const match = wanted
    ? mission.objectives.find((o) => o.item.trim() === wanted)
    : mission.objectives[0]
  return match?.loadNote?.trim() ?? ''
}

function objectivesForStop(mission: Mission | undefined, item?: string): MissionObjective[] {
  const objectives = mission?.objectives ?? []
  const wanted = item?.trim()
  if (!wanted) return objectives
  const matched = objectives.filter((o) => o.item.trim() === wanted)
  return matched.length ? matched : objectives
}

/** True when this action's count is an unconfirmed split across more than one stop. */
function balancedAmount(mission: Mission | undefined, stop: RouteStop): boolean {
  const objectives = objectivesForStop(mission, stop.item)
  const side = stop.kind === 'pickup' ? 'pickup' : 'dropoff'
  for (const objective of objectives) {
    const stops = side === 'pickup' ? objective.pickups : objective.dropoffs
    if (!stops.some((s) => s.locationId === stop.locationId)) continue
    return stopIsAutoBalance(objective, side, stop.locationId)
  }
  return false
}

/** Attach confirmed/balanced flags, load notes and clearer mission labels. */
export function enrichRouteStops(
  route: OptimizedRoute,
  missions: Mission[],
): OptimizedRoute {
  const byId = new Map(missions.map((m) => [m.id, m]))
  const stops = route.stops.map((s) => {
    const m = byId.get(s.missionId)
    const objectives = objectivesForStop(m, s.item)
    const pickup = objectives
      .flatMap((o) => o.pickups)
      .find((p) => p.locationId === s.locationId)
    const labelParts = [
      m?.code,
      m?.item,
      m ? formatPackages(m.total) : null,
      s.missionName,
    ].filter(Boolean)
    const loadNote = loadNoteFor(m, s.item)
    return {
      ...s,
      missionName: labelParts.join(' · ') || s.missionName,
      item: s.item || m?.item,
      confirmed: s.kind === 'pickup' ? Boolean(pickup?.confirmed) : undefined,
      balanced: balancedAmount(m, s),
      ...(loadNote ? { loadNote } : {}),
    }
  })
  return { ...route, stops }
}

