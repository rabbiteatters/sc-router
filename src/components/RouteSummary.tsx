import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { formatApproxDistance, formatAuec, formatHoldCapacity } from '../lib/optimizer'

const APPROX_TITLE = 'Includes a stop that has not been located yet. Add distance readings under Map below.'
import {
  actionMarkKey,
  completedMissionIds,
  enrichRouteStops,
  followingDoneIndices,
  groupRouteByLocation,
  labelCustomGroupNames,
  leadingDoneCount,
  suggestTrackForStop,
  type TrackSuggestion,
} from '../lib/routeGroups'
import { formatPackages, packageContractName, packageMarkerName } from '../lib/objectives'
import { getLocation, isCustomLocationId } from '../store/catalog'
import type { Mission, OptimizedRoute, RouteLocationGroup, RouteStop } from '../types'

interface Props {
  route: OptimizedRoute
  missions: Mission[]
  startId: string
  /** Packages the hold fits (0 = unlimited) */
  capacity: number
  doneGroups: ReadonlySet<number>
  doneActions: ReadonlySet<string>
  rearrange: boolean
  step: number
  onStepChange: (step: number) => void
  onToggleDone: (index: number) => void
  onToggleKind: (index: number, kind: 'pickup' | 'dropoff') => void
  onToggleAction: (groupIndex: number, actionIndex: number) => void
  onCalculateRest: (currentStep: number) => void
  onToggleRearrange: () => void
  onMoveGroup: (index: number, delta: -1 | 1) => void
  onAmendPickup: (
    missionId: string,
    locationId: string,
    actual: number,
    item?: string,
  ) => void
  onLoadNote: (missionId: string, item: string | undefined, note: string) => void
  /** Load position presets e.g. "Backpack". */
  loadNotePresets?: string[]
  readOnly?: boolean
  /** Open the mission popup from a mission tag. */
  onOpenMission?: (missionId: string) => void
  /** Loads, unloads, and remaining stops can change. Missions stay fixed. */
  limited?: boolean
  /** Map sits between the next stop and the remaining load and stop info. */
  map?: ReactNode
  /** Unknown-stop locating sits after route details. */
  locate?: ReactNode
}

