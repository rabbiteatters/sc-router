import { useState } from 'react'
import {
  describeRepChange,
  estimateRep,
  formatRep,
  formatRepProgress,
  formatRepRank,
  HISTORY_LIMIT,
  type FactionRepRecord,
  type FactionRepScan,
} from '../lib/repStore'
import { formatWhen } from '../lib/repTime'

const SHOWN = 4

function repText(scan: FactionRepScan): string {
  const rep = estimateRep(scan)
  return rep === null ? 'Unread' : `≈ ${formatRep(rep)}`
}

/** Each saved change on a track. A row opens to show the values before and after. */
export function RepChangeList({ row }: { row: FactionRepRecord }) {
  const [all, setAll] = useState(false)
  if (!row.history.length) return null
  const changes = row.history
    .map((scan, index) => ({ scan, previous: row.history[index - 1] as FactionRepScan | undefined }))
    .reverse()
  const shown = all ? changes : changes.slice(0, SHOWN)

  return (
    <div className="rep-changes">
      <h5>Updates</h5>
      <ol>
        {shown.map(({ scan, previous }) => {
          const trimmed = !previous && row.history.length >= HISTORY_LIMIT
          const change = describeRepChange(scan, previous)
          const facts: Array<[string, string, string]> = [
            ['Rank', previous ? formatRepRank(previous) : '', formatRepRank(scan)],
            [
              'Progress',
              previous ? formatRepProgress(previous.progress) : '',
              formatRepProgress(scan.progress),
            ],
            ['Rep', previous ? repText(previous) : '', repText(scan)],
            ['Standing', previous?.standing ?? '', scan.standing || 'Unread'],
          ]
          return (
            <li key={`${scan.at}-${scan.screenshot ?? ''}`}>
              <details className="rep-change">
                <summary>
                  <time dateTime={new Date(scan.at).toISOString()}>{formatWhen(scan.at)}</time>
                  <span className={`rep-change-text is-${change.trend}`}>
                    {trimmed ? 'Oldest saved scan' : change.text}
                  </span>
                </summary>
                <dl>
                  {facts.map(([label, before, after]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>
                        {before && before !== after ? (
                          <>
                            <span className="rep-change-before">{before}</span> → {after}
                          </>
                        ) : (
                          after
                        )}
                      </dd>
                    </div>
                  ))}
                  {previous ? (
                    <div>
                      <dt>Previous update</dt>
                      <dd>{formatWhen(previous.at)}</dd>
                    </div>
                  ) : null}
                  {scan.screenshot ? (
                    <div>
                      <dt>Screenshot</dt>
                      <dd>{scan.screenshot}</dd>
                    </div>
                  ) : null}
                </dl>
              </details>
            </li>
          )
        })}
      </ol>
      {changes.length > SHOWN ? (
        <button type="button" className="ghost rep-changes-more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${changes.length}`}
        </button>
      ) : null}
    </div>
  )
}
