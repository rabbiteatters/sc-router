import { inferRepTrack, ranksForTrack, REP_TRACKS } from './repOcr'

export interface FactionRepScan {
  at: number
  faction: string
  track: string
  standing: string
  rank: string
  /** Rank the current bar is filling toward. */
  nextRank?: string
  /** 0–1 fill of the current rank bar. */
  progress: number
  screenshot?: string
  logo?: string
}

export interface FactionRepRecord {
  faction: string
  track: string
  standing: string
  rank: string
  nextRank?: string
  progress: number
  updatedAt: number
  history: FactionRepScan[]
  logo?: string
}

export interface FactionRepStore {
  factions: FactionRepRecord[]
  lastScanAt: number
  lastMessage: string
  /** Faction and guild names kept at the top of the list. */
  tracked: string[]
}

export type FactionRepSort = 'name' | 'recent'

const KEY = 'sc-packages-faction-reps-v1'
const HISTORY_LIMIT = 12

export const EMPTY_REP_STORE: FactionRepStore = {
  factions: [],
  lastScanAt: 0,
  lastMessage: '',
  tracked: [],
}

function readTracked(
  value: unknown,
  canonicalize: (name: string) => string,
): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const tracked: string[] = []
  for (const item of value) {
    const faction = normalizeFaction(canonicalize(String(item ?? '')) || String(item ?? ''))
    const key = factionKey(faction)
    if (!faction || seen.has(key)) continue
    seen.add(key)
    tracked.push(faction)
  }
  return tracked
}

export function isFactionTracked(store: FactionRepStore, faction: string): boolean {
  const key = factionKey(faction)
  return (store.tracked ?? []).some((name) => factionKey(name) === key)
}

