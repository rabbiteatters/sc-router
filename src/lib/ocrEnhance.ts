function cleanGiverName(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/^[:\-–—]\s*/, '')
    .replace(/\s+(reward|auec|collect|deliver).*$/i, '')
    .trim()
    .slice(0, 60)
}

/**
 * Giver / org name. Never treats objective “Collect X from Y” as the giver.
 * Region crop: use the crop text itself when it looks like a name.
 */
export function parseGiverName(
  raw: string,
  opts: { regionCrop?: boolean } = {},
): string | undefined {
  const text = raw.replace(/\u00A0/g, ' ').trim()
  if (!text) return undefined

  // Explicit labels only — do NOT match bare “from” (objectives use that)
  const labeled = text.match(
    /(?:giver|offered\s+by|posted\s+by|contractor|organization|faction)[:\s]+([^\n|;]+)/i,
  )
  if (labeled) {
    const name = cleanGiverName(labeled[1])
    if (name) return name
  }

  if (!opts.regionCrop) return undefined

  // Giver crop is usually just the org/NPC name on one or two lines
  const line = text
    .split(/\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 1)
  if (!line) return undefined
  if (
    /^(collect|deliver|take|transport|reward|auec|mission|pick\s*up|drop\s*off)\b/i.test(line) ||
    /\bfrom\b/i.test(line) ||
    /\bto\s+[A-Za-z]/i.test(line) ||
    /\|/.test(line)
  ) {
    return undefined
  }
  const name = cleanGiverName(line)
  return name.length >= 2 ? name : undefined
}

/** Lines that start the briefing rather than continue a wrapped title. */
const BRIEFING_LINE =
  /^(?:for immediate|available|contract details|\*\*|hi\b|hey\b|hello\b|happy\b|pickup|drop\s*off|threat|travel|recommended)/i

/** Range tag above the title (“◇ Local”); its icon reads as a stray glyph. */
const DISTANCE_LABEL = /^(?:\S{1,2}\s+)?(?:local|planetary|stellar|interstellar)$/i

/**
 * Contract title as shown in the header, e.g. “COURIER NEEDED (MULTI-TO-3) – EXP: E”.
 * Joins one wrapped line; stops at the briefing.
 */
