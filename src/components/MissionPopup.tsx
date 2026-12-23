import { useEffect } from 'react'
import { actionMarkKey, customStopLabel } from '../lib/routeGroups'
import { formatPackages, packageContractName, packageMarkerName } from '../lib/objectives'
import { locationLabel } from '../store/catalog'
import type { Mission, RouteLocationGroup } from '../types'

interface Props {
  mission: Mission
  groups: RouteLocationGroup[]
  doneActions: ReadonlySet<string>
  completed: boolean
  readOnly: boolean
  canEdit: boolean
  onToggleAction: (groupIndex: number, actionIndex: number) => void
  onEdit: () => void
  onClose: () => void
}

interface MissionAction {
  groupIndex: number
  actionIndex: number
  locationName: string
  kind: 'pickup' | 'dropoff'
  item: string
  contractName: string
  count: number
  marked: boolean
}

export function MissionPopup({
  mission,
  groups,
  doneActions,
  completed,
  readOnly,
  canEdit,
  onToggleAction,
  onEdit,
  onClose,
}: Props) {
  useEffect(() => {
    document.body.classList.add('modal-open')
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.classList.remove('modal-open')
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const actions = missionRouteActions(mission, groups, doneActions)
  const planned = actions.length ? [] : plannedMissionItems(mission)
  const routeReady = groups.length > 0

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal panel mission-popup"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mission-popup-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="panel-head mission-popup-head">
          <div className="mission-popup-title">
            <span className="mission-code">{mission.code}</span>
            <h2 id="mission-popup-title">{mission.name || 'Mission'}</h2>
            {completed && <span className="tag mission-done-tag">Completed</span>}
          </div>
          <div className="panel-actions">
            <button
              type="button"
              className="ghost"
              disabled={!canEdit}
              onClick={onEdit}
              title={canEdit ? 'Edit mission' : 'Editing is locked'}
            >
              Edit
            </button>
            <button type="button" className="ghost" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        <p className="mission-popup-meta">
          {[mission.deliveryType, formatPackages(mission.total), mission.giver, mission.rank]
            .filter(Boolean)
            .join(' · ')}
        </p>

        <h3 className="mission-popup-section">Items</h3>
        {actions.length > 0 ? (
          <ul className="mission-popup-items">
            {actions.map((action) => (
              <li key={`${action.groupIndex}-${action.actionIndex}`}>
                <label className={`mission-popup-item${action.marked ? ' is-done' : ''}`}>
                  <input
                    type="checkbox"
                    checked={action.marked}
                    disabled={readOnly}
                    onChange={() => onToggleAction(action.groupIndex, action.actionIndex)}
                  />
                  <span className="mission-popup-kind">
                    {action.kind === 'pickup' ? 'Load' : 'Unload'}
                  </span>
                  <span className="mission-popup-item-name">
                    {action.item} · {formatPackages(action.count)}
                    {action.contractName ? ` · ${action.contractName}` : ''}
                  </span>
                  <span className="mission-popup-stop">{action.locationName}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <ul className="mission-popup-items">
              {planned.map((item) => (
                <li key={item.key}>
                  <div className="mission-popup-item">
                    <span className="mission-popup-kind">{item.kind}</span>
                    <span className="mission-popup-item-name">
                      {item.item} · {formatPackages(item.count)}
                      {item.contractName ? ` · ${item.contractName}` : ''}
                    </span>
                    <span className="mission-popup-stop">{item.locationName}</span>
                  </div>
                </li>
              ))}
            </ul>
            <p className="hint tight">
              {routeReady
                ? 'This mission is not on the current route.'
                : 'Calculate a route to mark these items complete.'}
            </p>
          </>
        )}
      </div>
    </div>
  )
}

function missionRouteActions(
  mission: Mission,
  groups: RouteLocationGroup[],
  doneActions: ReadonlySet<string>,
): MissionAction[] {
  const actions: MissionAction[] = []
  groups.forEach((group, groupIndex) => {
    group.actions.forEach((action, actionIndex) => {
      if (action.missionId !== mission.id) return
      actions.push({
        groupIndex,
        actionIndex,
        locationName: group.locationName,
        kind: action.kind,
        item: packageMarkerName(action.item || mission.item, markerNoteFor(mission, action.item)),
        contractName: packageContractName(action.item || mission.item, markerNoteFor(mission, action.item)),
        count: Math.abs(action.cargoDelta),
        marked: doneActions.has(actionMarkKey(groupIndex, actionIndex)),
      })
    })
  })
  return actions
}

function markerNoteFor(mission: Mission, item?: string): string {
  const wanted = item?.trim()
  const match = wanted
    ? mission.objectives.find((objective) => objective.item.trim() === wanted)
    : mission.objectives[0]
  return match?.loadNote?.trim() ?? ''
}

function plannedMissionItems(mission: Mission) {
  const items: {
    key: string
    kind: string
    item: string
    contractName: string
    count: number
    locationName: string
  }[] = []
  const objectives = mission.objectives?.length
    ? mission.objectives
    : [{ id: 'mission', item: mission.item || 'Package', pickups: mission.pickups, dropoffs: mission.dropoffs }]
  for (const objective of objectives) {
    const item = objective.item || mission.item || 'Package'
    objective.pickups.forEach((stop, index) => {
      items.push({
        key: `${objective.id}-in-${index}`,
        kind: 'Load',
        item: packageMarkerName(item, 'loadNote' in objective ? objective.loadNote : undefined),
        contractName: packageContractName(item, 'loadNote' in objective ? objective.loadNote : undefined),
        count: stop.count,
        locationName: customStopLabel(stop.locationId, locationLabel(stop.locationId), mission.code),
      })
    })
    objective.dropoffs.forEach((stop, index) => {
      items.push({
        key: `${objective.id}-out-${index}`,
        kind: 'Unload',
        item: packageMarkerName(item, 'loadNote' in objective ? objective.loadNote : undefined),
        contractName: packageContractName(item, 'loadNote' in objective ? objective.loadNote : undefined),
        count: stop.count,
        locationName: customStopLabel(stop.locationId, locationLabel(stop.locationId), mission.code),
      })
    })
  }
  return items
}
