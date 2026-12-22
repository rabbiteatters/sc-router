import { formatPackages, stopIsAutoBalance } from './objectives'
import { getLocation } from '../store/catalog'
import type { Mission, MissionObjective, OptimizedRoute, RouteLocationGroup, RouteStop } from '../types'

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

