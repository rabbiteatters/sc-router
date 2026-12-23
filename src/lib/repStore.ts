export interface FactionRepScan {
  at: number
  faction: string
  standing: string
  rank: string
  /** 0–1 fill of the current rank bar. */
  progress: number
  screenshot?: string
}

export interface FactionRepRecord {
  faction: string
  standing: string
  rank: string
  progress: number
  updatedAt: number
  history: FactionRepScan[]
}

export interface FactionRepStore {
  factions: FactionRepRecord[]
  lastScanAt: number
  lastMessage: string
}

const KEY = 'sc-packages-faction-reps-v1'
const HISTORY_LIMIT = 12

export const EMPTY_REP_STORE: FactionRepStore = {
  factions: [],
  lastScanAt: 0,
  lastMessage: '',
}

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

function normalizeFaction(name: string): string {
  return name.replace(/\s+/g, ' ').trim()
}

function factionKey(name: string): string {
  return normalizeFaction(name).toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function loadFactionReps(
  canonicalize: (name: string) => string = (name) => name,
): FactionRepStore {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...EMPTY_REP_STORE, factions: [] }
    const parsed = JSON.parse(raw) as Partial<FactionRepStore>
    const factions = Array.isArray(parsed.factions)
      ? parsed.factions
          .map((row) => {
            const faction = normalizeFaction(
              canonicalize(String(row?.faction ?? '')) || String(row?.faction ?? ''),
            )
            if (!faction) return null
            const history: FactionRepScan[] = Array.isArray(row.history)
              ? row.history
                  .map((scan) => {
                    const next: FactionRepScan = {
                      at: Number(scan.at) || 0,
                      faction,
                      standing: String(scan.standing ?? ''),
                      rank: String(scan.rank ?? ''),
                      progress: clampProgress(Number(scan.progress)),
                    }
                    if (typeof scan.screenshot === 'string') next.screenshot = scan.screenshot
                    return next
                  })
                  .filter((scan) => scan.at > 0)
                  .slice(-HISTORY_LIMIT)
              : []
            const record: FactionRepRecord = {
              faction,
              standing: String(row.standing ?? ''),
              rank: String(row.rank ?? ''),
              progress: clampProgress(Number(row.progress)),
              updatedAt: Number(row.updatedAt) || history.at(-1)?.at || 0,
              history,
            }
            return record
          })
          .filter((row): row is FactionRepRecord => row !== null)
      : []
    const merged = new Map<string, FactionRepRecord>()
    for (const row of factions) {
      const key = factionKey(row.faction)
      const prev = merged.get(key)
      if (!prev) {
        merged.set(key, row)
        continue
      }
      const newer = row.updatedAt >= prev.updatedAt ? row : prev
      const older = newer === row ? prev : row
      merged.set(key, {
        ...newer,
        history: [...older.history, ...newer.history]
          .sort((a, b) => a.at - b.at)
          .slice(-HISTORY_LIMIT),
      })
    }
    return {
      factions: [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt),
      lastScanAt: Number(parsed.lastScanAt) || 0,
      lastMessage: typeof parsed.lastMessage === 'string' ? parsed.lastMessage : '',
    }
  } catch {
    return { ...EMPTY_REP_STORE, factions: [] }
  }
}

export function saveFactionReps(store: FactionRepStore): void {
  localStorage.setItem(KEY, JSON.stringify(store))
}

export function recordFactionScan(
  store: FactionRepStore,
  scan: FactionRepScan,
  message: string,
): FactionRepStore {
  const faction = normalizeFaction(scan.faction)
  const nextScan: FactionRepScan = {
    ...scan,
    faction,
    progress: clampProgress(scan.progress),
  }
  const existing = store.factions.find(
    (row) => factionKey(row.faction) === factionKey(faction),
  )
  const history = [...(existing?.history ?? []), nextScan].slice(-HISTORY_LIMIT)
  const record: FactionRepRecord = {
    faction: faction || existing?.faction || '',
    standing: nextScan.standing || existing?.standing || '',
    rank: nextScan.rank || existing?.rank || '',
    progress: nextScan.progress,
    updatedAt: nextScan.at,
    history,
  }
  const factions = [
    record,
    ...store.factions.filter(
      (row) => factionKey(row.faction) !== factionKey(faction),
    ),
  ]
  const next = {
    factions,
    lastScanAt: nextScan.at,
    lastMessage: message,
  }
  saveFactionReps(next)
  return next
}

export function previousScan(record: FactionRepRecord): FactionRepScan | null {
  if (record.history.length < 2) return null
  return record.history[record.history.length - 2] ?? null
}

export function formatRepProgress(progress: number): string {
  return `${Math.round(clampProgress(progress) * 100)}%`
}

export function describeRepDelta(
  current: FactionRepRecord,
  previous: FactionRepScan | null,
): string {
  if (!previous) return 'First scan'
  if (previous.rank && current.rank && previous.rank !== current.rank) {
    return `Ranked up from ${previous.rank}`
  }
  const delta = Math.round((current.progress - previous.progress) * 100)
  if (delta > 0) return `+${delta}% since last scan`
  if (delta < 0) return `${delta}% since last scan`
  return 'No change since last scan'
}
