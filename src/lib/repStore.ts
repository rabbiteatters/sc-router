import { captureTime } from './gameScreenshots'
import { inferRepTrack, REP_TRACKS } from './repOcr'
import { CONTRACTOR_RANK_NAMES, rankIndexOf, repLadder } from './repRanks'

export interface FactionRepScan {
  /** When the screenshot was taken. */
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
  /** Capture time of the newest screenshot, even when it showed no change. */
  updatedAt: number
  /** Scans that changed something, oldest first. */
  history: FactionRepScan[]
  logo?: string
}

export interface FactionRepStore {
  factions: FactionRepRecord[]
  lastScanAt: number
  lastFaction: string
  lastMessage: string
  /** Faction and guild names kept at the top of the list. */
  tracked: string[]
}

export type FactionRepSort = 'name' | 'recent'

const KEY = 'sc-packages-faction-reps-v1'
export const HISTORY_LIMIT = 30
/** One pixel of the bar is about 0.6%, so smaller moves are reading noise. */
const PROGRESS_NOISE = 0.01

export const EMPTY_REP_STORE: FactionRepStore = {
  factions: [],
  lastScanAt: 0,
  lastFaction: '',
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
    const faction = normalizeFaction(canonicalize(String(item ?? '')))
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

function sameReading(a: FactionRepScan, b: FactionRepScan): boolean {
  return (
    a.rank === b.rank &&
    a.standing === b.standing &&
    Math.abs(a.progress - b.progress) < PROGRESS_NOISE
  )
}

/** Time order, without scans that repeat the reading before them. */
function tidyHistory(scans: FactionRepScan[]): FactionRepScan[] {
  const kept: FactionRepScan[] = []
  for (const scan of [...scans].sort((a, b) => a.at - b.at)) {
    const before = kept.at(-1)
    if (!before || !sameReading(before, scan)) kept.push(scan)
  }
  return kept.slice(-HISTORY_LIMIT)
}

/** Older scans named every ladder's ranks after the contractor ladder. */
function repairRank(faction: string, track: string, rank: string): string {
  const ladder = repLadder(track, faction, rank)
  if (!rank || rankIndexOf(ladder, rank) >= 0) return rank
  return ladder[CONTRACTOR_RANK_NAMES.indexOf(rank)]?.name ?? rank
}

function readScan(
  scan: Partial<FactionRepScan>,
  faction: string,
  fallbackTrack: string,
): FactionRepScan | null {
  const savedAt = Number(scan.at) || 0
  if (savedAt <= 0) return null
  const at = captureTime(String(scan.screenshot ?? ''), savedAt)
  const track = normalizeTrack(String(scan.track ?? fallbackTrack), String(scan.rank ?? ''))
  const rank = repairRank(faction, track, String(scan.rank ?? ''))
  const next: FactionRepScan = {
    at,
    faction,
    track,
    standing: String(scan.standing ?? ''),
    rank,
    progress: clampProgress(Number(scan.progress)),
  }
  const nextRank = nextRepRank(next)
  if (nextRank) next.nextRank = nextRank
  if (typeof scan.screenshot === 'string') next.screenshot = scan.screenshot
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
      const faction = normalizeFaction(canonicalize(String(row?.faction ?? '')))
      if (!faction) continue
      const history = Array.isArray(row.history)
        ? row.history
            .map((scan) => readScan(scan, faction, String(row.track ?? '')))
            .filter((scan): scan is FactionRepScan => scan !== null)
        : []
      const savedLogo =
        readLogo(row.logo) ||
        (Array.isArray(row.history) ? row.history : [])
          .map((scan) => readLogo(scan?.logo))
          .findLast(Boolean) ||
        ''
      // Rows saved before capture times were used carry the time they were scanned.
      const savedLast = Array.isArray(row.history)
        ? Math.max(0, ...row.history.map((scan) => Number(scan?.at) || 0))
        : 0
      const checkedAt = Number(row.updatedAt) > savedLast ? Number(row.updatedAt) : 0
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
        const newest = [...scans].sort((a, b) => a.at - b.at).at(-1)
        const track =
          newest?.track || normalizeTrack(String(row.track ?? ''), String(row.rank ?? ''))
        const rank = newest?.rank || repairRank(faction, track, String(row.rank ?? ''))
        split.push({
          faction,
          track,
          standing: newest?.standing || String(row.standing ?? ''),
          rank,
          nextRank: nextRepRank({ faction, track, rank }),
          // The saved row can be newer than its last recorded change.
          progress: clampProgress(
            Number(groups.size === 1 || !newest ? row.progress : newest.progress),
          ),
          updatedAt: Math.max(newest?.at ?? 0, checkedAt),
          history: tidyHistory(scans),
          logo: savedLogo,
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
        history: tidyHistory([...older.history, ...newer.history]),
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
      lastFaction: normalizeFaction(canonicalize(String(parsed.lastFaction ?? ''))),
      lastMessage: typeof parsed.lastMessage === 'string' ? parsed.lastMessage : '',
      tracked: readTracked(parsed.tracked, canonicalize),
    }
  } catch {
    return { ...EMPTY_REP_STORE, factions: [], tracked: [] }
  }
}

export function saveFactionReps(store: FactionRepStore): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(store))
  } catch {
    // Storage is full: the readings matter more than the cropped icons.
    const light = { ...store, factions: store.factions.map((row) => ({ ...row, logo: '' })) }
    try {
      localStorage.setItem(KEY, JSON.stringify(light))
    } catch {
      /* the scan stays on screen until the page closes */
    }
  }
}

