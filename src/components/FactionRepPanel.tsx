import { useEffect, useMemo, useState } from 'react'
import { ranksForTrack } from '../lib/repOcr'
import {
  factionDossierSrc,
  factionIconSrc,
  fallbackFactionDescription,
  repGuildFactionTags,
  repGuildTag,
  repOrgKind,
} from '../lib/repOrgs'
import {
  describeRepDelta,
  factionLogo,
  factionStanding,
  formatRepNext,
  formatRepRank,
  isFactionTracked,
  previousScan,
  repProgressColor,
  sortFactionReps,
  type FactionRepRecord,
  type FactionRepSort,
  type FactionRepStore,
} from '../lib/repStore'

interface Props {
  store: FactionRepStore
  busy: boolean
  status: string
  onScanLatest: () => void
  showScanButton?: boolean
  onToggleTrack: (faction: string) => void
}

interface FactionGroup {
  faction: string
  tracks: FactionRepRecord[]
  standing: string
  logo: string
}

interface RepDossier {
  name: string
  description: string
  area: string
  focus: string
  founded: string
  headquarters: string
  leadership: string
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

function primaryTrack(tracks: FactionRepRecord[]): FactionRepRecord | undefined {
  return [...tracks].sort((a, b) => b.updatedAt - a.updatedAt)[0]
}

function cardRank(group: FactionGroup): string {
  const row = primaryTrack(group.tracks)
  if (!row) return 'Rank unread'
  const rank = formatRepRank(row.track, row.rank)
  if (group.tracks.length < 2) return rank
  return `${row.track || 'Reputation'} · ${rank}`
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

function useDossier(faction: string): RepDossier | null {
  const [loaded, setLoaded] = useState<{ faction: string; dossier: RepDossier | null } | null>(null)
  useEffect(() => {
    let cancelled = false
    fetch(factionDossierSrc(faction))
      .then(async (response) => {
        if (!response.ok) return null
        return (await response.json()) as RepDossier
      })
      .then((next) => {
        if (!cancelled) setLoaded({ faction, dossier: next })
      })
      .catch(() => {
        if (!cancelled) setLoaded({ faction, dossier: null })
      })
    return () => {
      cancelled = true
    }
  }, [faction])
  return loaded?.faction === faction ? loaded.dossier : null
}

function RankLadder({ row }: { row: FactionRepRecord }) {
  const ranks = ranksForTrack(row.track, row.rank)
  const current = ranks.findIndex((rank) => rank.toLowerCase() === row.rank.trim().toLowerCase())
  const color = repProgressColor(row.track, row.rank, row.progress)
  return (
    <ol className="faction-rep-ladder">
      {ranks.map((rank, index) => {
        const reached = current >= 0 && index < current
        const active = index === current
        const fill = active ? Math.round(row.progress * 100) : reached ? 100 : 0
        return (
          <li
            key={rank}
            className={`faction-rep-rank${active ? ' is-current' : ''}${reached ? ' is-reached' : ''}`}
          >
            <span className="faction-rep-rank-stars" aria-hidden>
              Rank {index + 1}
            </span>
            <span className="faction-rep-rank-bar" aria-hidden>
              <i style={{ width: `${fill}%`, background: active || reached ? color : undefined }} />
            </span>
            <span className="faction-rep-rank-name">{rank}</span>
          </li>
        )
      })}
    </ol>
  )
}

function TrackStar({
  faction,
  tracked,
  onToggle,
}: {
  faction: string
  tracked: boolean
  onToggle: (faction: string) => void
}) {
  return (
    <button
      type="button"
      className={`faction-rep-star${tracked ? ' is-tracked' : ''}`}
      aria-pressed={tracked}
      aria-label={tracked ? `Stop tracking ${faction}` : `Track ${faction}`}
      onClick={(event) => {
        event.stopPropagation()
        onToggle(faction)
      }}
    >
      {tracked ? '★' : '☆'}
    </button>
  )
}

function FactionDetail({
  group,
  tracked,
  onToggleTrack,
}: {
  group: FactionGroup
  tracked: boolean
  onToggleTrack: (faction: string) => void
}) {
  const dossier = useDossier(group.faction)
  const description = dossier?.description || fallbackFactionDescription(group.faction)
  const facts = [
    ['Headquarters', dossier?.headquarters],
    ['Focus', dossier?.focus],
    ['Founded', dossier?.founded],
    ['Area', dossier?.area],
    ['Leadership', dossier?.leadership],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]))

