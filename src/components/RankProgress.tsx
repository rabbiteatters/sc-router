import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { rankIndexOf, repLadder } from '../lib/repRanks'
import {
  estimateRep,
  formatRep,
  formatRepProgress,
  repScaleColor,
  type FactionRepRecord,
} from '../lib/repStore'

/** Every rank on one line, with the chosen rank's progress underneath. */
export function RankProgress({ row }: { row: FactionRepRecord }) {
  const ranks = repLadder(row.track, row.faction, row.rank)
  const current = rankIndexOf(ranks, row.rank)
  const [open, setOpen] = useState(current)
  const lineRef = useRef<HTMLOListElement>(null)
  const panelId = useId()

  // On a narrow screen the line scrolls sideways, so start at the current rank.
  useEffect(() => {
    const line = lineRef.current
    const item = line?.children[current] as HTMLElement | undefined
    if (line && item) line.scrollLeft = item.offsetLeft - (line.clientWidth - item.offsetWidth) / 2
  }, [current])

  return (
    <div className="rep-rank">
      <ol ref={lineRef} className="rep-line">
        {ranks.map((rank, index) => {
          const active = index === current
          const reached = index < current
          const fill = active ? row.progress : reached ? 1 : 0
          const state = active ? ' is-current' : reached ? ' is-reached' : ''
          return (
            <li
              key={rank.name}
              className={`rep-line-rank${state}${index === open ? ' is-open' : ''}`}
              style={{ '--rank-color': repScaleColor(index / (ranks.length - 1)) } as CSSProperties}
              aria-current={active ? 'step' : undefined}
            >
              <button
                type="button"
                aria-expanded={index === open}
                aria-controls={panelId}
                onClick={() => setOpen(index === open ? -1 : index)}
              >
                <span className="rep-line-bar" aria-hidden>
                  <i style={{ width: `${fill * 100}%` }} />
                </span>
                <span className="rep-line-number">{index + 1}</span>
                <span className="rep-line-name">{rank.name}</span>
              </button>
            </li>
          )
        })}
      </ol>
      <div id={panelId}>
        {open >= 0 ? <RankDetail row={row} index={open} current={current} /> : null}
      </div>
    </div>
  )
}

function RankDetail({
  row,
  index,
  current,
}: {
  row: FactionRepRecord
  index: number
  current: number
}) {
  const ranks = repLadder(row.track, row.faction, row.rank)
  const rank = ranks[index]
  const next = ranks[index + 1]
  const rep = estimateRep(row)
  const active = index === current
  const progress = active ? row.progress : index < current ? 1 : 0
  const shown = next || !active ? progress : 1

  let amount = ''
  let note = ''
  if (active && rep !== null) {
    amount = next ? `≈ ${formatRep(rep)} / ${formatRep(next.at)} rep` : `${formatRep(rank.at)}+ rep`
    note = next
      ? `About ${formatRep(next.at - rep)} rep to ${next.name}. Estimated from the bar in the screenshot.`
      : 'Highest rank on this track.'
  } else if (index < current) {
    amount = `${formatRep(next?.at ?? rank.at)} rep`
    note = 'Completed.'
  } else {
    amount = `Starts at ${formatRep(rank.at)} rep`
    note = rep === null ? '' : `About ${formatRep(rank.at - rep)} rep to go.`
  }

  return (
    <div className="rep-progress">
      <div className="rep-progress-head">
        <strong>{active && next ? `${rank.name} to ${next.name}` : rank.name}</strong>
        <span className="rep-progress-pct" style={{ color: repScaleColor(shown) }}>
          {formatRepProgress(shown)}
        </span>
        <span className="rep-progress-amount">{amount}</span>
      </div>
      <div
        className="rep-scale"
        role="progressbar"
        aria-label={`${rank.name} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(shown * 100)}
      >
        <i style={{ clipPath: `inset(0 ${(1 - shown) * 100}% 0 0)` }} />
      </div>
      <div className="rep-scale-ends" aria-hidden>
        <span>{formatRep(rank.at)}</span>
        {next ? <span>{formatRep(next.at)}</span> : null}
      </div>
      {note ? <p className="rep-progress-note">{note}</p> : null}
    </div>
  )
}
