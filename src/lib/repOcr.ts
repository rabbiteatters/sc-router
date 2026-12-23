/**
 * Reputation & Career OCR — detect the mobiGlas Rep page, read the open
 * faction, and measure rank-bar fill for progression.
 */
import { createWorker, PSM } from 'tesseract.js'
import { COURIER_RANKS, parseCourierRank } from './haulTypes'
import { getLanguagePack, packOcrLanguages } from './languagePack'
import { listScmdbGivers } from './scmdbDemo'
import type { OcrProgress } from './ocr'

export interface RankBar {
  x: number
  y: number
  w: number
  h: number
  fill: number
  selected: boolean
}

export interface FactionRepReading {
  isRepPage: boolean
  faction: string
  /** Career track on this page, such as Standing or Hauling. */
  track: string
  standing: string
  rank: string
  progress: number
  ranks: string[]
  bars: RankBar[]
  text: string
}

const HEADER_CROP = { x: 0.32, y: 0.09, w: 0.52, h: 0.18 }
const FACTION_CROP = { x: 0.36, y: 0.175, w: 0.42, h: 0.05 }
const STANDING_CROP = { x: 0.36, y: 0.215, w: 0.18, h: 0.035 }
const TRACK_CROP = { x: 0.34, y: 0.245, w: 0.32, h: 0.06 }
const RANK_CROP = { x: 0.33, y: 0.2, w: 0.56, h: 0.56 }
const KNOWN_FACTIONS = [
  'Adagio Holdings',
  'Bit Zeros',
  'Bounty Hunters Guild',
  'Citizens For Prosperity',
  'Covalex',
  'Covalex Independent Contractors',
  'Dead Saints',
  'Eckhart Security',
  'FTL Courier',
  'Foxwell Enforcement',
  'Headhunters',
  'Hockrow Agency',
  'Intersec Defense Solutions',
  'Interstellar Transport Guild',
  'Ling Family Hauling',
  'Mercenary Guild',
  'Northrock Service Group',
  'Recco Battaglia',
  'Red Wind Linehaul',
  'Rough & Ready',
  'Shubin Interstellar',
  'United Wayfarers Club',
  'Vaughn',
]

const STANDING_WORDS = [
  'Neutral',
  'Friendly',
  'Cordial',
  'Allied',
  'Ally',
  'Trusted',
  'Ambivalent',
  'Unfriendly',
  'Hostile',
]

/** Track titles shown above the rank cards. Longest names first. */
export const REP_TRACKS = [
  'Bounty Hunting',
  'Standing',
  'Hauling',
  'Security',
  'Courier',
] as const

const HAULING_RANKS_LOW = [
  'Trainee',
  'Rookie',
  'Junior',
  'Member',
  'Experienced',
  'Senior',
  'Master',
]

const SECURITY_RANKS_LOW = [
  'Applicant',
  'Security Trainee',
  'Jr. Security Contractor',
  'Security Contractor',
  'Sr. Security Contractor',
  'Lead Security Contractor',
  'Elite Security Contractor',
]

const BOUNTY_RANKS_LOW = [
  'Applicant',
  'Probationary Guild Member',
  'Junior Guild Member',
  'Guild Member',
  'Senior Guild Member',
  'Veteran Guild Member',
  'Guild Steward',
  'Tracker Trainee',
  'Associate Tracker',
  'Tracker',
  'Advanced Tracker',
  'Senior Tracker',
  'Master Tracker',
]

const EXTRA_RANKS = [
  ...HAULING_RANKS_LOW,
  ...SECURITY_RANKS_LOW,
  ...BOUNTY_RANKS_LOW,
]

const COURIER_RANKS_LOW = [...COURIER_RANKS].reverse()

function isRankGreen(r: number, g: number, b: number): boolean {
  return g > 125 && g > r + 28 && g > b + 8 && g - Math.min(r, b) > 24
}

function drawSource(
  source: ImageBitmap,
  canvas: HTMLCanvasElement,
): CanvasRenderingContext2D {
  canvas.width = source.width
  canvas.height = source.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.drawImage(source, 0, 0)
  return ctx
}

