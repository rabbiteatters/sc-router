/**
 * Package contract objectives → pickup/drop-off legs (raw place text).
 *
 * In-game each package is a “Deliver X to Y” objective with an indented
 * “Collect X from Z” sub-objective. OCR wraps long lines, so a line that does
 * not start a new objective continues the previous one.
 */

export type PackageLeg = {
  item: string
  count: number
  pickupRaw: string
  dropoffRaw: string
}

export type BriefingHints = {
  pickup?: string
  dropoff?: string
}

type Entry = {
  kind: 'deliver' | 'collect'
  item: string
  count?: number
  place: string
}

/** Verbs with the letter swaps OCR makes on glare (“Daliver”, “Coilect”). */
export const DELIVER_VERB = 'd[aeo][l1|!i][il1|!]v[ae]r'
export const COLLECT_VERB = 'c[o0][l1|!i]{1,2}[ae]ct'

const OBJECTIVE_START = new RegExp(
  `^(?:${DELIVER_VERB}|${COLLECT_VERB}|pick\\s*-?\\s*up|drop\\s*-?\\s*off)\\b`,
  'i',
)
const DELIVER_ENTRY = new RegExp(
  `^(?:${DELIVER_VERB}|drop\\s*-?\\s*off)\\s+(.+?)\\s+(?:to|at)\\s+(.+)$`,
  'i',
)
const COLLECT_ENTRY = new RegExp(
  `^(?:${COLLECT_VERB}|pick\\s*-?\\s*up)\\s+(.+?)\\s+(?:from|at)\\s+(.+)$`,
  'i',
)
const SECTION_HEADER = /^(?:primary|secondary|optional)\s+objectives?|^objectives?$|^details$/i
const LOCATION_HEADER = /^(?:pick\s*-?\s*up|drop\s*-?\s*off)\s+locations?\b/i

const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/[.,;:•©]+$/, '').trim()

/** Strip briefing filler around a place name. */
export function cleanPackagePlace(raw: string): string {
  return tidy(raw)
    .replace(/^(?:the\s+)?(?:marked\s+point\s+at|area\s+surrounding|freight\s+elevator\s+at)\s+/i, '')
    .replace(/^(?:the|a|an)\s+/i, '')
    .replace(/\s+(?:and\s+(?:continue|transport)|in\s+any\s+order|above\s+).*$/i, '')
    .replace(/\s+at\s+the\s+.*$/i, '')
    .trim()
}

/** “0/2 Packages” → { count: 2, item: 'Package' } */
export function normalizePackageItem(raw: string): { item: string; count?: number } {
  let text = tidy(raw).replace(/\b[oO]\s*\/\s*(\d+)/g, '0/$1')
  let count: number | undefined
  const progress = text.match(/^(\d+)\s*\/\s*(\d+)\s+(.*)$/)
  if (progress) {
    count = Number(progress[2])
    text = progress[3]
  } else {
    const lead = text.match(/^(\d+)\s*(?:x\s+)?(.+)$/i)
    if (lead && Number(lead[1]) > 0 && Number(lead[1]) < 100) {
      count = Number(lead[1])
      text = lead[2]
    }
  }
  text = text.replace(/^(?:the|a|an|your)\s+/i, '').trim()
  if (/^(?:packages?|parcels?|boxes|box)$/i.test(text)) text = 'Package'
  return { item: text || 'Package', ...(count && count > 0 ? { count } : {}) }
}

function readEntry(line: string): Entry | null {
  const deliver = line.match(DELIVER_ENTRY)
  if (deliver) {
    const { item, count } = normalizePackageItem(deliver[1])
    return { kind: 'deliver', item, count, place: cleanPackagePlace(deliver[2]) }
  }
  const collect = line.match(COLLECT_ENTRY)
  if (collect) {
    const { item, count } = normalizePackageItem(collect[1])
    return { kind: 'collect', item, count, place: cleanPackagePlace(collect[2]) }
  }
  return null
}

/** Join wrapped OCR lines into whole objectives, in screen order. */
export function splitObjectiveLines(text: string): string[] {
  const out: string[] = []
  for (const rawLine of text.replace(/\r/g, '\n').split('\n')) {
    // Checkbox / bullet glyphs OCR as stray symbols before the verb.
    const line = tidy(
      rawLine
        .replace(/^[^A-Za-z0-9]*(?=[A-Za-z])/, '')
        .replace(/^[A-Za-z0-9]{1,2}\s+(?=(?:d[aeo]l|c[o0]l|pick|drop))/i, ''),
    )
    if (!line) continue
    if (SECTION_HEADER.test(line) || LOCATION_HEADER.test(line)) continue
    if (OBJECTIVE_START.test(line)) out.push(line)
    else if (out.length) out[out.length - 1] += ` ${line}`
  }
  return out
}

