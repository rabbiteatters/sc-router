import { useMemo, useState } from 'react'
import { factionIconSrc, repGuildFactionTags, repGuildTag, repOrgKind } from '../lib/repOrgs'
import {
  describeRepDelta,
  factionLogo,
  factionStanding,
  formatRepNext,
  formatRepRank,
  previousScan,
  repProgressColor,
  sortFactionReps,
  type FactionRepRecord,
  type FactionRepSort,
  type FactionRepStore,
} from '../lib/repStore'

interface Props {
  store: FactionRepStore
  watching: boolean
  busy: boolean
  status: string
  onScanLatest: () => void
  showScanButton?: boolean
}

interface FactionGroup {
  faction: string
  tracks: FactionRepRecord[]
  standing: string
  logo: string
}

function formatWhen(at: number): string {
  if (!at) return ''
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function factionInitials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean)
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

const VIEW_ALL = '*'

function FactionMark({ faction, logo }: { faction: string; logo: string }) {
  const gameIcon = factionIconSrc(faction)
  const [failedGame, setFailedGame] = useState(false)
  const [failedLogo, setFailedLogo] = useState(false)
  const src = !failedGame ? gameIcon : !failedLogo ? logo : ''
  if (src) {
    return (
      <img
        className="faction-rep-mark"
        src={src}
        alt=""
        onError={() => {
          if (!failedGame) setFailedGame(true)
          else setFailedLogo(true)
        }}
      />
    )
  }
  return (
    <span className="faction-rep-mark is-fallback" aria-hidden>
      {factionInitials(faction)}
    </span>
  )
}

function FactionTags({ faction }: { faction: string }) {
  const kind = repOrgKind(faction)
  const guild = repGuildTag(faction)
  const members = kind === 'Guild' ? repGuildFactionTags(faction) : []
  return (
    <span className="faction-rep-tags">
      <span className="faction-rep-tag">{kind}</span>
      {guild ? <span className="faction-rep-tag is-guild">{guild}</span> : null}
      {members.map((member) => (
        <span key={member} className="faction-rep-tag is-faction">
          {member}
        </span>
      ))}
    </span>
  )
}