export function RouteSummary({
  route,
  missions,
  startId,
  capacity,
  doneGroups,
  doneActions,
  rearrange,
  step,
  onStepChange,
  onToggleDone,
  onToggleKind,
  onToggleAction,
  onCalculateRest,
  onToggleRearrange,
  onMoveGroup,
  onAmendPickup,
  onLoadNote,
  loadNotePresets = [],
  readOnly = false,
  onOpenMission,
  limited = false,
  map,
  locate,
}: Props) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const enriched = enrichRouteStops(route, missions)
  const groups = labelCustomGroupNames(groupRouteByLocation(enriched.stops), missions)
  const routeApprox = groups.some((g) => g.approx)
  const codeFor = (missionId: string) =>
    missions.find((m) => m.id === missionId)?.code ?? ''
  const openMission = onOpenMission

  const maxStep = Math.max(0, groups.length - 1)
  const safeStep = Math.min(step, maxStep)
  const current = groups[safeStep] as RouteLocationGroup | undefined
  const nextGroup = groups[safeStep + 1] as RouteLocationGroup | undefined
  const stopsLeft = Math.max(0, groups.length - safeStep - 1)

  const stepStats = useMemo(() => {
    if (!current) {
      return {
        loads: [] as RouteStop[],
        unloads: [] as RouteStop[],
        loadCount: 0,
        unloadCount: 0,
        holdAfter: 0,
        remainingLoad: 0,
        remainingDistance: 0,
        approx: false,
        legDistance: 0,
      }
    }
    const loads = current.actions.filter((a) => a.kind === 'pickup')
    const unloads = current.actions.filter((a) => a.kind === 'dropoff')
    const loadCount = loads.reduce((s, a) => s + Math.abs(a.cargoDelta), 0)
    const unloadCount = unloads.reduce((s, a) => s + Math.abs(a.cargoDelta), 0)
    const holdAfter = current.actions[current.actions.length - 1]?.cargoAfter ?? 0
    let remainingLoad = 0
    let remainingDistance = 0
    let approx = false
    for (let i = safeStep + 1; i < groups.length; i++) {
      remainingLoad += groups[i].totalLoad
      remainingDistance += groups[i].legDistance
      if (groups[i].approx) approx = true
    }
    return {
      loads,
      unloads,
      loadCount,
      unloadCount,
      holdAfter,
      remainingLoad,
      remainingDistance,
      approx,
      legDistance: current.legDistance,
    }
  }, [current, groups, safeStep])

  const stopDelta = stepStats.loadCount - stepStats.unloadCount
  const stopDeltaLabel =
    stopDelta > 0 ? `+${stopDelta}` : stopDelta < 0 ? `−${Math.abs(stopDelta)}` : '0'

  const sideMark = (kind: 'pickup' | 'dropoff') => {
    if (!current) return { count: 0, all: false, partial: false }
    const indexes = current.actions
      .map((action, index) => ({ action, index }))
      .filter(({ action }) => action.kind === kind)
      .map(({ index }) => index)
    const marked = indexes.filter((index) => doneActions.has(actionMarkKey(safeStep, index))).length
    return {
      count: indexes.length,
      all: indexes.length > 0 && marked === indexes.length,
      partial: marked > 0 && marked < indexes.length,
    }
  }
  const loadMark = sideMark('pickup')
  const unloadMark = sideMark('dropoff')
  const loadsDone = loadMark.all
  const unloadsDone = unloadMark.all

  const currentOpen = Boolean(
    current?.actions.some((_, actionIndex) => !doneActions.has(actionMarkKey(safeStep, actionIndex))),
  )
  const track = currentOpen ? suggestTrackForStop(groups, doneActions, safeStep) : null
  const nextTrack = nextGroup ? suggestTrackForStop(groups, doneActions, safeStep + 1) : null

  const doneCount = leadingDoneCount(doneGroups)
  const followingDone = followingDoneIndices(doneGroups, groups.length, safeStep)
  const finishedMissions = completedMissionIds(groups, doneActions)
  const missionTotal = route.selectedMissionIds.length
  const missionDone = route.selectedMissionIds.filter((id) =>
    finishedMissions.has(id),
  ).length
  const canCalculateRest =
    followingDone.length > 0 && followingDone.length < groups.length

  return (
    <div className="route-board">
      <div className="route-steps">
        <div className="route-step-top">
          <button
            type="button"
            className="ghost"
            disabled={safeStep <= 0}
            onClick={() => onStepChange(Math.max(0, safeStep - 1))}
          >
            Prev
          </button>
          <div className="route-step-current-title">
            <span className="route-step-kicker">
              Step {groups.length ? safeStep + 1 : 0} / {groups.length}
            </span>
            <span className="route-step-name-row">
              <span className="route-step-name-side is-left" />
              <strong>{current?.locationName ?? '—'}</strong>
              <span className="route-step-name-side is-right">
                <button
                  type="button"
                  className="ghost"
                  disabled={
                    readOnly ||
                    !current ||
                    (doneGroups.has(safeStep) && safeStep >= maxStep)
                  }
                  title={
                    current && current.actions.length >= 2 && !doneGroups.has(safeStep)
                      ? 'Mark every load and unload here done and go to the next'
                      : 'Mark this stop done and go to the next'
                  }
                  onClick={() => {
                    if (current && !doneGroups.has(safeStep)) onToggleDone(safeStep)
                    if (safeStep < maxStep) onStepChange(safeStep + 1)
                  }}
                >
                  Done
                </button>
              </span>
            </span>
            {track && current && (
              <TrackHint
                suggestion={track}
                missions={missions}
                locationName={current.locationName}
                exclusive={isCustomLocationId(current.locationId)}
                onOpenMission={openMission}
              />
            )}
          </div>
          <button
            type="button"
            className="ghost"
            disabled={safeStep >= maxStep}
            onClick={() => onStepChange(Math.min(maxStep, safeStep + 1))}
          >
            Next
          </button>
        </div>
        <div className="route-step-current">
          <div className="route-step-current-actions">
            <div className={`route-step-card load${loadsDone ? ' is-done' : ''}`}>
              <div className="route-step-card-head">
                <span className="route-step-card-title">
                  Loading <strong>{formatPackages(stepStats.loadCount)}</strong>
                </span>
                {loadMark.count > 0 && (
                  <StopComplete
                    all={loadMark.all}
                    partial={loadMark.partial}
                    locked={readOnly}
                    title="Mark every load here done"
                    onToggle={() => onToggleKind(safeStep, 'pickup')}
                  />
                )}
              </div>
              {stepStats.loads.length > 0 && (
                <ul className="route-step-actions">
                  {stepStats.loads.map((a, i) => (
                    <li key={`${a.missionId}-load-${i}`}>
                      <CargoLine
                        missionId={a.missionId}
                        code={codeFor(a.missionId)}
                        item={a.item || 'Package'}
                        count={Math.abs(a.cargoDelta)}
                        confirmed={a.confirmed}
                        balanced={a.balanced}
                        note={a.loadNote}
                        notePresets={loadNotePresets}
                        kind="pickup"
                        marked={doneActions.has(
                          actionMarkKey(safeStep, current ? current.actions.indexOf(a) : i),
                        )}
                        locked={readOnly}
                        onOpenMission={openMission}
                        onNote={(note) => onLoadNote(a.missionId, a.item, note)}
                        onToggle={() =>
                          onToggleAction(safeStep, current ? current.actions.indexOf(a) : i)
                        }
                        showLabel={false}
                        amend={{
                          planned: Math.abs(a.cargoDelta),
                          onApply: (count) =>
                            onAmendPickup(a.missionId, a.locationId, count, a.item),
                        }}
                      />
                    </li>
                ))}
              </ul>
              )}
            </div>

            <div className={`route-step-card unload${unloadsDone ? ' is-done' : ''}`}>
              <div className="route-step-card-head">
                <span className="route-step-card-title">
                  Unloading <strong>{formatPackages(stepStats.unloadCount)}</strong>
                </span>
                {unloadMark.count > 0 && (
                  <StopComplete
                    all={unloadMark.all}
                    partial={unloadMark.partial}
                    locked={readOnly}
                    title="Mark every unload here done"
                    onToggle={() => onToggleKind(safeStep, 'dropoff')}
                  />
                )}
              </div>
              {stepStats.unloads.length > 0 && (
                <ul className="route-step-actions">
                  {stepStats.unloads.map((a, i) => (
                    <li key={`${a.missionId}-unload-${i}`}>
                      <CargoLine
                        missionId={a.missionId}
                        code={codeFor(a.missionId)}
                        item={a.item || a.missionName}
                        count={Math.abs(a.cargoDelta)}
                        confirmed={a.confirmed}
                        balanced={a.balanced}
                        note={a.loadNote}
                        notePresets={loadNotePresets}
                        kind="dropoff"
                        marked={doneActions.has(
                          actionMarkKey(safeStep, current ? current.actions.indexOf(a) : i),
                        )}
                        locked={readOnly}
                        onOpenMission={openMission}
                        onNote={(note) => onLoadNote(a.missionId, a.item, note)}
                        onToggle={() =>
                          onToggleAction(safeStep, current ? current.actions.indexOf(a) : i)
                        }
                        showLabel={false}
                      />
                    </li>
                ))}
              </ul>
              )}
            </div>
          </div>
        </div>

        <div className="route-step-card next route-step-next">
          <div className="route-step-next-body">
            <div className="route-step-card-head">
              <span>Next</span>
            </div>
            <strong>{nextGroup?.locationName ?? (groups.length ? 'Done' : '—')}</strong>
            {nextTrack && nextGroup && (
              <TrackHint
                suggestion={nextTrack}
                missions={missions}
                locationName={nextGroup.locationName}
                exclusive={isCustomLocationId(nextGroup.locationId)}
                onOpenMission={openMission}
              />
            )}
          </div>
        </div>
      </div>

      {map}

      <div className="route-step-rest">
        {nextGroup && (nextGroup.legDistance > 0 || nextGroup.actions.length > 0) && (
          <div className="route-step-next-rest">
            <span className="route-step-group-label">Next stop</span>
            <div className="route-step-card">
              <div className="route-step-card-head">
                <span>{nextGroup.locationName}</span>
                {nextGroup.legDistance > 0 && (
                  <strong title={nextGroup.approx ? APPROX_TITLE : undefined}>
                    leg {formatApproxDistance(nextGroup.legDistance, nextGroup.approx)}
                  </strong>
                )}
              </div>
              {nextGroup.actions.length > 0 && (
                <ul className="route-step-next-cargo">
                  {nextGroup.actions.map((a, i) => (
                    <li key={`${a.missionId}-${a.kind}-${i}`}>
                      <span
                        className={`route-step-next-kind ${a.kind === 'pickup' ? 'load' : 'unload'}`}
                      >
                        {a.kind === 'pickup' ? 'Load' : 'Unload'}
                      </span>
                      <span className="route-step-next-cargo-name">
                        <MissionCode
                          missionId={a.missionId}
                          code={codeFor(a.missionId)}
                          onOpenMission={openMission}
                        />
                        {packageMarkerName(a.item || a.missionName, a.loadNote)}{' '}
                        <span className="route-step-scu">
                          <PackageAmount
                            count={Math.abs(a.cargoDelta)}
                            confirmed={a.confirmed}
                            balanced={a.balanced}
                            unit
                          />
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
        <div className="route-step-foot">
          <div className="route-step-foot-col">
            <span className="route-step-group-label">Load</span>
            <div className="route-step-pair load">
              <div className="route-step-card">
                <span className="route-step-card-title">
                  Current{' '}
                  <strong className={stopDelta > 0 ? 'up' : stopDelta < 0 ? 'down' : ''}>
                    {stopDeltaLabel} pkg
                  </strong>
                </span>
                <strong>
                  {capacity > 0
                    ? `${stepStats.holdAfter}/${capacity} pkg`
                    : formatPackages(stepStats.holdAfter)}
                </strong>
                <p className="route-step-sub">hold after this stop</p>
              </div>
              <div className="route-step-card">
                <span>Remaining</span>
                <strong>{formatPackages(stepStats.remainingLoad)}</strong>
                <p className="route-step-sub">still to pick up</p>
              </div>
            </div>
          </div>
          <div className="route-step-foot-col">
            <span className="route-step-group-label">Stops</span>
            <div className="route-step-card">
              <div className="route-step-card-head">
                <span>
                  Remaining
                  <strong className="route-step-stop-count">
                    {stopsLeft} stop{stopsLeft === 1 ? '' : 's'}
                  </strong>
                </span>
                <strong>{formatApproxDistance(stepStats.remainingDistance, stepStats.approx)}</strong>
              </div>
              {stopsLeft > 0 && (
                <ul className="route-step-remain">
                  {groups.slice(safeStep + 1).map((g, i) => (
                    <li key={`${g.locationId}-${safeStep + 1 + i}`}>
                      <span>{g.locationName}</span>
                      <span>
                        {g.legDistance > 0 ? formatApproxDistance(g.legDistance, g.approx) : '—'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className={`route-details${detailsOpen ? '' : ' collapsed'}`}>
        <div
          className="route-details-bar collapse-bar"
          role="button"
          tabIndex={0}
          aria-expanded={detailsOpen}
          aria-label={detailsOpen ? 'Hide route details' : 'Show route details'}
          onClick={() => setDetailsOpen((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setDetailsOpen((v) => !v)
            }
          }}
        >
          <span className="collapse-title">
            {detailsOpen
              ? 'Stops & details'
              : `Details · ${groups.length} stops · ${missionDone}/${missionTotal} missions · ${formatApproxDistance(route.totalDistance, routeApprox)}`}
          </span>
          <span className="collapse-arrow" aria-hidden>
            {detailsOpen ? '▴' : '▾'}
          </span>
        </div>

        {detailsOpen && (
          <>
      <div className="route-stats">
        <div>
          <span>Distance</span>
          <strong title={routeApprox ? APPROX_TITLE : undefined}>
            {formatApproxDistance(route.totalDistance, routeApprox)}
          </strong>
        </div>
        <div>
          <span>Profit</span>
          <strong>{formatAuec(route.totalReward)}</strong>
        </div>
        <div>
          <span>Locations</span>
          <strong>{groups.length}</strong>
        </div>
        <div>
          <span>Peak load</span>
          <strong>
            {route.capacity > 0
              ? `${route.peakLoad}/${route.capacity} pkg`
              : formatPackages(route.peakLoad)}
          </strong>
        </div>
        <div>
          <span>Trips</span>
          <strong>{route.tripCount}</strong>
        </div>
        <div
          className={missionTotal > 0 && missionDone === missionTotal ? 'is-complete' : ''}
          title={`${missionDone} of ${missionTotal} missions complete`}
        >
          <span>Missions</span>
          <strong>
            {missionDone}/{missionTotal}
          </strong>
        </div>
      </div>

      <div className="route-follow">
        <p className="hint">
          {readOnly
            ? 'This link is view only. Loads, unloads, and the current step update on their own.'
            : limited
              ? 'This link can update loads, unloads, and the remaining stops. Missions and the ship stay as shared.'
              : 'Mark each load or unload as you finish it. Done on a stop with more than one action marks every load and unload there. A mission is completed when every load and unload for it is marked. Done on the step bar marks this stop and moves on. Calculate rest keeps those packages aboard and replans only what is left.'}
        </p>
        <div className="route-follow-actions">
          <button
            type="button"
            className="primary"
            disabled={readOnly || !canCalculateRest}
            onClick={() => onCalculateRest(safeStep)}
          >
            Calculate rest
          </button>
          <button
            type="button"
            className={`ghost${rearrange ? ' is-active' : ''}`}
            disabled={readOnly || groups.length - doneCount < 2}
            onClick={onToggleRearrange}
            aria-pressed={rearrange}
          >
            {rearrange ? 'Done rearranging' : 'Rearrange rest'}
          </button>
        </div>
      </div>

      <ol className="stop-list grouped">
        <li className="stop-group start">
          <div className="group-head">
            <span className="badge">START</span>
            <div className="group-main">
              <strong>{getLocation(startId)?.name}</strong>
              <p>Empty hands · {formatHoldCapacity(capacity)} capacity</p>
            </div>
          </div>
        </li>

        {groups.map((g, gi) => (
          <li
            key={`${g.locationId}-${g.trip}-${gi}`}
            className={
              [
                'stop-group',
                gi === safeStep ? 'current-step' : '',
                doneGroups.has(gi) ? 'is-done' : '',
              ]
                .filter(Boolean)
                .join(' ')
            }
          >
            <div className="group-head">
              <span className="badge loc">
                {route.tripCount > 1 ? `T${g.trip + 1} · ` : ''}
                STOP
              </span>
              <div className="group-main">
                <strong>{g.locationName}</strong>
                <p>
                  {g.totalLoad > 0 ? `Load ${formatPackages(g.totalLoad)}` : ''}
                  {g.totalLoad > 0 && g.totalDrop > 0 ? ' · ' : ''}
                  {g.totalDrop > 0 ? `Drop ${formatPackages(g.totalDrop)}` : ''}
                  {g.legDistance > 0 ? ` · leg ${formatApproxDistance(g.legDistance, g.approx)}` : ''}
                  {' · '}
                  {g.actions.length} action{g.actions.length === 1 ? '' : 's'}
                </p>
              </div>
              <GroupDone
                name={g.locationName}
                all={doneGroups.has(gi)}
                partial={
                  !doneGroups.has(gi) &&
                  g.actions.some((_, actionIndex) =>
                    doneActions.has(actionMarkKey(gi, actionIndex)),
                  )
                }
                actionCount={g.actions.length}
                locked={readOnly}
                onToggle={() => onToggleDone(gi)}
              />
              {rearrange && gi >= doneCount && (
                <div className="stop-reorder">
                  <button
                    type="button"
                    className="ghost icon-btn"
                    disabled={gi <= doneCount}
                    onClick={() => onMoveGroup(gi, -1)}
                    title="Move up"
                    aria-label={`Move ${g.locationName} up`}
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden>
                      <path fill="currentColor" d="M7 14l5-5 5 5H7z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="ghost icon-btn"
                    disabled={gi >= groups.length - 1}
                    onClick={() => onMoveGroup(gi, 1)}
                    title="Move down"
                    aria-label={`Move ${g.locationName} down`}
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden>
                      <path fill="currentColor" d="M7 10l5 5 5-5H7z" />
                    </svg>
                  </button>
                </div>
              )}
            </div>

            <ul className="action-list">
              {g.actions.map((a, ai) =>
                a.kind === 'pickup' ? (
                  <li
                    key={`${a.missionId}-${a.kind}-${ai}`}
                    className={`action pickup compact${
                      doneActions.has(actionMarkKey(gi, ai)) && !doneGroups.has(gi)
                        ? ' is-handled'
                        : ''
                    }`}
                  >
                    <span className="mini-badge pickup">IN</span>
                    <div className="action-body pickup-compact">
                      <CargoLine
                        missionId={a.missionId}
                        code={codeFor(a.missionId)}
                        item={a.item || 'Package'}
                        count={Math.abs(a.cargoDelta)}
                        confirmed={a.confirmed}
                        balanced={a.balanced}
                        note={a.loadNote}
                        notePresets={loadNotePresets}
                        hold={a.cargoAfter}
                        kind="pickup"
                        marked={doneActions.has(actionMarkKey(gi, ai))}
                        locked={readOnly}
                        onOpenMission={openMission}
                        onNote={(note) => onLoadNote(a.missionId, a.item, note)}
                        onToggle={() => onToggleAction(gi, ai)}
                        amend={{
                          planned: Math.abs(a.cargoDelta),
                          onApply: (count) =>
                            onAmendPickup(a.missionId, a.locationId, count, a.item),
                        }}
                      />
                    </div>
                  </li>
                ) : (
                  <li
                    key={`${a.missionId}-${a.kind}-${ai}`}
                    className={`action dropoff compact${
                      doneActions.has(actionMarkKey(gi, ai)) && !doneGroups.has(gi)
                        ? ' is-handled'
                        : ''
                    }`}
                  >
                    <span className="mini-badge dropoff">OUT</span>
                    <div className="action-body pickup-compact">
                      <CargoLine
                        missionId={a.missionId}
                        code={codeFor(a.missionId)}
                        item={a.item || a.missionName}
                        count={Math.abs(a.cargoDelta)}
                        confirmed={a.confirmed}
                        balanced={a.balanced}
                        note={a.loadNote}
                        notePresets={loadNotePresets}
                        hold={a.cargoAfter}
                        kind="dropoff"
                        marked={doneActions.has(actionMarkKey(gi, ai))}
                        locked={readOnly}
                        onOpenMission={openMission}
                        onNote={(note) => onLoadNote(a.missionId, a.item, note)}
                        onToggle={() => onToggleAction(gi, ai)}
                      />
                    </div>
                  </li>
                ),
              )}
            </ul>
          </li>
        ))}
      </ol>
          </>
        )}
      </div>
      {locate}
    </div>
  )
}

function LoadNote({
  note,
  onSave,
  presets = [],
  locked = false,
}: {
  note?: string
  onSave: (note: string) => void
  presets?: string[]
  locked?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(note ?? '')
  const cancelRef = useRef(false)
  const listId = useMemo(
    () => `load-note-presets-${Math.random().toString(36).slice(2, 9)}`,
    [],
  )

  useEffect(() => {
    if (!open) setValue(note ?? '')
  }, [note, open])

  if (locked) return note ? <span className="load-note">{note}</span> : null

  if (!open) {
    return (
      <button
        type="button"
        className={`ghost load-note-toggle${note ? ' has-note' : ''}`}
        title={note ? `Marker name: ${note}` : 'Add the name shown on the marker'}
        onClick={() => setOpen(true)}
      >
        <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden>
          <path
            fill="currentColor"
            d="M6 3h9l5 5v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm8 1.5V9h4.5L14 4.5zM8 12h8v1.5H8V12zm0 3.5h6V17H8v-1.5z"
          />
        </svg>
        <span className="load-note">{note || 'Note'}</span>
      </button>
    )
  }

  return (
    <div className="load-note-edit">
      <input
        className="load-note-input"
        autoFocus
        maxLength={80}
        placeholder="Marker name"
        aria-label="Marker name"
        list={presets.length ? listId : undefined}
        value={value}
        onChange={(e) => {
          setValue(e.target.value)
          onSave(e.target.value)
        }}
        onBlur={() => {
          if (cancelRef.current) {
            cancelRef.current = false
            setValue(note ?? '')
            setOpen(false)
            return
          }
          onSave(value)
          setOpen(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            cancelRef.current = true
            e.currentTarget.blur()
          }
        }}
      />
      {presets.length > 0 && (
        <>
          <datalist id={listId}>
            {presets.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <div className="load-note-presets" role="list">
            {presets.slice(0, 6).map((p) => (
              <button
                key={p}
                type="button"
                className="ghost load-note-preset"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setValue(p)
                  onSave(p)
                  setOpen(false)
                }}
              >
                {p}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function PackageAmount({
  count,
  confirmed,
  balanced,
  unit = false,
}: {
  count: number
  confirmed?: boolean
  balanced?: boolean
  unit?: boolean
}) {
  return (
    <>
      {count}
      {unit ? ' pkg' : ''}
      {confirmed ? (
        <span className="confirmed" title="Confirmed on site">
          {' '}
          ✓
        </span>
      ) : balanced ? (
        <span
          className="balanced-mark"
          title="Auto-calculated balance. Confirm the amount on site."
        >
          ?
        </span>
      ) : null}
    </>
  )
}

function trackKindLabel(kind: 'pickup' | 'dropoff' | 'both'): string {
  if (kind === 'both') return 'Pickup and delivery'
  return kind === 'pickup' ? 'Pickup marker' : 'Delivery marker'
}

function missionLabel(missions: Mission[], missionId: string): { code: string; name: string } {
  const mission = missions.find((m) => m.id === missionId)
  return { code: mission?.code ?? '', name: mission?.name ?? '' }
}

function TrackHint({
  suggestion,
  missions,
  locationName,
  exclusive,
  ahead = false,
  compact = false,
  onOpenMission,
}: {
  suggestion: TrackSuggestion
  missions: Mission[]
  locationName: string
  exclusive: boolean
  ahead?: boolean
  compact?: boolean
  onOpenMission?: (missionId: string) => void
}) {
  const primary = suggestion.primary
  const waiting = suggestion.waiting[0]
  if (!primary && !waiting) return null

  const focus = primary ?? waiting!
  const label = missionLabel(missions, focus.missionId)
  const also = suggestion.also
    .map((choice) => missionLabel(missions, choice.missionId).code)
    .filter(Boolean)
  const waitingCodes = suggestion.waiting
    .map((choice) => missionLabel(missions, choice.missionId).code)
    .filter(Boolean)

  const why = primary
    ? [
        trackKindLabel(primary.kind),
        exclusive ? 'only this contract shows the stop' : '',
        also.length ? `${also.join(', ')} also ${also.length === 1 ? 'works' : 'work'}` : '',
        waitingCodes.length
          ? `track ${waitingCodes.join(', ')} after ${waitingCodes.length === 1 ? 'its' : 'their'} pickup`
          : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : `Collect ${waitingCodes.join(', ')} first, then track ${waitingCodes.length === 1 ? 'it' : 'one of them'}`

  return (
    <p className={`route-track${compact ? ' is-compact' : ''}`} title={label.name || undefined}>
      <span className="route-track-kicker">
        {ahead ? `Next · ${locationName}` : 'Track'}
      </span>
      {ahead && <span className="route-track-kicker">Track</span>}
      <MissionCode missionId={focus.missionId} code={label.code} onOpenMission={onOpenMission} />
      {!compact && label.name ? <span className="route-track-name">{label.name}</span> : null}
      <span className="route-track-why">{why}</span>
    </p>
  )
}

function MissionCode({
  missionId,
  code,
  completed,
  onOpenMission,
}: {
  missionId?: string
  code: string
  completed?: boolean
  onOpenMission?: (missionId: string) => void
}) {
  if (!code && !completed) return null
  const open = missionId && onOpenMission ? () => onOpenMission(missionId) : undefined
  return (
    <>
      {code ? (
        open ? (
          <button
            type="button"
            className="mission-code route-action-code"
            onClick={open}
            aria-label={`Open mission ${code}`}
          >
            {code}
          </button>
        ) : (
          <span className="mission-code route-action-code">{code}</span>
        )
      ) : null}
      {completed ? <span className="tag mission-done-tag">Completed</span> : null}
    </>
  )
}

function StopComplete({
  all,
  partial,
  locked,
  title,
  onToggle,
}: {
  all: boolean
  partial: boolean
  locked: boolean
  title: string
  onToggle: () => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = partial && !all
  }, [partial, all])
  return (
    <label className="route-step-complete" title={title}>
      <input
        ref={ref}
        type="checkbox"
        checked={all}
        disabled={locked}
        onChange={onToggle}
        aria-label={title}
      />
    </label>
  )
}

function CargoLine({
  missionId,
  code,
  item,
  count,
  confirmed,
  balanced,
  note,
  notePresets,
  hold,
  kind,
  marked,
  locked,
  onOpenMission,
  onNote,
  onToggle,
  showLabel = true,
  amend,
}: {
  missionId: string
  code: string
  item: string
  count: number
  confirmed?: boolean
  balanced?: boolean
  note?: string
  notePresets?: string[]
  hold?: number
  kind: 'pickup' | 'dropoff'
  marked: boolean
  locked: boolean
  onOpenMission?: (missionId: string) => void
  onNote: (note: string) => void
  onToggle: () => void
  showLabel?: boolean
  amend?: {
    planned: number
    onApply: (count: number) => void
  }
}) {
  const markerName = packageMarkerName(item, note)
  const contractName = packageContractName(item, note)

  return (
    <div
      className={`route-step-cargo is-${kind}${marked ? ' is-done' : ''}${showLabel ? ' has-label' : ''}`}
    >
      <span className="route-step-status" aria-hidden />
      <div className="route-step-cargo-body">
        <div className="route-step-cargo-main">
          <MissionCode missionId={missionId} code={code} onOpenMission={onOpenMission} />
          <span className="route-step-item" title={contractName ? `Contract: ${contractName}` : undefined}>
            {markerName}
          </span>
          {contractName ? <span className="route-step-contract">{contractName}</span> : null}
          <span className="route-step-scu">
            <PackageAmount count={count} confirmed={confirmed} balanced={balanced} unit />
          </span>
          {hold != null && <span className="pickup-hold">hold {hold}</span>}
        </div>
      </div>
      <div className="route-step-cargo-actions">
        <LoadNote
          note={note}
          presets={notePresets}
          locked={locked}
          onSave={onNote}
        />
        {amend && (
          <AmendPickup
            label={markerName}
            planned={amend.planned}
            confirmed={Boolean(confirmed)}
            locked={locked}
            onApply={amend.onApply}
          />
        )}
      </div>
      {showLabel ? (
        <span className={`route-step-progress-label${marked ? ' is-on' : ''}`}>
          {kind === 'pickup' ? 'Loaded' : 'Unloaded'}
        </span>
      ) : null}
      <ActionProgress
        kind={kind}
        marked={marked}
        label={`${code} ${markerName}`}
        disabled={locked}
        boxOnly
        onToggle={onToggle}
      />
    </div>
  )
}

function ActionProgress({
  kind,
  marked,
  label,
  onToggle,
  disabled = false,
  boxOnly = false,
}: {
  kind: 'pickup' | 'dropoff'
  marked: boolean
  label: string
  onToggle: () => void
  disabled?: boolean
  boxOnly?: boolean
}) {
  const word = kind === 'pickup' ? 'Loaded' : 'Unloaded'
  return (
    <label className={`action-progress${marked ? ' is-on' : ''}${boxOnly ? ' is-box' : ''}`}>
      <input
        type="checkbox"
        checked={marked}
        disabled={disabled}
        onChange={onToggle}
        aria-label={`Mark ${label} ${word.toLowerCase()}`}
      />
      {boxOnly ? null : <span>{word}</span>}
    </label>
  )
}

function GroupDone({
  name,
  all,
  partial,
  actionCount,
  onToggle,
  locked = false,
}: {
  name: string
  all: boolean
  partial: boolean
  actionCount: number
  onToggle: () => void
  locked?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = partial
  }, [partial])
  return (
    <label
      className="stop-done"
      title={
        actionCount >= 2 && !all
          ? 'Mark every load and unload here done'
          : 'Mark this stop done'
      }
    >
      <input
        ref={ref}
        type="checkbox"
        checked={all}
        disabled={locked}
        onChange={onToggle}
        aria-label={`Mark ${name} done`}
      />
      <span>Done</span>
    </label>
  )
}

function AmendPickup({
  label,
  planned,
  confirmed,
  onApply,
  locked = false,
}: {
  label?: string
  planned: number
  confirmed: boolean
  onApply: (count: number) => void
  locked?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState(planned)

  useEffect(() => {
    if (!open) setCount(planned)
  }, [planned, open])

  if (locked) return null

  function close() {
    setOpen(false)
  }

  const step = (n: number) => setCount(Math.max(0, Math.round(n) || 0))

  return (
    <div className="amend compact">
      <button
        type="button"
        className="ghost amend-toggle"
        onClick={() => {
          setCount(planned)
          setOpen(true)
        }}
        title={confirmed ? 'Edit the package count' : 'Edit the auto-balanced package count'}
      >
        <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden>
          <path
            fill="currentColor"
            d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
          />
        </svg>
        Edit
      </button>

      {open &&
        createPortal(
        <div
          className="amend-popup-backdrop"
          role="presentation"
          onClick={close}
        >
          <div
            className="amend-popup"
            role="dialog"
            aria-label={`Amend ${label || 'packages'}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="amend-popup-head">
              <strong>{label || 'Packages'}</strong>
              <span className="amend-crate-total">{formatPackages(count)}</span>
            </div>
            <div className="amend-crate-rows">
              <div className="amend-crate-row">
                <div className="amend-count-ctrl">
                  <button
                    type="button"
                    className="ghost amend-step"
                    onClick={() => step(count - 1)}
                    aria-label="One fewer package"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    min={0}
                    value={count}
                    onChange={(e) => step(Number(e.target.value))}
                    aria-label="Packages picked up"
                  />
                  <button
                    type="button"
                    className="ghost amend-step"
                    onClick={() => step(count + 1)}
                    aria-label="One more package"
                  >
                    +
                  </button>
                </div>
                <span className="cargo-size-count">picked up</span>
              </div>
            </div>
            <div className="amend-popup-actions">
              <button type="button" className="ghost" onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  onApply(count)
                  close()
                }}
              >
                Apply
              </button>
            </div>
          </div>
        </div>,
          document.body,
        )}
    </div>
  )
}