/** “PICKUP LOCATION – … marked point at X” / “DROPOFF LOCATIONS – …” from the briefing. */
export function parseBriefingHints(details: string): BriefingHints {
  const text = details.replace(/\r/g, '').replace(/\n\s*\n/g, '\n')
  const pickupBlock =
    text.match(/PICK\s*-?\s*UP\s+LOCATIONS?\s*[-–—:]\s*([\s\S]*?)(?=DROP\s*-?\s*OFF\s+LOCATIONS?|THREAT\s+LEVEL|TRAVEL\s*[-–—:]|$)/i)?.[1] ?? ''
  const dropBlock =
    text.match(/DROP\s*-?\s*OFF\s+LOCATIONS?\s*[-–—:]\s*([\s\S]*?)(?=THREAT\s+LEVEL|TRAVEL\s*[-–—:]|$)/i)?.[1] ?? ''
  // Briefing prose wraps mid-name (“Rayari Cartwright⏎Grove”).
  const pickup = pickupBlock.replace(/\s*\n\s*/g, ' ').match(
    /(?:marked\s+point\s+at|go\s+to|collect\s+(?:\w+\s+){0,3}from)\s+(.+?)(?=\s+and\s|[.]|$)/i,
  )?.[1]
  const dropoff = dropBlock.replace(/\s*\n\s*/g, ' ').match(
    /(?:marked\s+point\s+at|taken\s+to|deliver(?:ed)?\s+to)\s+(.+?)(?=\s+and\s|[.]|$)/i,
  )?.[1]
  // Place names are capitalized; “three different destinations” is prose.
  const asPlace = (raw: string | undefined) => {
    const place = raw ? cleanPackagePlace(raw) : ''
    return /^[A-Z0-9]/.test(place) ? place : undefined
  }
  const hints: BriefingHints = {}
  const p = asPlace(pickup)
  const d = asPlace(dropoff)
  if (p) hints.pickup = p
  if (d) hints.dropoff = d
  return hints
}

/** OCR clipped a repeated place name; a longer copy of the same tail is the real one. */
function repairClippedPlaces(legs: PackageLeg[], key: 'pickupRaw' | 'dropoffRaw') {
  for (const leg of legs) {
    const place = leg[key]
    const words = place.split(/\s+/)
    if (words.length < 2) continue
    const tail = words.slice(-2).join(' ').toLowerCase()
    const fuller = legs.find(
      (other) => other[key].length > place.length && other[key].toLowerCase().endsWith(tail),
    )
    if (fuller) leg[key] = fuller[key]
  }
}

/**
 * Pair each Deliver with its Collect (either order, adjacent), then fall back to
 * the briefing hints or the nearest objective on the other side.
 */
export function parsePackageLegs(objectives: string, hints: BriefingHints = {}): PackageLeg[] {
  const entries = splitObjectiveLines(objectives)
    .map(readEntry)
    .filter((e): e is Entry => e != null && Boolean(e.place))
  if (!entries.length) return []

  const pairedWith = new Map<number, number>()
  for (let i = 0; i < entries.length - 1; i++) {
    if (pairedWith.has(i) || pairedWith.has(i + 1)) continue
    if (entries[i].kind !== entries[i + 1].kind) {
      pairedWith.set(i, i + 1)
      pairedWith.set(i + 1, i)
    }
  }

  const nearest = (from: number, kind: Entry['kind']): Entry | undefined => {
    for (let d = 1; d < entries.length; d++) {
      const before = entries[from - d]
      if (before?.kind === kind) return before
      const after = entries[from + d]
      if (after?.kind === kind) return after
    }
    return undefined
  }

  const hasDeliver = entries.some((e) => e.kind === 'deliver')
  const legs: PackageLeg[] = []
  entries.forEach((entry, i) => {
    const partner = pairedWith.has(i) ? entries[pairedWith.get(i)!] : undefined
    if (entry.kind === 'deliver') {
      const pickupRaw = partner?.place ?? hints.pickup ?? nearest(i, 'collect')?.place ?? ''
      legs.push({
        item: entry.item !== 'Package' ? entry.item : partner?.item ?? entry.item,
        count: entry.count ?? partner?.count ?? 1,
        pickupRaw,
        dropoffRaw: entry.place,
      })
      return
    }
    // A collect only becomes its own leg when nothing on screen delivers it.
    if (partner || hasDeliver) return
    legs.push({
      item: entry.item,
      count: entry.count ?? 1,
      pickupRaw: entry.place,
      dropoffRaw: hints.dropoff ?? '',
    })
  })

  // The explicit briefing is usually clearer than OCR of a repeated objective,
  // unless the objective already reads a longer name.
  const prefer = (read: string, hint?: string) =>
    hint && sameStart(read, hint) && hint.length >= read.length ? hint : read
  for (const leg of legs) {
    leg.pickupRaw = prefer(leg.pickupRaw, hints.pickup)
    leg.dropoffRaw = prefer(leg.dropoffRaw, hints.dropoff)
  }
  repairClippedPlaces(legs, 'pickupRaw')
  repairClippedPlaces(legs, 'dropoffRaw')
  return legs.filter((leg) => leg.pickupRaw && leg.dropoffRaw)
}

function sameStart(a: string, b: string): boolean {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const ka = key(a)
  const kb = key(b)
  return ka.length >= 6 && kb.length >= 6 && ka.slice(0, 8) === kb.slice(0, 8)
}