/** Add a scan by capture time, so an older screenshot never replaces a newer reading. */
export function recordFactionScan(
  store: FactionRepStore,
  scan: FactionRepScan,
  message: string,
): FactionRepStore {
  const faction = normalizeFaction(scan.faction)
  const track = normalizeTrack(scan.track, scan.rank)
  const key = recordKey(faction, track)
  const existing = store.factions.find((row) => recordKey(row.faction, row.track) === key)
  const logo =
    scan.logo ||
    existing?.logo ||
    store.factions.find((row) => factionKey(row.faction) === factionKey(faction))?.logo ||
    ''
  const nextScan: FactionRepScan = {
    at: scan.at,
    faction,
    track,
    standing: scan.standing || existing?.standing || '',
    rank: scan.rank || existing?.rank || '',
    progress: clampProgress(scan.progress),
  }
  const nextRank = nextRepRank(nextScan) || scan.nextRank
  if (nextRank) nextScan.nextRank = nextRank
  if (scan.screenshot) nextScan.screenshot = scan.screenshot
  const others = (existing?.history ?? []).filter(
    (item) => !nextScan.screenshot || item.screenshot !== nextScan.screenshot || item.at !== nextScan.at,
  )
  const history = tidyHistory([...others, nextScan])
  const record: FactionRepRecord =
    existing && existing.updatedAt > nextScan.at
      ? { ...existing, history, logo }
      : {
          faction,
          track,
          standing: nextScan.standing,
          rank: nextScan.rank,
          nextRank: nextScan.nextRank,
          progress: nextScan.progress,
          updatedAt: nextScan.at,
          history,
          logo,
        }
  const rest = store.factions
    .filter((row) => recordKey(row.faction, row.track) !== key)
    .map((row) =>
      factionKey(row.faction) === factionKey(faction) && logo ? { ...row, logo } : row,
    )
  const next = {
    factions: sortFactionReps([record, ...rest], 'name'),
    lastScanAt: Date.now(),
    lastFaction: faction,
    lastMessage: message,
    tracked: store.tracked ?? [],
  }
  saveFactionReps(next)
  return next
}

type RankRef = Pick<FactionRepScan, 'faction' | 'track' | 'rank'>
type RankReading = RankRef & Pick<FactionRepScan, 'progress'>

export function formatRepProgress(progress: number): string {
  return `${Math.round(clampProgress(progress) * 100)}%`
}

/** 1-based place on the track ladder. Applicant and Trainee are rank 1. */
export function repRankNumber(row: RankRef): number {
  return rankIndexOf(repLadder(row.track, row.faction, row.rank), row.rank) + 1
}

export function formatRepRank(row: RankRef): string {
  const name = row.rank || 'Rank unread'
  const number = repRankNumber(row)
  return number ? `Rank ${number} · ${name}` : name
}

/** Next rank on this track, or empty when the current rank is the top. */
export function nextRepRank(row: RankRef): string {
  const number = repRankNumber(row)
  return number ? (repLadder(row.track, row.faction, row.rank)[number]?.name ?? '') : ''
}

/**
 * Total reputation, worked out from the bar fill between two rank thresholds.
 * Null when the rank is unread. The top rank has no bar to measure, so it
 * returns the threshold itself.
 */
export function estimateRep(row: RankReading): number | null {
  const ladder = repLadder(row.track, row.faction, row.rank)
  const index = rankIndexOf(ladder, row.rank)
  if (index < 0) return null
  const next = ladder[index + 1]
  if (!next) return ladder[index].at
  return Math.round(ladder[index].at + clampProgress(row.progress) * (next.at - ladder[index].at))
}

export function formatRep(value: number): string {
  return value.toLocaleString('en-US')
}

/** Red through yellow to green for a 0–1 position. */
export function repScaleColor(position: number): string {
  const t = clampProgress(position)
  return `hsl(${Math.round(t * 125)} 74% ${Math.round(54 + t * 4)}%)`
}

export function factionStanding(tracks: FactionRepRecord[]): string {
  return [...tracks].sort((a, b) => b.updatedAt - a.updatedAt).find((row) => row.standing)?.standing ?? ''
}

export function factionLogo(tracks: FactionRepRecord[]): string {
  return tracks.find((row) => row.logo)?.logo ?? ''
}

export type RepTrend = 'up' | 'down' | 'same'

export interface RepChange {
  trend: RepTrend
  text: string
}

/** What changed between two scans of the same track. */
export function describeRepChange(
  current: FactionRepScan,
  previous: FactionRepScan | undefined,
): RepChange {
  if (!previous) return { trend: 'same', text: 'First scan' }
  const now = estimateRep(current)
  const before = estimateRep(previous)
  const rep = now === null || before === null ? 0 : now - before
  const signed = rep ? `${rep > 0 ? '+' : '−'}${formatRep(Math.abs(rep))} rep` : ''
  if (previous.rank && current.rank && previous.rank !== current.rank) {
    const up = repRankNumber(current) >= repRankNumber(previous)
    const moved = `Ranked ${up ? 'up' : 'down'} from ${previous.rank}`
    return { trend: up ? 'up' : 'down', text: signed ? `${moved}, ${signed}` : moved }
  }
  const delta = Math.round((current.progress - previous.progress) * 100)
  if (delta) {
    const percent = `${delta > 0 ? '+' : '−'}${Math.abs(delta)}%`
    return { trend: delta > 0 ? 'up' : 'down', text: signed ? `${signed} (${percent})` : percent }
  }
  if (previous.standing && current.standing && previous.standing !== current.standing) {
    return { trend: 'same', text: `Standing changed from ${previous.standing}` }
  }
  return { trend: 'same', text: 'No change' }
}