export function FactionRepPanel({
  store,
  watching,
  busy,
  status,
  onScanLatest,
  showScanButton = true,
}: Props) {
  const [sort, setSort] = useState<FactionRepSort>('name')
  const [sideOpen, setSideOpen] = useState(true)
  const [selected, setSelected] = useState('')
  const [seenScanAt, setSeenScanAt] = useState(store.lastScanAt)
  const [openFactions, setOpenFactions] = useState<Record<string, boolean>>({})
  const factions = useMemo(() => sortFactionReps(store.factions, sort), [store.factions, sort])
  const groups = useMemo(() => {
    const next: FactionGroup[] = []
    for (const row of factions) {
      const current = next.at(-1)
      if (current && current.faction === row.faction) current.tracks.push(row)
      else next.push({ faction: row.faction, tracks: [row], standing: '', logo: '' })
    }
    return next.map((group) => ({
      ...group,
      standing: factionStanding(group.tracks),
      logo: factionLogo(group.tracks),
    }))
  }, [factions])

  if (store.lastScanAt !== seenScanAt) {
    setSeenScanAt(store.lastScanAt)
    const latest = store.factions.find((row) => row.updatedAt === store.lastScanAt)
    if (latest) {
      setSelected(latest.faction)
      setOpenFactions((prev) => ({ ...prev, [latest.faction]: true }))
    }
  }

  const viewAll = selected === VIEW_ALL
  const active = viewAll
    ? undefined
    : groups.find((group) => group.faction === selected) ?? groups[0]
  const shown = viewAll ? groups : active ? [active] : []

  function toggleFaction(faction: string) {
    setSelected(faction)
    setOpenFactions((prev) => ({ ...prev, [faction]: !(prev[faction] ?? faction === selected) }))
  }

  function showAllFactions() {
    setSelected(VIEW_ALL)
    setOpenFactions(Object.fromEntries(groups.map((group) => [group.faction, true])))
  }

  return (
    <section className="panel faction-rep-panel" aria-live="polite">
      <div className="panel-head">
        <h2>Faction reputation</h2>
        <div className="panel-actions faction-rep-tools">
          <label className="faction-rep-sort">
            Sort
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as FactionRepSort)}
            >
              <option value="name">Name</option>
              <option value="recent">Recently scanned</option>
            </select>
          </label>
          {showScanButton ? (
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={onScanLatest}
            >
              {busy ? 'Scanning…' : 'Scan latest'}
            </button>
          ) : null}
        </div>
      </div>
      <p className="hint tight">
        {watching
          ? 'Open Reputation & Career, then press Print Screen. Choose several screenshots to scan more than one faction. Each faction keeps its own reputation tracks, such as Standing and Hauling.'
          : 'Print Screen scanning needs the local app. You can still drop, paste, or choose several Rep screenshots.'}
      </p>
      {(status || store.lastMessage) && (
        <p className="faction-rep-status">{status || store.lastMessage}</p>
      )}
      {groups.length && shown.length ? (
        <div className={`faction-rep-layout${sideOpen ? '' : ' is-collapsed'}`}>
          <aside className="faction-rep-side">
            <div className="faction-rep-side-head">
              {sideOpen ? <h3>Factions</h3> : <span className="sr-only">Factions</span>}
              <button
                type="button"
                className="ghost faction-rep-collapse"
                aria-expanded={sideOpen}
                onClick={() => setSideOpen((open) => !open)}
              >
                {sideOpen ? 'Collapse' : 'Open'}
              </button>
            </div>
            <ul className="faction-rep-side-list">
              <li>
                <button
                  type="button"
                  className={`faction-rep-side-item faction-rep-view-all${viewAll ? ' is-selected' : ''}`}
                  aria-pressed={viewAll}
                  onClick={showAllFactions}
                >
                  <span className="faction-rep-mark is-fallback" aria-hidden>
                    All
                  </span>
                  {sideOpen ? (
                    <span className="faction-rep-side-copy">
                      <strong>View all</strong>
                      <span>{groups.length} factions</span>
                    </span>
                  ) : null}
                </button>
              </li>
              {groups.map((group) => {
                const expanded =
                  openFactions[group.faction] ?? (viewAll || group.faction === active?.faction)
                return (
                  <li key={group.faction}>
                    <button
                      type="button"
                      className={`faction-rep-side-item${group.faction === active?.faction ? ' is-selected' : ''}`}
                      aria-expanded={sideOpen ? expanded : undefined}
                      onClick={() => toggleFaction(group.faction)}
                    >
                      <FactionMark key={group.faction} faction={group.faction} logo={group.logo} />
                      {sideOpen ? (
                        <span className="faction-rep-side-copy">
                          <strong>{group.faction}</strong>
                          <FactionTags faction={group.faction} />
                          {group.standing ? <span>{group.standing}</span> : null}
                        </span>
                      ) : null}
                    </button>
                    {sideOpen && expanded ? (
                      <ul className="faction-rep-side-tracks">
                        {group.tracks.map((row) => (
                          <li key={`${row.faction}|${row.track}`}>
                            <span>{row.track || 'Reputation'}</span>
                            <span style={{ color: repProgressColor(row.track, row.rank, row.progress) }}>
                              {formatRepRank(row.track, row.rank)}
                            </span>
                            <span>{formatRepNext(row.track, row.rank, row.progress, row.nextRank)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </aside>
          <div className="faction-rep-detail">
            {shown.map((group) => (
              <section key={group.faction} className="faction-rep-group">
                <header className="faction-rep-detail-head">
                  <FactionMark key={group.faction} faction={group.faction} logo={group.logo} />
                  <div>
                    <h3>{group.faction}</h3>
                    <FactionTags faction={group.faction} />
                    {group.standing ? <p className="faction-rep-standing">{group.standing}</p> : null}
                  </div>
                </header>
                <ul className="faction-rep-list">
                  {group.tracks.map((row) => {
                    const prev = previousScan(row)
                    const history = [...row.history].reverse().slice(0, 4)
                    const color = repProgressColor(row.track, row.rank, row.progress)
                    const nextLabel = formatRepNext(row.track, row.rank, row.progress, row.nextRank)
                    return (
                      <li key={`${row.faction}|${row.track}`}>
                        <div className="faction-rep-row">
                          <strong>{row.track || 'Reputation'}</strong>
                          <span>{formatRepRank(row.track, row.rank)}</span>
                          <span className="faction-rep-pct" style={{ color }}>
                            {nextLabel}
                          </span>
                        </div>
                        <div
                          className="faction-rep-bar"
                          role="meter"
                          aria-label={`${row.faction} ${row.track} ${formatRepRank(row.track, row.rank)} ${nextLabel}`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(row.progress * 100)}
                        >
                          <i style={{ width: `${Math.round(row.progress * 100)}%`, background: color }} />
                        </div>
                        <p className="faction-rep-delta">
                          {describeRepDelta(row, prev)}
                          {row.updatedAt ? ` · ${formatWhen(row.updatedAt)}` : ''}
                        </p>
                        {history.length > 1 ? (
                          <ol className="faction-rep-history">
                            {history.map((scan) => (
                              <li key={`${scan.at}-${scan.track}-${scan.progress}`}>
                                <span>{formatWhen(scan.at)}</span>
                                <span>{formatRepRank(scan.track || row.track, scan.rank)}</span>
                                <span style={{ color: repProgressColor(scan.track || row.track, scan.rank, scan.progress) }}>
                                  {formatRepNext(
                                    scan.track || row.track,
                                    scan.rank,
                                    scan.progress,
                                    scan.nextRank,
                                  )}
                                </span>
                              </li>
                            ))}
                          </ol>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </div>
        </div>
      ) : (
        <p className="empty">No faction scans yet.</p>
      )}
    </section>
  )
}
