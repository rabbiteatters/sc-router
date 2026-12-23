import { useMemo, useState } from 'react'
import {
  describeRepDelta,
  formatRepProgress,
  previousScan,
  sortFactionReps,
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

function formatWhen(at: number): string {
  if (!at) return ''
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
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
  const factions = useMemo(() => sortFactionReps(store.factions, sort), [store.factions, sort])
  const groups = useMemo(() => {
    const next: Array<{ faction: string; tracks: typeof factions }> = []
    for (const row of factions) {
      const current = next.at(-1)
      if (current && current.faction === row.faction) current.tracks.push(row)
      else next.push({ faction: row.faction, tracks: [row] })
    }
    return next
  }, [factions])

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
          ? 'Open Reputation & Career, then press Print Screen. Each faction keeps its own reputation tracks, such as Standing and Hauling.'
          : 'Print Screen scanning needs the local app. You can still drop or paste a Rep screenshot.'}
      </p>
      {(status || store.lastMessage) && (
        <p className="faction-rep-status">{status || store.lastMessage}</p>
      )}
      {groups.length ? (
        <ul className="faction-rep-list">
          {groups.map((group) => (
            <li key={group.faction} className="faction-rep-group">
              <h3>{group.faction}</h3>
              <ul>
                {group.tracks.map((row) => {
                  const prev = previousScan(row)
                  const history = [...row.history].reverse().slice(0, 4)
                  return (
                    <li key={`${row.faction}|${row.track}`}>
                      <div className="faction-rep-row">
                        <strong>{row.track || 'Reputation'}</strong>
                        <span>
                          {row.rank || 'Rank unread'}
                          {row.standing ? ` · ${row.standing}` : ''}
                        </span>
                        <span className="faction-rep-pct">{formatRepProgress(row.progress)}</span>
                      </div>
                      <div
                        className="faction-rep-bar"
                        role="meter"
                        aria-label={`${row.faction} ${row.track} ${row.rank} progress`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(row.progress * 100)}
                      >
                        <i style={{ width: formatRepProgress(row.progress) }} />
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
                              <span>
                                {scan.rank || 'Rank unread'}
                                {scan.standing ? ` · ${scan.standing}` : ''}
                              </span>
                              <span>{formatRepProgress(scan.progress)}</span>
                            </li>
                          ))}
                        </ol>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">No faction scans yet.</p>
      )}
    </section>
  )
}