/** Thin green rank bars on the standing cards, in reading order. */
export function findRankBars(image: ImageData): RankBar[] {
  const { width, height, data } = image
  const x0 = Math.floor(width * 0.32)
  const x1 = Math.floor(width * 0.92)
  const y0 = Math.floor(height * 0.22)
  const y1 = Math.floor(height * 0.82)
  const minBar = Math.max(36, Math.round(width * 0.035))
  const maxBar = Math.round(width * 0.12)
  const maxBarH = Math.max(4, Math.round(height * 0.012))

  type Run = { x: number; y: number; w: number }
  const runs: Run[] = []
  for (let y = y0; y < y1; y++) {
    let start = -1
    for (let x = x0; x <= x1; x++) {
      const i = (y * width + x) * 4
      const green = x < x1 && isRankGreen(data[i], data[i + 1], data[i + 2])
      if (green && start < 0) start = x
      if (!green && start >= 0) {
        const w = x - start
        if (w >= minBar && w <= maxBar) runs.push({ x: start, y, w })
        start = -1
      }
    }
  }

  const bands: { y: number; h: number; runs: Run[] }[] = []
  for (const run of runs) {
    const band = bands.find((b) => run.y <= b.y + b.h + 1 && run.y >= b.y - 1)
    if (band) {
      band.h = Math.max(band.h, run.y - band.y + 1)
      band.runs.push(run)
    } else {
      bands.push({ y: run.y, h: 1, runs: [run] })
    }
  }

  const bars: RankBar[] = []
  const minBarH = Math.max(4, Math.round(height * 0.004))
  for (const band of bands) {
    if (band.h > maxBarH || band.h < minBarH) continue
    const merged: { x: number; w: number; y: number }[] = []
    const sorted = [...band.runs].sort((a, b) => a.x - b.x)
    for (const run of sorted) {
      const hit = merged.find(
        (m) => Math.abs(m.x - run.x) <= 8 || (run.x >= m.x && run.x <= m.x + m.w + 6),
      )
      if (hit) {
        const end = Math.max(hit.x + hit.w, run.x + run.w)
        hit.x = Math.min(hit.x, run.x)
        hit.w = end - hit.x
      } else {
        merged.push({ x: run.x, w: run.w, y: band.y })
      }
    }
    if (merged.length < 1) continue
    const full = Math.max(...merged.map((m) => m.w))
    if (full < minBar) continue
    for (const m of merged) {
      bars.push({
        x: m.x,
        y: band.y,
        w: full,
        h: band.h,
        fill: Math.min(1, m.w / full),
        selected: false,
      })
    }
  }

  bars.sort((a, b) => a.y - b.y || a.x - b.x)

  // Card frames are wider than the rank bars; keep the common bar width.
  if (bars.length >= 2) {
    const widths = bars.map((bar) => bar.w).sort((a, b) => a - b)
    const mid = widths[Math.floor(widths.length / 2)]
    for (let i = bars.length - 1; i >= 0; i--) {
      if (Math.abs(bars[i].w - mid) > mid * 0.28) bars.splice(i, 1)
    }
  }

  // A lone bar has no completed sibling to define full width, so use the usual card bar width.
  if (bars.length === 1) {
    const expected = Math.max(bars[0].w, Math.round(width * 0.067))
    bars[0].fill = Math.min(1, bars[0].w / expected)
    bars[0].w = expected
  }

  // Selected card has a bright green frame around the current rank.
  for (const bar of bars) {
    const left = Math.max(0, bar.x - Math.round(width * 0.03))
    const right = Math.min(width - 1, bar.x + bar.w + Math.round(width * 0.03))
    const top = Math.max(0, bar.y - Math.round(height * 0.14))
    let edge = 0
    for (let y = top; y < bar.y; y++) {
      for (const x of [left, left + 1, right, right - 1]) {
        const i = (y * width + x) * 4
        if (isRankGreen(data[i], data[i + 1], data[i + 2])) edge += 1
      }
    }
    bar.selected = edge > height * 0.04
  }

  return bars
}

export function looksLikeRepPage(bars: RankBar[], text = ''): boolean {
  const labeled =
    (/\bcareer\b/i.test(text) || /\bdossier\b/i.test(text)) &&
    (/\bstanding\b/i.test(text) ||
      /\bhauling\b/i.test(text) ||
      /\bsecurity\b/i.test(text) ||
      /\bbounty hunting\b/i.test(text) ||
      /\brep\b/i.test(text))
  // A faction can show only the current rank bar, so one bar is enough to inspect the page.
  return bars.length >= 1 || labeled
}

function currentBar(bars: RankBar[]): RankBar | null {
  if (!bars.length) return null
  const selected = bars.find((bar) => bar.selected)
  if (selected) return selected
  const partial = [...bars].reverse().find((bar) => bar.fill > 0.04 && bar.fill < 0.97)
  if (partial) return partial
  return [...bars].reverse().find((bar) => bar.fill >= 0.97) ?? bars[0]
}

function cleanLine(text: string): string {
  return text.replace(/[^A-Za-z0-9 .,&'-]/g, ' ').replace(/\s+/g, ' ').trim()
}

function titleCaseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b([a-z])/g, (ch) => ch.toUpperCase())
    .replace(/\bA\.?i\b/g, 'AI')
}

function factionKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function canonicalFactionName(name: string): string {
  const raw = titleCaseName(cleanLine(name))
  const key = factionKey(raw)
  if (!key) return ''
  const catalog = [...new Set([...KNOWN_FACTIONS, ...listScmdbGivers()])]
  let best = ''
  let bestScore = 0
  for (const known of catalog) {
    const knownKey = factionKey(known)
    if (!knownKey) continue
    if (knownKey === key) return known
    if (knownKey.startsWith(key) || key.startsWith(knownKey)) {
      const score = Math.min(knownKey.length, key.length)
      if (score > bestScore) {
        best = known
        bestScore = score
      }
    }
  }
  return bestScore >= 8 ? best : raw
}

function parseFactionName(text: string): string {
  const lines = text
    .split(/\n/)
    .map(cleanLine)
    .filter((line) => line.length >= 3)
  const skip = /^(career|dossier|standing|search|neutral|friendly|rep)$/i
  const named = lines.find((line) => !skip.test(line) && /[A-Za-z]{3,}/.test(line))
  return named ? canonicalFactionName(named) : ''
}

function parseStanding(text: string): string {
  const lower = text.toLowerCase()
  return STANDING_WORDS.find((word) => lower.includes(word.toLowerCase())) ?? ''
}

export function parseRepTrack(text: string): string {
  const hay = text.replace(/\s+/g, ' ').toLowerCase()
  return REP_TRACKS.find((track) => hay.includes(track.toLowerCase())) ?? ''
}

export function inferRepTrack(rank: string, ranks: string[] = [], text = ''): string {
  const labeled = parseRepTrack(text)
  if (labeled) return labeled
  const names = [rank, ...ranks].map((name) => name.toLowerCase())
  if (names.some((name) => name.includes('security'))) return 'Security'
  if (names.some((name) => name.includes('guild') || name.includes('tracker') || name.includes('steward'))) {
    return 'Bounty Hunting'
  }
  if (names.some((name) => HAULING_RANKS_LOW.some((rankName) => name === rankName.toLowerCase()))) {
    return 'Hauling'
  }
  if (names.some((name) => COURIER_RANKS_LOW.some((rankName) => name === rankName.toLowerCase()))) {
    return 'Standing'
  }
  return ''
}

function ranksForTrack(track: string): string[] {
  if (track === 'Hauling') return HAULING_RANKS_LOW
  if (track === 'Security') return SECURITY_RANKS_LOW
  if (track === 'Bounty Hunting') return BOUNTY_RANKS_LOW
  return COURIER_RANKS_LOW
}

function parseRanks(text: string): string[] {
  const hay = text.replace(/\n/g, ' ').toLowerCase()
  const names = [
    'Elite Security Contractor',
    'Lead Security Contractor',
    'Sr. Security Contractor',
    'Jr. Security Contractor',
    'Security Contractor',
    'Security Trainee',
    'Probationary Guild Member',
    'Veteran Guild Member',
    'Senior Guild Member',
    'Junior Guild Member',
    'Guild Steward',
    'Guild Member',
    'Associate Tracker',
    'Advanced Tracker',
    'Senior Tracker',
    'Master Tracker',
    'Tracker Trainee',
    'Elite Contractor',
    'Head Contractor',
    'Veteran Contractor',
    'Sr. Contractor',
    'Jr. Contractor',
    'Contractor',
    'Applicant',
    'Tracker',
    ...EXTRA_RANKS,
  ].sort((a, b) => b.length - a.length)
  const taken: Array<[number, number]> = []
  const hits: Array<{ name: string; index: number }> = []
  for (const name of names) {
    const pattern = name.toLowerCase().replace(/[.]/g, '\\.?').replace(/\s+/g, '\\s*')
    const re = new RegExp(pattern, 'g')
    let match: RegExpExecArray | null
    while ((match = re.exec(hay))) {
      const start = match.index
      const end = start + match[0].length
      if (taken.some(([a, b]) => start < b && end > a)) continue
      taken.push([start, end])
      hits.push({ name, index: start })
    }
  }
  hits.sort((a, b) => a.index - b.index)
  const found = hits.map((hit) => hit.name)
  if (!found.length) {
    const one = parseCourierRank(text)
    if (one) found.push(one)
  }
  return found
}