export function reconstructPackageTitle(raw: string): string | undefined {
  const lines = raw
    .replace(/\r/g, '\n')
    .split(/\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => /[A-Za-z]{3}/.test(l) && !DISTANCE_LABEL.test(l))
  if (!lines.length) return undefined
  const kept = [lines[0]]
  const next = lines[1]
  if (
    next &&
    !BRIEFING_LINE.test(next) &&
    next.length <= 40 &&
    !/[.!?]$/.test(lines[0]) &&
    /[-–(:]$|\b(?:at|to|in|of|for)$/i.test(lines[0])
  ) {
    kept.push(next)
  }
  return kept
    .join(' ')
    .replace(/\s+[|·]\s*$/, '')
    .replace(/\bT0\b/g, 'TO')
    .slice(0, 120)
}

/** Drop package / progress digits so a full-image reward parse doesn’t grab them. */
function scrubNonRewardNoise(raw: string): string {
  return raw
    .replace(/\u00A0/g, ' ')
    .replace(/\b\d+\s*\/\s*\d+\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*scu\b/gi, ' ')
}

/** Courier payouts sit well below cargo hauls. */
const REWARD_MIN = 5_000
const REWARD_TYPICAL_MIN = 10_000
const REWARD_MAX = 5_000_000

/**
 * aUEC from reward crop.
 * Handles icon→“7” prefix (“7 48,250”); never loses that to a smaller full-image amount.
 */
export function parseRewardAmount(raw: string): number | undefined {
  if (!raw || !/\d/.test(raw)) return undefined

  let text = raw.replace(/\u00A0/g, ' ').replace(/[，、٫ʼ'`´]/g, ',')

  // 1) Strip heading-icon digit BEFORE normalizing spaces
  //    “7 48,250” → “48,250”  (must not become “7,48” first)
  text = text.replace(/\b\d\s+(?=\d{1,3}[,.\s]\d{3}\b)/g, '')
  text = text.replace(/\b\d,(?=\d{3},\d{3}\b)/g, '')

  // 2) Normalize thousands separators
  text = text
    .replace(/\b(\d{1,3})\.(\d{3})\b/g, '$1,$2')
    .replace(/\b(\d{1,3})\s+(\d{3})\b/g, '$1,$2')

  const nums: number[] = []
  const add = (n: number) => {
    if (Number.isFinite(n) && n >= 1_000 && n <= 50_000_000) nums.push(n)
  }

  for (const m of text.matchAll(/\b(\d{1,3}),(\d{3})\b/g)) {
    add(Number(m[1] + m[2]))
  }
  for (const m of text.matchAll(/\b(\d{1,3}),(\d{3}),(\d{3})\b/g)) {
    add(Number(m[1] + m[2] + m[3]))
  }
  for (const m of text.matchAll(/\b(\d{4,}),(\d{3})\b/g)) {
    add(Number(m[1].slice(-3) + m[2]))
  }
  for (const m of text.matchAll(/\b(\d{5,7})\b/g)) {
    add(Number(m[1]))
  }

  // Explicit: optional icon digit + amount with any separator
  const spaced = raw
    .replace(/\u00A0/g, ' ')
    .match(/\b\d?\s*(\d{1,3})[,.\s](\d{3})\b/)
  if (spaced) add(Number(spaced[1] + spaced[2]))

  if (!nums.length) return undefined
  const typical = nums.filter((n) => n >= REWARD_TYPICAL_MIN && n <= REWARD_MAX)
  return Math.max(...(typical.length ? typical : nums))
}

/** Digit string of the parsed reward (for 8↔9 pass voting). */
function rewardDigitKey(raw: string): string | undefined {
  const n = parseRewardAmount(raw)
  return n != null ? String(n) : undefined
}

function onlyEightNineDiff(a: string, b: string): boolean {
  if (a.length !== b.length || a === b) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue
    if ((a[i] === '8' && b[i] === '9') || (a[i] === '9' && b[i] === '8')) continue
    return false
  }
  return true
}

/**
 * Pick among OCR passes of the same reward crop.
 * When passes only disagree by 8↔9 (common blur/invert swap), keep the one with more 9s.
 */
export function pickBestRewardText(candidates: string[]): string {
  const useful = candidates.filter((t) => {
    if (!t?.trim()) return false
    const n = parseRewardAmount(t)
    return n != null && n >= REWARD_MIN
  })
  if (!useful.length) return candidates.find((t) => t?.trim())?.trim() ?? ''

  let best = useful[0]
  let bestKey = rewardDigitKey(best)!
  let bestNines = (bestKey.match(/9/g) ?? []).length

  for (let i = 1; i < useful.length; i++) {
    const text = useful[i]
    const key = rewardDigitKey(text)
    if (!key) continue
    const nines = (key.match(/9/g) ?? []).length
    if (onlyEightNineDiff(bestKey, key) && nines > bestNines) {
      best = text
      bestKey = key
      bestNines = nines
    }
    // Otherwise keep first useful (pass order: plain sharp → plain smooth → ink)
  }
  return best
}

/**
 * Full-image / loose fallback when reward crop is empty or icon-only.
 * Contract UI often shows the payout with no “aUEC” label — use courier-sized amounts.
 */
export function parseRewardAmountFromFull(raw: string): number | undefined {
  if (!raw || !/\d/.test(raw)) return undefined

  const scrubbed = scrubNonRewardNoise(raw)

  const labeled: number[] = []
  for (const m of scrubbed.matchAll(/([\d,.\s]{3,20})\s*a\s*u\s*e\s*[cg]/gi)) {
    const n = parseRewardAmount(m[1])
    if (n != null) labeled.push(n)
  }
  const labeledTypical = labeled.filter((n) => n >= REWARD_TYPICAL_MIN && n <= REWARD_MAX)
  if (labeledTypical.length) return Math.max(...labeledTypical)

  const page = parseRewardAmount(scrubbed)
  if (page != null && page >= REWARD_TYPICAL_MIN && page <= REWARD_MAX) return page
  if (labeled.length) return Math.max(...labeled)
  return page != null && page >= REWARD_MIN ? page : undefined
}
