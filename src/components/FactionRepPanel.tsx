import {
  describeRepDelta,
  formatRepProgress,
  previousScan,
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
  const latest = store.factions[0]
  return (
    <section className="panel faction-rep-panel" aria-live="polite">
      <div className="panel-head">
        <h2>Faction reputation</h2>
        {showScanButton ? (
          <div className="panel-actions">
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={onScanLatest}
            >
              {busy ? 'Scanning…' : 'Scan latest'}
            </button>
          </div>
        ) : null}
      </div>
      <p className="hint tight">
        {watching
          ? 'Open Reputation & Career, then press Print Screen. The scan reads the faction, rank, and bar fill.'
          : 'Print Screen scanning needs the local app. You can still drop or paste a Rep screenshot.'}
      </p>
      {(status || store.lastMessage) && (
        <p className="faction-rep-status">{status || store.lastMessage}</p>
      )}
      {latest ? (
        <ul className="faction-rep-list">
          {store.factions.map((row) => {
            const prev = previousScan(row)
            const history = [...row.history].reverse().slice(0, 4)
            return (
              <li key={row.faction}>
                <div className="faction-rep-row">
                  <strong>{row.faction}</strong>
                  <span>
                    {row.rank || 'Rank unread'}
                    {row.standing ? ` · ${row.standing}` : ''}
                  </span>
                  <span className="faction-rep-pct">{formatRepProgress(row.progress)}</span>
                </div>
                <div
                  className="faction-rep-bar"
                  role="meter"
                  aria-label={`${row.faction} ${row.rank} progress`}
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
                      <li key={`${scan.at}-${scan.progress}`}>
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
      ) : (
        <p className="empty">No faction scans yet.</p>
      )}
    </section>
  )
}