async function cropForOcr(
  source: ImageBitmap,
  rect: { x: number; y: number; w: number; h: number },
): Promise<Blob> {
  const sx = Math.floor(rect.x * source.width)
  const sy = Math.floor(rect.y * source.height)
  const sw = Math.max(1, Math.floor(rect.w * source.width))
  const sh = Math.max(1, Math.floor(rect.h * source.height))
  const scale = Math.max(2, 900 / Math.min(sw, sh))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(sw * scale)
  canvas.height = Math.round(sh * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
    const ink = y > 118 ? 0 : 255
    d[i] = d[i + 1] = d[i + 2] = ink
  }
  ctx.putImageData(img, 0, 0)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Crop failed'))), 'image/png')
  })
  return blob
}

export async function readFactionRepImage(
  file: File | Blob,
  onProgress?: (p: OcrProgress) => void,
): Promise<FactionRepReading> {
  onProgress?.({ status: 'Checking for the Rep page…', progress: 0.05 })
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  const ctx = drawSource(bitmap, canvas)
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const bars = findRankBars(pixels)
  const likelyRep = bars.length >= 1

  if (!likelyRep) {
    bitmap.close()
    return {
      isRepPage: false,
      faction: '',
      track: '',
      standing: '',
      rank: '',
      progress: 0,
      ranks: [],
      bars,
      text: '',
    }
  }

  onProgress?.({ status: 'Reading faction reputation…', progress: 0.15 })
  const worker = await createWorker(packOcrLanguages(getLanguagePack()), 1, {
    logger: (m) => {
      if (typeof m.progress === 'number') {
        onProgress?.({
          status: 'Reading faction reputation…',
          progress: 0.15 + m.progress * 0.75,
        })
      }
    },
  })

  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK })
    const header = await cropForOcr(bitmap, HEADER_CROP)
    const factionCrop = await cropForOcr(bitmap, FACTION_CROP)
    const standingCrop = await cropForOcr(bitmap, STANDING_CROP)
    const trackCrop = await cropForOcr(bitmap, TRACK_CROP)
    const rankCrop = await cropForOcr(bitmap, RANK_CROP)
    const headerText = ((await worker.recognize(header)).data.text ?? '').trim()
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
    const factionText = ((await worker.recognize(factionCrop)).data.text ?? '').trim()
    const standingText = ((await worker.recognize(standingCrop)).data.text ?? '').trim()
    const trackText = ((await worker.recognize(trackCrop)).data.text ?? '').trim()
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
    const rankText = ((await worker.recognize(rankCrop)).data.text ?? '').trim()
    const text = [headerText, factionText, standingText, trackText, rankText].filter(Boolean).join('\n')
    const ranks = parseRanks(rankText || headerText)
    const bar = currentBar(bars)
    const rankIndex = bar ? bars.indexOf(bar) : -1
    const track =
      parseRepTrack(trackText) ||
      parseRepTrack(rankText) ||
      parseRepTrack(headerText) ||
      inferRepTrack('', ranks, '')
    const ladder = ranksForTrack(track)
    const rank =
      (ranks.length === bars.length && rankIndex >= 0 ? ranks[rankIndex] : undefined) ||
      (rankIndex >= 0 ? ladder[rankIndex] : undefined) ||
      (rankIndex >= 0 ? ranks[rankIndex] : undefined) ||
      parseCourierRank(rankText) ||
      ''
    const faction =
      canonicalFactionName(parseFactionName(factionText) || parseFactionName(headerText))
    const standing =
      parseStanding(standingText) || parseStanding(headerText) || parseStanding(factionText)
    const resolvedTrack = track || inferRepTrack(rank, ranks, text)
    const isRepPage =
      looksLikeRepPage(bars, text) && Boolean(faction || ranks.length || resolvedTrack)
    onProgress?.({ status: 'Reputation read', progress: 1 })
    return {
      isRepPage,
      faction,
      track: resolvedTrack,
      standing,
      rank,
      progress: bar?.fill ?? 0,
      ranks,
      bars,
      text,
    }
  } finally {
    await worker.terminate()
    bitmap.close()
  }
}

export function summarizeRepReading(reading: FactionRepReading): string {
  if (!reading.isRepPage) return 'Not a Reputation & Career screenshot'
  const pct = `${Math.round(reading.progress * 100)}%`
  const faction = reading.faction || 'Unknown faction'
  const track = reading.track ? ` · ${reading.track}` : ''
  const rank = reading.rank || 'rank unread'
  const standing = reading.standing ? ` · ${reading.standing}` : ''
  return `${faction}${track}${standing} · ${rank} · ${pct}`
}

export function imageLooksLikeRepPage(file: File | Blob): Promise<boolean> {
  return createImageBitmap(file).then((bitmap) => {
    const canvas = document.createElement('canvas')
    const ctx = drawSource(bitmap, canvas)
    const bars = findRankBars(ctx.getImageData(0, 0, canvas.width, canvas.height))
    bitmap.close()
    return looksLikeRepPage(bars)
  })
}
