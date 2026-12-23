import { useEffect, useState } from 'react'
import { locationsAllowedForHaul } from '../lib/haulScope'
import { MAX_DELIVERY_STOPS, reconcileDeliveryStops } from '../lib/haulTypes'
import {
  applyAutoBalance,
  applyObjectiveTotalDelta,
  changeObjectiveLocationIds,
  createEmptyObjective,
  formatPackages,
  missionTotalPackages,
  moveObjective,
  objectiveLoadBalance,
  objectiveSummaryLine,
  setObjectiveStopCount,
  setObjectiveTotal,
  sideAutoBalance,
  type DraftObjective,
} from '../lib/objectives'
import { customStopLabel, customStopOrdinal } from '../lib/routeGroups'
import { getLocation, isCustomLocationId, locationLabel, nextCustomStop } from '../store/catalog'
import type { Location, MissionObjective } from '../types'
import { ItemPicker } from './ItemPicker'
import { LocationPicker } from './LocationPicker'

interface Props {
  idPrefix: string
  objectives: DraftObjective[]
  deliveryType: string
  locations: Location[]
  itemSuggestions: string[]
  onChange: (next: DraftObjective[]) => void
}

export function ObjectivesEditor({
  idPrefix,
  objectives,
  deliveryType,
  locations,
  itemSuggestions,
  onChange,
}: Props) {
  const list = objectives.length
    ? objectives
    : [createEmptyObjective({ item: '', total: 0 })]

  const scopeAnchors = list.flatMap((obj) =>
    [...obj.pickups, ...obj.dropoffs].flatMap((stop) => {
      const loc = locations.find((item) => item.id === stop.locationId)
      return loc ? [loc] : []
    }),
  )
  const allowedLocations = locationsAllowedForHaul(
    locations,
    deliveryType,
    scopeAnchors,
  )
  const draftStopIds = list.flatMap((obj) =>
    [...obj.pickups, ...obj.dropoffs].map((stop) => stop.locationId),
  )
  const draftMission = {
    code: '',
    pickups: list.flatMap((obj) => obj.pickups),
    dropoffs: list.flatMap((obj) => obj.dropoffs),
    objectives: list,
  }
  const stopName = (id: string) =>
    customStopLabel(
      id,
      getLocation(id)?.name ?? locationLabel(id),
      undefined,
      customStopOrdinal(draftMission, id),
    )
  const campAnchor = draftStopIds
    .map((id) => getLocation(id))
    .find((loc) => loc && !loc.unplaced)
  const campHint = campAnchor
    ? { system: campAnchor.system, body: campAnchor.body }
    : undefined
  // Each contract owns its unlisted stops. Other missions' campsites stay out of this picker.
  const ownCustomIds = new Set(draftStopIds.filter(isCustomLocationId))
  const pickerLocations = allowedLocations
    .filter((loc) => !isCustomLocationId(loc.id) || ownCustomIds.has(loc.id))
    .map((loc) => {
      if (!isCustomLocationId(loc.id)) return loc
      const shortName = stopName(loc.id)
      return shortName === loc.shortName ? loc : { ...loc, shortName }
    })

  const [reorderUnlocked, setReorderUnlocked] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(list[0]?.id ?? null)
  const [noteOpen, setNoteOpen] = useState<Record<string, boolean>>({})
  /** Which side sum to highlight while hovering a Total +/- chip */
  const [highlightSide, setHighlightSide] = useState<
    'pickup' | 'dropoff' | 'both' | null
  >(null)

  const listIds = list.map((o) => o.id).join('|')
  const listCargoSig = list
    .map(
      (o) =>
        `${o.id}:${o.item}:${o.total}:${o.pickups.map((p) => p.locationId).join(',')}:${o.dropoffs.map((d) => d.locationId).join(',')}`,
    )
    .join(';')

  function patchAt(index: number, nextObj: MissionObjective) {
    onChange(list.map((o, i) => (i === index ? nextObj : o)))
  }

  function clearDeltaHighlight() {
    setHighlightSide(null)
  }

  function preferExpandedId(nextList: DraftObjective[]): string | null {
    if (!nextList.length) return null
    const withStops = nextList.find(
      (o) => o.pickups.length > 0 && o.dropoffs.length > 0,
    )
    return withStops?.id ?? nextList[0].id
  }

  function addObjective() {
    const obj = createEmptyObjective({ item: '', total: 0 })
    onChange([...list, obj])
    setExpandedId(obj.id)
  }

  function removeObjective(index: number) {
    if (list.length <= 1) return
    const removed = list[index]
    const next = list.filter((_, i) => i !== index)
    onChange(next)
    if (expandedId === removed.id) {
      setExpandedId(preferExpandedId(next))
    }
  }

  // After OCR / replace, expand a filled objective (ids often change)
  useEffect(() => {
    if (!list.length) {
      setExpandedId(null)
      return
    }
    if (!expandedId || !list.some((o) => o.id === expandedId)) {
      setExpandedId(preferExpandedId(list))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when list identity/cargo changes
  }, [listIds, listCargoSig])

  const sectionTotal = missionTotalPackages(list)
  const expandedObj = list.find((o) => o.id === expandedId)
  const expandedChipCount = expandedObj
    ? buildDeltaChips(objectiveLoadBalance(expandedObj)).length
    : 0

  useEffect(() => {
    if (expandedChipCount === 0) clearDeltaHighlight()
  }, [expandedChipCount])

  return (
    <section className="objectives-section" aria-label="Objectives">
      <div className="objectives-section-head">
        <h3 className="objectives-section-title">
          {`Objectives · ${list.length} · ${formatPackages(sectionTotal)}`}
        </h3>
        <div className="panel-actions icon-actions objectives-section-actions">
          <button
            type="button"
            className={`ghost objective-reorder-toggle${reorderUnlocked ? ' is-active' : ''}`}
            title={
              reorderUnlocked ? 'Finish reordering' : 'Reorder objectives'
            }
            aria-label={
              reorderUnlocked ? 'Finish reordering' : 'Reorder objectives'
            }
            aria-pressed={reorderUnlocked}
            onClick={() => setReorderUnlocked((v) => !v)}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden>
              <path
                fill="currentColor"
                d="M8 7h3V4l4 4-4 4V9H8V7zm8 10h-3v3l-4-4 4-4v3h3v2z"
              />
            </svg>
            <span>{reorderUnlocked ? 'Done' : 'Reorder'}</span>
          </button>
          <button
            type="button"
            className="primary icon-btn add-btn"
            title="Add objective"
            aria-label="Add objective"
            onClick={addObjective}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
              <path fill="currentColor" d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5z" />
            </svg>
          </button>
        </div>
      </div>

      <div className="objectives-list">
        {list.map((obj, index) => {
          const expanded = expandedId === obj.id
          const balance = objectiveLoadBalance(obj)
          const pickupIds = obj.pickups.map((p) => p.locationId)
          const dropoffIds = obj.dropoffs.map((d) => d.locationId)
          const deltaChips = buildDeltaChips(balance)

          return (
            <section
              key={obj.id}
              className={`panel collapsible objective-panel${expanded ? '' : ' collapsed'}${balance.mismatch ? ' has-mismatch' : ''}`}
            >
              <div
                className="panel-head collapse-bar objective-collapse-bar"
                role="button"
                tabIndex={0}
                aria-expanded={expanded}
                aria-label={expanded ? 'Collapse objective' : 'Expand objective'}
                onClick={() =>
                  setExpandedId((id) => (id === obj.id ? null : obj.id))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setExpandedId((id) => (id === obj.id ? null : obj.id))
                  }
                }}
              >
                {reorderUnlocked ? (
                  <div
                    className="objective-reorder"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="ghost icon-btn"
                      disabled={index === 0}
                      title="Move up"
                      aria-label="Move up"
                      onClick={() => onChange(moveObjective(list, index, -1))}
                    >
                      ▴
                    </button>
                    <button
                      type="button"
                      className="ghost icon-btn"
                      disabled={index >= list.length - 1}
                      title="Move down"
                      aria-label="Move down"
                      onClick={() => onChange(moveObjective(list, index, 1))}
                    >
                      ▾
                    </button>
                  </div>
                ) : null}

                <h4
                  className={`collapse-title objective-collapse-title${balance.mismatch ? ' is-mismatch' : ''}`}
                >
                  {objectiveSummaryLine(obj)}
                </h4>

                <div
                  className="panel-actions icon-actions"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="ghost icon-btn danger"
                    disabled={list.length <= 1}
                    title="Remove objective"
                    aria-label="Remove objective"
                    onClick={() => removeObjective(index)}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden>
                      <path
                        fill="currentColor"
                        d="M6 7h12v2H6V7zm2 3h2v8H8v-8zm3 0h2v8h-2v-8zm3 0h2v8h-2v-8zM9 4h6l1 1h4v2H4V5h4l1-1z"
                      />
                    </svg>
                  </button>
                </div>

                <span className="collapse-arrow" aria-hidden>
                  {expanded ? '▴' : '▾'}
                </span>
              </div>

              {expanded ? (
                <div className="objective-body">
                  <ItemPicker
                    idPrefix={`${idPrefix}-obj-${obj.id}`}
                    suggestions={itemSuggestions}
                    value={obj.item}
                    onChange={(item) => patchAt(index, { ...obj, item })}
                  />

                  {noteOpen[obj.id] || obj.loadNote ? (
                    <label className="field objective-load-note">
                      <span>Marker name</span>
                      <input
                        type="text"
                        maxLength={80}
                        value={obj.loadNote ?? ''}
                        placeholder="Name on the marker, if it differs from the contract"
                        aria-label={`Marker name for ${obj.item || 'packages'}`}
                        onChange={(e) =>
                          patchAt(index, { ...obj, loadNote: e.target.value })
                        }
                      />
                    </label>
                  ) : (
                    <button
                      type="button"
                      className="ghost objective-load-note-add"
                      onClick={() =>
                        setNoteOpen((prev) => ({ ...prev, [obj.id]: true }))
                      }
                    >
                      Add marker name
                    </button>
                  )}

                  <div className="field-row objective-total-row">
                    <label
                      className={`field${balance.mismatch ? ' field-mismatch' : ''}`}
                    >
                      <span>Total packages</span>
                      <div
                        className={`objective-total-input-wrap${balance.mismatch ? ' is-mismatch' : ''}`}
                      >
                        <input
                          type="number"
                          min={0}
                          className={balance.mismatch ? 'input-mismatch' : undefined}
                          value={obj.total || ''}
                          placeholder="0"
                          aria-invalid={balance.mismatch}
                          onChange={(e) => {
                            const v = Number(e.target.value)
                            patchAt(
                              index,
                              setObjectiveTotal(
                                obj,
                                Number.isFinite(v) ? v : 0,
                              ),
                            )
                          }}
                        />
                        {deltaChips.length > 0 ? (
                          <div className="objective-delta-overlay">
                            {deltaChips.map((chip) => (
                              <button
                                key={`${chip.side}-${chip.amount}`}
                                type="button"
                                className={`objective-delta-infield${chip.amount > 0 ? ' is-plus' : ' is-minus'}`}
                                title={chip.title}
                                onMouseEnter={() => setHighlightSide(chip.side)}
                                onMouseLeave={clearDeltaHighlight}
                                onFocus={() => setHighlightSide(chip.side)}
                                onBlur={clearDeltaHighlight}
                                onClick={() => {
                                  clearDeltaHighlight()
                                  patchAt(
                                    index,
                                    applyObjectiveTotalDelta(
                                      obj,
                                      chip.amount,
                                    ),
                                  )
                                }}
                              >
                                {chip.amount > 0
                                  ? `+${chip.amount}`
                                  : `${chip.amount}`}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </label>
                  </div>

                  {balance.message ? (
                    <p className="objective-mismatch-error" role="alert">
                      {balance.message}
                    </p>
                  ) : null}

                  <LocationPicker
                    legend="Pickups"
                    idPrefix={`${idPrefix}-obj-${obj.id}-p`}
                    locations={pickerLocations}
                    selectedIds={pickupIds}
                    peerSelectedCount={dropoffIds.length}
                    max={MAX_DELIVERY_STOPS}
                    onChange={(nextPickupIds) => {
                      const r = reconcileDeliveryStops(
                        nextPickupIds,
                        dropoffIds,
                        'pickup',
                      )
                      let next = changeObjectiveLocationIds(
                        obj,
                        'pickup',
                        r.pickupIds,
                      )
                      if (r.dropoffIds.join() !== dropoffIds.join()) {
                        next = changeObjectiveLocationIds(
                          next,
                          'dropoff',
                          r.dropoffIds,
                        )
                      }
                      patchAt(index, next)
                    }}
                  />
                  <button
                    type="button"
                    className="ghost objective-add-campsite"
                    disabled={pickupIds.length >= MAX_DELIVERY_STOPS}
                    onClick={() => {
                      const camp = nextCustomStop('Campsite', draftStopIds, campHint)
                      const r = reconcileDeliveryStops(
                        [...pickupIds, camp.id],
                        dropoffIds,
                        'pickup',
                      )
                      patchAt(index, changeObjectiveLocationIds(obj, 'pickup', r.pickupIds))
                    }}
                  >
                    Add campsite
                  </button>
                  <StopCountList
                    side="pickup"
                    stops={obj.pickups}
                    mismatch={balance.pickMismatch}
                    sideSum={balance.pickSum}
                    total={obj.total}
                    highlighted={
                      expanded &&
                      (highlightSide === 'pickup' || highlightSide === 'both')
                    }
                    nameOf={stopName}
                    onCount={(locationId, count) =>
                      patchAt(
                        index,
                        setObjectiveStopCount(
                          obj,
                          'pickup',
                          locationId,
                          count,
                        ),
                      )
                    }
                    auto={sideAutoBalance(obj, 'pickup')}
                    onAutoBalance={(on) =>
                      patchAt(
                        index,
                        on
                          ? applyAutoBalance(obj, 'pickup')
                          : { ...obj, pickupAuto: false },
                      )
                    }
                    onResetFromTotal={() =>
                      patchAt(index, applyAutoBalance(obj, 'pickup'))
                    }
                  />

                  <LocationPicker
                    legend="Dropoffs"
                    idPrefix={`${idPrefix}-obj-${obj.id}-d`}
                    locations={pickerLocations}
                    selectedIds={dropoffIds}
                    peerSelectedCount={pickupIds.length}
                    max={MAX_DELIVERY_STOPS}
                    onChange={(nextDropoffIds) => {
                      const r = reconcileDeliveryStops(
                        pickupIds,
                        nextDropoffIds,
                        'dropoff',
                      )
                      let next = changeObjectiveLocationIds(
                        obj,
                        'dropoff',
                        r.dropoffIds,
                      )
                      if (r.pickupIds.join() !== pickupIds.join()) {
                        next = changeObjectiveLocationIds(
                          next,
                          'pickup',
                          r.pickupIds,
                        )
                      }
                      patchAt(index, next)
                    }}
                  />
                  <button
                    type="button"
                    className="ghost objective-add-campsite"
                    disabled={dropoffIds.length >= MAX_DELIVERY_STOPS}
                    onClick={() => {
                      const camp = nextCustomStop('Campsite', draftStopIds, campHint)
                      const r = reconcileDeliveryStops(
                        pickupIds,
                        [...dropoffIds, camp.id],
                        'dropoff',
                      )
                      patchAt(index, changeObjectiveLocationIds(obj, 'dropoff', r.dropoffIds))
                    }}
                  >
                    Add campsite
                  </button>
                  <StopCountList
                    side="dropoff"
                    stops={obj.dropoffs}
                    mismatch={balance.dropMismatch}
                    sideSum={balance.dropSum}
                    total={obj.total}
                    highlighted={
                      expanded &&
                      (highlightSide === 'dropoff' || highlightSide === 'both')
                    }
                    nameOf={stopName}
                    onCount={(locationId, count) =>
                      patchAt(
                        index,
                        setObjectiveStopCount(
                          obj,
                          'dropoff',
                          locationId,
                          count,
                        ),
                      )
                    }
                    auto={sideAutoBalance(obj, 'dropoff')}
                    onAutoBalance={(on) =>
                      patchAt(
                        index,
                        on
                          ? applyAutoBalance(obj, 'dropoff')
                          : { ...obj, dropoffAuto: false },
                      )
                    }
                    onResetFromTotal={() =>
                      patchAt(index, applyAutoBalance(obj, 'dropoff'))
                    }
                  />
                </div>
              ) : null}
            </section>
          )
        })}
      </div>
    </section>
  )
}

function buildDeltaChips(balance: ReturnType<typeof objectiveLoadBalance>): {
  amount: number
  side: 'pickup' | 'dropoff' | 'both'
  title: string
}[] {
  const { pickDelta, dropDelta, pickSum, dropSum } = balance
  if (pickDelta == null && dropDelta == null) return []
  if (
    pickDelta != null &&
    dropDelta != null &&
    pickDelta === dropDelta
  ) {
    return [
      {
        amount: pickDelta,
        side: 'both',
        title: `Set total to ${formatPackages(pickSum)} (match pickups & dropoffs)`,
      },
    ]
  }
  const chips: {
    amount: number
    side: 'pickup' | 'dropoff' | 'both'
    title: string
  }[] = []
  if (pickDelta != null) {
    chips.push({
      amount: pickDelta,
      side: 'pickup',
      title: `Set total to pickups (${formatPackages(pickSum)})`,
    })
  }
  if (dropDelta != null) {
    chips.push({
      amount: dropDelta,
      side: 'dropoff',
      title: `Set total to dropoffs (${formatPackages(dropSum)})`,
    })
  }
  // Positive / larger amount on the left
  return chips.sort((a, b) => b.amount - a.amount)
}

function StopCountList({
  side,
  stops,
  mismatch,
  sideSum,
  total,
  highlighted,
  auto = false,
  nameOf = locationLabel,
  onAutoBalance,
  onCount,
  onResetFromTotal,
}: {
  side: 'pickup' | 'dropoff'
  stops: { locationId: string; count: number; confirmed?: boolean }[]
  mismatch: boolean
  sideSum: number
  total: number
  highlighted?: boolean
  auto?: boolean
  nameOf?: (id: string) => string
  onAutoBalance?: (on: boolean) => void
  onCount: (locationId: string, count: number) => void
  onResetFromTotal: () => void
}) {
  if (!stops.length) return null
  const outOfSync = sideSum !== total
  return (
    <div
      className={`objective-stop-scu-block${mismatch ? ' is-mismatch' : ''}${highlighted ? ' is-delta-highlight' : ''}`}
    >
      <div className="objective-stop-scu-head">
        <span className="objective-stop-scu-title">
          <span>{side === 'pickup' ? 'Pickup packages' : 'Dropoff packages'}</span>
          {stops.length > 1 && onAutoBalance ? (
            <label
              className="objective-auto-balance"
              title="The contract only gives the total packages. Per-stop counts stay a calculated balance until you enter them."
            >
              <input
                type="checkbox"
                checked={auto}
                onChange={(e) => onAutoBalance(e.target.checked)}
              />
              <span>Unset · auto balance from total</span>
            </label>
          ) : null}
        </span>
        <div className="objective-stop-scu-sum-row">
          <span
            className={`objective-stop-scu-sum${mismatch ? ' is-mismatch' : ''}${highlighted ? ' is-delta-highlight' : ''}`}
          >
            Σ {formatPackages(sideSum)}
          </span>
          <button
            type="button"
            className={`ghost objective-sum-reset${outOfSync ? ' is-active' : ''}`}
            title={`Recalculate ${side} counts from Total (${formatPackages(total)})`}
            aria-label={`Recalculate ${side} counts from total`}
            onClick={onResetFromTotal}
          >
            Reset
          </button>
        </div>
      </div>
      <ul className="objective-stop-scu-list" aria-label={`${side} packages`}>
        {stops.map((s) => {
          const estimated = auto && !s.confirmed
          return (
            <li key={s.locationId} className="objective-stop-scu-row">
              <span
                className="objective-stop-scu-name"
                title={nameOf(s.locationId)}
              >
                {nameOf(s.locationId)}
              </span>
              <input
                type="number"
                min={0}
                className={`objective-stop-scu-input${mismatch ? ' input-mismatch' : ''}`}
                value={s.count || ''}
                placeholder="0"
                disabled={estimated}
                aria-label={`Packages at ${nameOf(s.locationId)}`}
                onChange={(e) => onCount(s.locationId, Number(e.target.value) || 0)}
              />
              {estimated ? (
                <span className="balanced-mark" title="Auto-calculated balance">
                  ?
                </span>
              ) : null}
              <span className="objective-stop-scu-unit">pkg</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