/** Star or unstar a faction. Tracked factions stay at the top of the list. */
export function toggleFactionTrack(store: FactionRepStore, faction: string): FactionRepStore {
  const name = normalizeFaction(faction)
  if (!name) return store
  const current = store.tracked ?? []
  const tracked = isFactionTracked(store, name)
    ? current.filter((item) => factionKey(item) !== factionKey(name))
    : [...current, name]
  const next = { ...store, tracked }
  saveFactionReps(next)
  return next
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

function normalizeTrack(track: string, rank = ''): string {
  const labeled = track.replace(/\s+/g, ' ').trim()
  if (labeled) {
    const known = REP_TRACKS.find((name) => name.toLowerCase() === labeled.toLowerCase())
    return known ?? labeled
  }
  return inferRepTrack(rank) || 'Reputation'
}

function recordKey(faction: string, track: string): string {
  return `${factionKey(faction)}|${normalizeTrack(track).toLowerCase()}`
}

function trackOrder(track: string): number {
  const index = REP_TRACKS.findIndex((name) => name.toLowerCase() === track.toLowerCase())
  return index === -1 ? REP_TRACKS.length : index
}

export function sortFactionReps(
  factions: FactionRepRecord[],
  sort: FactionRepSort = 'name',
): FactionRepRecord[] {
  const rows = [...factions]
  if (sort === 'recent') {
    const latest = new Map<string, number>()
    for (const row of rows) {
      const key = factionKey(row.faction)
      latest.set(key, Math.max(latest.get(key) ?? 0, row.updatedAt))
    }
    return rows.sort((a, b) => {
      const recent = (latest.get(factionKey(b.faction)) ?? 0) - (latest.get(factionKey(a.faction)) ?? 0)
      if (recent) return recent
      const faction = a.faction.localeCompare(b.faction)
      if (faction) return faction
      return trackOrder(a.track) - trackOrder(b.track) || b.updatedAt - a.updatedAt
    })
  }
  return rows.sort((a, b) => {
    const faction = a.faction.localeCompare(b.faction)
    if (faction) return faction
    return trackOrder(a.track) - trackOrder(b.track) || a.track.localeCompare(b.track)
  })
}

function readScan(
  scan: Partial<FactionRepScan>,
  faction: string,
  fallbackTrack: string,
): FactionRepScan | null {
  const at = Number(scan.at) || 0
  if (at <= 0) return null
  const rank = String(scan.rank ?? '')
  const next: FactionRepScan = {
    at,
    faction,
    track: normalizeTrack(String(scan.track ?? fallbackTrack), rank),
    standing: String(scan.standing ?? ''),
    rank,
    progress: clampProgress(Number(scan.progress)),
  }
  const nextRank = String(scan.nextRank ?? '').trim() || nextRepRank(next.track, rank)
  if (nextRank) next.nextRank = nextRank
  if (typeof scan.screenshot === 'string') next.screenshot = scan.screenshot
  if (typeof scan.logo === 'string' && scan.logo.startsWith('data:image/')) next.logo = scan.logo
  return next
}

function readLogo(value: unknown): string {
  return typeof value === 'string' && value.startsWith('data:image/') ? value : ''
}

export function loadFactionReps(
  canonicalize: (name: string) => string = (name) => name,
): FactionRepStore {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...EMPTY_REP_STORE, factions: [], tracked: [] }
    const parsed = JSON.parse(raw) as Partial<FactionRepStore>
    const loaded = Array.isArray(parsed.factions) ? parsed.factions : []
    const split: FactionRepRecord[] = []
    for (const row of loaded) {
      const faction = normalizeFaction(
        canonicalize(String(row?.faction ?? '')) || String(row?.faction ?? ''),
      )
      if (!faction) continue
      const history = Array.isArray(row.history)
        ? row.history
            .map((scan) => readScan(scan, faction, String(row.track ?? '')))
            .filter((scan): scan is FactionRepScan => scan !== null)
            .slice(-HISTORY_LIMIT)
        : []
      const groups = new Map<string, FactionRepScan[]>()
      if (history.length) {
        for (const scan of history) {
          const key = recordKey(faction, scan.track)
          groups.set(key, [...(groups.get(key) ?? []), scan])
        }
      } else {
        const track = normalizeTrack(String(row.track ?? ''), String(row.rank ?? ''))
        groups.set(recordKey(faction, track), [])
      }
      for (const scans of groups.values()) {
        const ordered = [...scans].sort((a, b) => a.at - b.at).slice(-HISTORY_LIMIT)
        const latest = ordered.at(-1)
        split.push({
          faction,
          track: latest?.track || normalizeTrack(String(row.track ?? ''), String(row.rank ?? '')),
          standing: latest?.standing || String(row.standing ?? ''),
          rank: latest?.rank || String(row.rank ?? ''),
          nextRank:
            latest?.nextRank ||
            String(row.nextRank ?? '') ||
            nextRepRank(
              latest?.track || normalizeTrack(String(row.track ?? ''), String(row.rank ?? '')),
              latest?.rank || String(row.rank ?? ''),
            ),
          progress: latest ? latest.progress : clampProgress(Number(row.progress)),
          updatedAt: latest?.at || Number(row.updatedAt) || 0,
          history: ordered,
          logo: readLogo(row.logo) || latest?.logo || '',
        })
      }
    }
    const merged = new Map<string, FactionRepRecord>()
    for (const row of split) {
      const key = recordKey(row.faction, row.track)
      const prev = merged.get(key)
      if (!prev) {
        merged.set(key, row)
        continue
      }
      const newer = row.updatedAt >= prev.updatedAt ? row : prev
      const older = newer === row ? prev : row
      merged.set(key, {
        ...newer,
        logo: newer.logo || older.logo,
        history: [...older.history, ...newer.history]
          .sort((a, b) => a.at - b.at)
          .slice(-HISTORY_LIMIT),
      })
    }
    const factions = [...merged.values()]
    const logos = new Map<string, string>()
    for (const row of factions) {
      if (row.logo) logos.set(factionKey(row.faction), row.logo)
    }
    return {
      factions: sortFactionReps(
        factions.map((row) => ({ ...row, logo: row.logo || logos.get(factionKey(row.faction)) || '' })),
        'name',
      ),
      lastScanAt: Number(parsed.lastScanAt) || 0,
      lastMessage: typeof parsed.lastMessage === 'string' ? parsed.lastMessage : '',
      tracked: readTracked(parsed.tracked, canonicalize),
    }
  } catch {
    return { ...EMPTY_REP_STORE, factions: [], tracked: [] }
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
  const track = normalizeTrack(scan.track, scan.rank)
  const nextScan: FactionRepScan = {
    ...scan,
    faction,
    track,
    progress: clampProgress(scan.progress),
  }
  const key = recordKey(faction, track)
  const existing = store.factions.find((row) => recordKey(row.faction, row.track) === key)
  const previousLogo =
    existing?.logo ||
    store.factions.find((row) => factionKey(row.faction) === factionKey(faction))?.logo ||
    ''
  const logo = nextScan.logo || previousLogo
  if (logo) nextScan.logo = logo
  if (!nextScan.nextRank) nextScan.nextRank = nextRepRank(track, nextScan.rank)
  const history = [...(existing?.history ?? []), nextScan].slice(-HISTORY_LIMIT)
  const record: FactionRepRecord = {
    faction: faction || existing?.faction || '',
    track,
    standing: nextScan.standing || existing?.standing || '',
    rank: nextScan.rank || existing?.rank || '',
    nextRank: nextScan.nextRank || nextRepRank(track, nextScan.rank || existing?.rank || ''),
    progress: nextScan.progress,
    updatedAt: nextScan.at,
    history,
    logo,
  }
  const others = store.factions
    .filter((row) => recordKey(row.faction, row.track) !== key)
    .map((row) =>
      factionKey(row.faction) === factionKey(faction) && logo ? { ...row, logo } : row,
    )
  const next = {
    factions: sortFactionReps([record, ...others], 'name'),
    lastScanAt: nextScan.at,
    lastMessage: message,
    tracked: store.tracked ?? [],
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

/** 1-based place on the track ladder. Applicant and Trainee are rank 1. */
export function repRankNumber(track: string, rank: string): number {
  const key = rank.replace(/\s+/g, ' ').trim().toLowerCase()
  if (!key) return 0
  const index = ranksForTrack(track, rank).findIndex((name) => name.toLowerCase() === key)
  return index >= 0 ? index + 1 : 0
}

export function formatRepRank(track: string, rank: string): string {
  const name = rank || 'Rank unread'
  const number = repRankNumber(track, rank)
  return number ? `Rank ${number} · ${name}` : name
}

/** Next rank on this track, or empty when the current rank is the top. */
export function nextRepRank(track: string, rank: string, hint = ''): string {
  const key = rank.replace(/\s+/g, ' ').trim().toLowerCase()
  if (!key) return ''
  const ladder = ranksForTrack(track, hint || rank)
  const index = ladder.findIndex((name) => name.toLowerCase() === key)
  if (index < 0 || index >= ladder.length - 1) return ''
  return ladder[index + 1]
}

export function formatRepNext(track: string, rank: string, progress: number, nextRank = ''): string {
  const next = nextRank || nextRepRank(track, rank)
  const pct = formatRepProgress(progress)
  if (!next) return rank ? `${pct} · highest rank` : pct
  return `${pct} to ${next}`
}

/** Colour shifts from red through yellow to green as the rank and bar rise. */
export function repProgressColor(track: string, rank: string, progress: number): string {
  const steps = Math.max(1, ranksForTrack(track, rank).length)
  const number = repRankNumber(track, rank)
  const climbed = number > 0 ? number - 1 : 0
  const t = Math.min(1, Math.max(0, (climbed + clampProgress(progress)) / steps))
  const hue = Math.round(t * 120)
  const light = Math.round(50 + t * 6)
  return `hsl(${hue} 78% ${light}%)`
}

export function factionStanding(tracks: FactionRepRecord[]): string {
  return [...tracks].sort((a, b) => b.updatedAt - a.updatedAt).find((row) => row.standing)?.standing ?? ''
}

export function factionLogo(tracks: FactionRepRecord[]): string {
  return tracks.find((row) => row.logo)?.logo ?? ''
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