  return (
    <section className="faction-rep-group">
      <header className="faction-rep-detail-head">
        <FactionMark key={group.faction} faction={group.faction} logo={group.logo} />
        <div>
          <h3>{group.faction}</h3>
          {group.standing ? <p className="faction-rep-standing">{group.standing}</p> : null}
          <FactionTags faction={group.faction} />
        </div>
        <TrackStar faction={group.faction} tracked={tracked} onToggle={onToggleTrack} />
      </header>
      <p className="faction-rep-desc">{description}</p>
      {facts.length ? (
        <dl className="faction-rep-facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {group.tracks.map((row) => {
        const prev = previousScan(row)
        const history = [...row.history].reverse().slice(0, 4)
        const color = repProgressColor(row.track, row.rank, row.progress)
        const nextLabel = formatRepNext(row.track, row.rank, row.progress, row.nextRank)
        return (
          <section key={`${row.faction}|${row.track}`} className="faction-rep-track">
            <div className="faction-rep-row">
              <strong>{row.track || 'Reputation'}</strong>
              <span>{formatRepRank(row.track, row.rank)}</span>
              <span className="faction-rep-pct" style={{ color }}>
                {nextLabel}
              </span>
            </div>
            <RankLadder row={row} />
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
                    <span
                      style={{
                        color: repProgressColor(scan.track || row.track, scan.rank, scan.progress),
                      }}
                    >
                      {formatRepNext(scan.track || row.track, scan.rank, scan.progress, scan.nextRank)}
                    </span>
                  </li>
                ))}
              </ol>
            ) : null}
          </section>
        )
      })}
    </section>
  )
}

export function FactionRepPanel({
  store,
  busy,
  status,
  onScanLatest,
  showScanButton = true,
  onToggleTrack,
}: Props) {
  const [sort, setSort] = useState<FactionRepSort>('name')
  const [sideOpen, setSideOpen] = useState(true)
  const [selected, setSelected] = useState('')
  const [seenScanAt, setSeenScanAt] = useState(store.lastScanAt)
  const factions = useMemo(() => sortFactionReps(store.factions, sort), [store.factions, sort])
  const groups = useMemo(() => {
    const next: FactionGroup[] = []
    for (const row of factions) {
      const current = next.at(-1)
      if (current && current.faction === row.faction) current.tracks.push(row)
      else next.push({ faction: row.faction, tracks: [row], standing: '', logo: '' })
    }
    const grouped = next.map((group) => ({
      ...group,
      standing: factionStanding(group.tracks),
      logo: factionLogo(group.tracks),
    }))
    const tracked = grouped.filter((group) => isFactionTracked(store, group.faction))
    const rest = grouped.filter((group) => !isFactionTracked(store, group.faction))
    return [...tracked, ...rest]
  }, [factions, store])

  if (store.lastScanAt !== seenScanAt) {
    setSeenScanAt(store.lastScanAt)
    const latest = store.factions.find((row) => row.updatedAt === store.lastScanAt)
    if (latest) setSelected(latest.faction)
  }

  const viewAll = selected === VIEW_ALL
  const active = viewAll
    ? undefined
    : groups.find((group) => group.faction === selected) ?? groups[0]
  const shown = viewAll ? groups : active ? [active] : []

  function toggleTrack(faction: string) {
    if (!selected && active) setSelected(active.faction)
    onToggleTrack(faction)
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
        Star a faction to keep it at the top. Each faction keeps its own reputation tracks, such as Standing and Hauling.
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
                  onClick={() => setSelected(VIEW_ALL)}
                >
                  <span className="faction-rep-mark is-fallback" aria-hidden>
                    All
                  </span>
                  {sideOpen ? (
                    <span className="faction-rep-side-copy">
                      <strong>View all</strong>
                      <span>{groups.length} factions</span>
                      <span>Open every faction</span>
                    </span>
                  ) : null}
                </button>
              </li>
              {groups.map((group) => {
                const chosen = group.faction === active?.faction
                const tracked = isFactionTracked(store, group.faction)
                return (
                  <li key={group.faction}>
                    <div className={`faction-rep-side-item${chosen ? ' is-selected' : ''}${tracked ? ' is-tracked' : ''}`}>
                      <button
                        type="button"
                        className="faction-rep-side-select"
                        aria-pressed={chosen}
                        onClick={() => setSelected(group.faction)}
                      >
                        <FactionMark key={group.faction} faction={group.faction} logo={group.logo} />
                        {sideOpen ? (
                          <span className="faction-rep-side-copy">
                            <strong>{group.faction}</strong>
                            <span className="faction-rep-card-rank">{cardRank(group)}</span>
                            {group.standing ? <span>{group.standing}</span> : null}
                          </span>
                        ) : null}
                      </button>
                      <TrackStar faction={group.faction} tracked={tracked} onToggle={toggleTrack} />
                    </div>
                  </li>
                )
              })}
            </ul>
          </aside>
          <div className="faction-rep-detail">
            {shown.map((group) => (
              <FactionDetail
                key={group.faction}
                group={group}
                tracked={isFactionTracked(store, group.faction)}
                onToggleTrack={toggleTrack}
              />
            ))}
          </div>
        </div>
      ) : (
        <p className="empty">No faction scans yet.</p>
      )}
    </section>
  )
}
