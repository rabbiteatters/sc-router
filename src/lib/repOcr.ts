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
  /** Rank the current bar is filling toward. Empty at the top of the ladder. */
  nextRank: string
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
  'Academy of Science',
  'Aciedo Communications',
  'Adagio Holdings',
  'Ambassador Flights',
  'ArcCorp',
  'Bit Zeros',
  'BlacJac',
  'Bounty Hunters Guild',
  'Citizens For Prosperity',
  'Civilian Defense Force',
  'Clovus Darneely',
  'Cornerstone Developments',
  'Covalex',
  'Covalex Independent Contractors',
  'Crusader Industries',
  'Crusader Security',
  'Dead Saints',
  'Dusters',
  'Eckhart Security',
  'FTL Courier',
  'Foxwell Enforcement',
  'GuideStar Taxi',
  'Headhunters',
  'Highpoint Wilderness Specialists',
  'Hockrow Agency',
  'Hurston Dynamics',
  'Hurston Security',
  'Imperial Sports Federation',
  'InterSec Defense Solutions',
  'Interstellar Transport Guild',
  'Klescher Rehabilitation Facilities',
  'Ling Family Hauling',
  'Mercenary Guild',
  'microTech',
  'MT Protection Services',
  'Nine Tails',
  'Northrock Service Group',
  "People's Alliance",
  'Rayari Incorporated',
  'Recco Battaglia',
  'Red Wind Linehaul',
  'Rough & Ready',
  'Ruto',
  'Shattered Blade',
  'Shubin Interstellar',
  'Sidekick Shuttles',
  'Silver Leaf Society',
  'Tar Pits',
  'Tecia "Twitch" Pacheco',
  'The Council',
  'UEE Advocacy',
  'UEE Navy',
  'Unified Distribution Management',
  'United Resource Workers',
  'United Wayfarers Club',
  'Vaughn',
  'Wallace Klim',
  'Wikelo Emporium',
  'Wildstar Racing',
  'XenoThreat',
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

const GUILD_RANKS_LOW = [
  'Applicant',
  'Probationary Guild Member',
  'Junior Guild Member',
  'Guild Member',
  'Senior Guild Member',
  'Veteran Guild Member',
  'Guild Steward',
]

const TRACKER_RANKS_LOW = [
  'Applicant',
  'Tracker Trainee',
  'Associate Tracker',
  'Tracker',
  'Advanced Tracker',
  'Senior Tracker',
  'Master Tracker',
]

const BOUNTY_RANKS_LOW = [...GUILD_RANKS_LOW, ...TRACKER_RANKS_LOW.slice(1)]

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

function alignsWithColumn(x: number, columns: number[]): boolean {
  return columns.some((column) => Math.abs(column - x) <= 20)
}

/** Four rank-card columns. Not Eligible can leave the first column empty. */
function rankColumns(width: number, anchors: number[]): number[] {
  const pitch = Math.round(width * 0.126)
  const fallback = Math.round(width * 0.3854)
  let start = fallback
  if (anchors.length) {
    const anchor = Math.min(...anchors)
    const index = Math.max(0, Math.min(3, Math.round((anchor - fallback) / pitch)))
    start = anchor - index * pitch
  }
  return [0, 1, 2, 3].map((column) => start + column * pitch)
}

function onRankRow(y: number, height: number): boolean {
  const first = y >= height * 0.42 && y <= height * 0.5
  const second = y >= height * 0.64 && y <= height * 0.72
  return first || second
}

function isFramePixel(r: number, g: number, b: number): boolean {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return lum > 150 && g > 140 && b > 130
}

/** Bright top edge of the selected rank card. */
function findSelectedCard(image: ImageData): { left: number; top: number } | null {
  const { width, height, data } = image
  const y0 = Math.floor(height * 0.3)
  const y1 = Math.floor(height * 0.62)
  const x0 = Math.floor(width * 0.34)
  const x1 = Math.floor(width * 0.9)
  const minW = Math.round(width * 0.09)
  const maxW = Math.round(width * 0.13)
  let best: { left: number; top: number; w: number } | null = null
  for (let y = y0; y < y1; y++) {
    let start = -1
    for (let x = x0; x <= x1; x++) {
      const i = (y * width + x) * 4
      const hit = x < x1 && isFramePixel(data[i], data[i + 1], data[i + 2])
      if (hit && start < 0) start = x
      if (!hit && start >= 0) {
        const w = x - start
        if (w >= minW && w <= maxW && (!best || y < best.top)) {
          best = { left: start, top: y, w }
        }
        start = -1
      }
    }
  }
  return best ? { left: best.left, top: best.top } : null
}

function columnIndex(x: number, columns: number[]): number {
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < columns.length; i++) {
    const dist = Math.abs(columns[i] - x)
    if (dist < bestDist) {
      best = i
      bestDist = dist
    }
  }
  return bestDist <= 28 ? best : -1
}

/** Thin green rank bars on the standing cards, in reading order. */
export function findRankBars(image: ImageData): RankBar[] {
  const { width, height, data } = image
  const x0 = Math.floor(width * 0.32)
  const x1 = Math.floor(width * 0.92)
  const y0 = Math.floor(height * 0.36)
  const y1 = Math.floor(height * 0.78)
  const minRun = Math.max(4, Math.round(width * 0.002))
  const maxBar = Math.round(width * 0.09)
  const maxBarH = Math.max(4, Math.round(height * 0.012))
  const minBarH = Math.max(3, Math.round(height * 0.003))
  const expected = Math.round(width * 0.067)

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
        if (w >= minRun && w <= maxBar) runs.push({ x: start, y, w })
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

  type Merged = { x: number; w: number; y: number; h: number }
  const candidates: Merged[] = []
  for (const band of bands) {
    if (band.h > maxBarH || band.h < minBarH) continue
    const merged: Merged[] = []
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
        merged.push({ x: run.x, w: run.w, y: band.y, h: band.h })
      }
    }
    candidates.push(...merged)
  }

  const completed = candidates.filter((bar) => bar.w >= expected * 0.92)
  const fullWidth = completed.length
    ? [...completed.map((bar) => bar.w)].sort((a, b) => a - b)[Math.floor(completed.length / 2)]
    : expected
  const columns = [
    ...rankColumns(
      width,
      completed.map((bar) => bar.x),
    ),
    ...completed.map((bar) => bar.x),
  ]

  const bars: RankBar[] = []
  for (const bar of candidates) {
    if (!onRankRow(bar.y, height) || !alignsWithColumn(bar.x, columns)) continue
    if (bar.w < minRun) continue
    bars.push({
      x: bar.x,
      y: bar.y,
      w: fullWidth,
      h: bar.h,
      fill: Math.min(1, bar.w / fullWidth),
      selected: false,
    })
  }

  bars.sort((a, b) => a.y - b.y || a.x - b.x)

  // A newly reached rank can be selected before its bar has any fill.
  const selectedCard = findSelectedCard(image)
  if (selectedCard && bars.length) {
    const grid = rankColumns(width, bars.map((bar) => bar.x))
    const selectedColumn = columnIndex(selectedCard.left + Math.round(width * 0.02), grid)
    const firstColumn = columnIndex(bars[0].x, grid)
    const selectedRow = selectedCard.top > height * 0.45 ? 1 : 0
    const skip = firstColumn > 0 ? firstColumn : 0
    const selectedRank =
      selectedColumn >= 0 && firstColumn >= 0 ? selectedRow * 4 + selectedColumn - skip : -1
    if (selectedRank === bars.length) {
      const rowY = selectedRow ? Math.round(height * 0.678) : Math.round(height * 0.448)
      bars.push({
        x: grid[selectedColumn] ?? selectedCard.left,
        y: rowY,
        w: fullWidth,
        h: 4,
        fill: 0,
        selected: true,
      })
    }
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
  // Completed ranks stay full. The current rank is the furthest card that still has a bar.
  return bars[bars.length - 1]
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

function factionCatalog(): string[] {
  return [...new Set([...KNOWN_FACTIONS, ...listScmdbGivers()])]
}

function editDistance(left: string, right: string): number {
  const rows = left.length + 1
  const cols = right.length + 1
  const grid = Array.from({ length: rows }, () => Array<number>(cols).fill(0))
  for (let i = 0; i < rows; i++) grid[i][0] = i
  for (let j = 0; j < cols; j++) grid[0][j] = j
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      grid[i][j] = Math.min(grid[i - 1][j] + 1, grid[i][j - 1] + 1, grid[i - 1][j - 1] + cost)
    }
  }
  return grid[left.length][right.length]
}

function factionMatchScore(key: string, knownKey: string): number {
  if (!key || !knownKey) return 0
  if (key === knownKey) return 1000 + knownKey.length
  const shorter = Math.min(key.length, knownKey.length)
  const longer = Math.max(key.length, knownKey.length)
  if (shorter >= 8 && (knownKey.startsWith(key) || key.startsWith(knownKey))) return 500 + shorter
  if (shorter < 6) return 0
  const distance = editDistance(key, knownKey)
  if (distance > Math.max(1, Math.floor(longer * 0.22))) return 0
  return 200 + longer - distance
}

/** Known faction name for an OCR line. Empty when the text is not a faction. */
export function canonicalFactionName(name: string): string {
  const raw = titleCaseName(cleanLine(name))
  const key = factionKey(raw)
  if (!key) return ''
  if (key === 'adagicholdings') return 'Adagio Holdings'
  let best = ''
  let bestScore = 0
  for (const known of factionCatalog()) {
    const score = factionMatchScore(key, factionKey(known))
    if (score > bestScore) {
      best = known
      bestScore = score
    }
  }
  return best
}

function parseFactionName(text: string): string {
  const lines = text
    .split(/\n/)
    .map(cleanLine)
    .filter((line) => line.length >= 3)
  const skip = /^(career|dossier|standing|search|neutral|friendly|rep)$/i
  for (const line of lines) {
    if (skip.test(line) || !/[A-Za-z]{3,}/.test(line)) continue
    const named = canonicalFactionName(line)
    if (named) return named
  }
  const hay = factionKey(text)
  let best = ''
  let bestLen = 0
  for (const known of factionCatalog()) {
    const knownKey = factionKey(known)
    if (knownKey.length >= 8 && hay.includes(knownKey) && knownKey.length > bestLen) {
      best = known
      bestLen = knownKey.length
    }
  }
  return best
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

export function ranksForTrack(track: string, hint: string | string[] = ''): string[] {
  if (track === 'Hauling') return HAULING_RANKS_LOW
  if (track === 'Security') return SECURITY_RANKS_LOW
  if (track === 'Bounty Hunting') {
    const hay = (Array.isArray(hint) ? hint.join(' ') : hint).toLowerCase()
    if (hay.includes('tracker')) return TRACKER_RANKS_LOW
    return GUILD_RANKS_LOW
  }
  return COURIER_RANKS_LOW
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Top edge of the selected faction card, marked by its bright border. */
function selectedFactionTop(image: ImageData): number {
  const { width, height, data } = image
  const x0 = Math.floor(width * 0.078)
  const x1 = Math.floor(width * 0.292)
  const y0 = Math.floor(height * 0.09)
  const y1 = Math.floor(height * 0.86)
  for (let y = y0; y < y1; y++) {
    let bright = 0
    let samples = 0
    for (let x = x0; x < x1; x += 2) {
      const i = (y * width + x) * 4
      samples++
      if (luminance(data[i], data[i + 1], data[i + 2]) > 210) bright++
    }
    if (samples && bright > samples * 0.45) return y
  }
  return -1
}

function logoLooksUseful(image: ImageData): boolean {
  const { data } = image
  let marked = 0
  const pixels = data.length / 4
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const chroma = Math.max(r, g, b) - Math.min(r, g, b)
    if (chroma > 28 || luminance(r, g, b) > 96) marked++
  }
  return marked > pixels * 0.08
}

function factionCardBottom(image: ImageData, top: number): number {
  const { width, height, data } = image
  const x0 = Math.floor(width * 0.078)
  const x1 = Math.floor(width * 0.292)
  const limit = Math.min(height - 1, top + Math.round(height * 0.09))
  for (let y = top + Math.round(height * 0.03); y < limit; y++) {
    let bright = 0
    let samples = 0
    for (let x = x0; x < x1; x += 2) {
      const i = (y * width + x) * 4
      samples++
      if (luminance(data[i], data[i + 1], data[i + 2]) > 180) bright++
    }
    if (samples && bright > samples * 0.35) return y
  }
  return Math.min(height - 1, top + Math.round(height * 0.07))
}

function isLogoPixel(r: number, g: number, b: number): boolean {
  const yv = luminance(r, g, b)
  const chroma = Math.max(r, g, b) - Math.min(r, g, b)
  if (yv > 190 && chroma < 28) return false
  return chroma >= 26 || yv >= 108
}

function cardLeftEdge(image: ImageData, top: number, bottom: number): number {
  const { width, data } = image
  const x0 = Math.floor(width * 0.05)
  const x1 = Math.floor(width * 0.12)
  const y0 = top + 4
  const y1 = Math.max(y0 + 1, bottom - 4)
  for (let x = x0; x < x1; x++) {
    let bright = 0
    let samples = 0
    for (let y = y0; y < y1; y += 2) {
      const i = (y * width + x) * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const chroma = Math.max(r, g, b) - Math.min(r, g, b)
      samples++
      if (luminance(r, g, b) > 150 && chroma < 36) bright++
    }
    if (samples && bright > samples * 0.45) return x
  }
  return Math.floor(width * 0.075)
}

function logoBox(image: ImageData, top: number, bottom: number): { x: number; y: number; size: number } | null {
  const { width, data } = image
  const x0 = Math.min(width - 2, cardLeftEdge(image, top, bottom) + Math.max(14, Math.round(width * 0.009)))
  const x1 = Math.min(width - 1, Math.floor(width * 0.132))
  const y0 = top + 3
  const y1 = Math.min(bottom - 2, top + Math.round(image.height * 0.075))
  const columns: number[] = []
  for (let x = x0; x < x1; x++) {
    let hits = 0
    for (let y = y0; y < y1; y++) {
      const i = (y * width + x) * 4
      if (isLogoPixel(data[i], data[i + 1], data[i + 2])) hits++
    }
    columns.push(hits)
  }
  let start = -1
  let end = -1
  let gap = 0
  for (let i = 0; i < columns.length; i++) {
    if (columns[i] >= (start < 0 ? 8 : 3)) {
      if (start < 0) start = i
      end = i
      gap = 0
      continue
    }
    if (start < 0) continue
    gap++
    if (gap < 8) continue
    if (end - start >= 18) break
    start = -1
    end = -1
    gap = 0
  }
  if (start < 0 || end - start < 18) return null
  const minX = x0 + start
  const maxX = x0 + end
  let minY = y1
  let maxY = y0
  let hits = 0
  for (let y = y0; y < y1; y++) {
    for (let x = minX; x <= maxX; x++) {
      const i = (y * width + x) * 4
      if (!isLogoPixel(data[i], data[i + 1], data[i + 2])) continue
      hits++
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  if (hits < 40 || maxY <= minY) return null
  const pad = Math.max(4, Math.round(width * 0.004))
  const size = Math.max(maxX - minX + 1, maxY - minY + 1) + pad * 2
  const x = Math.max(0, Math.round((minX + maxX) / 2 - size / 2))
  const y = Math.max(0, Math.round((minY + maxY) / 2 - size / 2))
  if (x + size > width || y + size > image.height) return null
  return { x, y, size }
}

/** Crop the selected faction emblem from a Reputation & Career screenshot. */
export async function cropFactionLogo(file: File | Blob): Promise<string> {
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const ctx = drawSource(bitmap, canvas)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const top = selectedFactionTop(pixels)
    if (top < 0) return ''
    const bottom = Math.min(
      factionCardBottom(pixels, top),
      top + Math.round(canvas.height * 0.08),
    )
    const box = logoBox(pixels, top, Math.max(bottom, top + Math.round(canvas.height * 0.055)))
    const size = box?.size ?? Math.max(24, Math.round(canvas.width * 0.0334))
    const sx = box?.x ?? Math.round(canvas.width * 0.0854)
    const sy = box?.y ?? top + Math.round(canvas.height * 0.0093)
    if (sx + size > canvas.width || sy + size > canvas.height) return ''
    const out = document.createElement('canvas')
    const outSize = Math.max(192, size)
    out.width = outSize
    out.height = outSize
    const outCtx = out.getContext('2d')
    if (!outCtx) return ''
    outCtx.imageSmoothingEnabled = true
    outCtx.imageSmoothingQuality = 'high'
    outCtx.drawImage(bitmap, sx, sy, size, size, 0, 0, outSize, outSize)
    if (!logoLooksUseful(outCtx.getImageData(0, 0, outSize, outSize))) return ''
    return out.toDataURL('image/png')
  } finally {
    bitmap.close()
  }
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
      nextRank: '',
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
    const resolvedTrack = track || inferRepTrack('', ranks, text)
    const ladder = ranksForTrack(resolvedTrack, ranks)
    const rank =
      (rankIndex >= 0 ? ladder[rankIndex] : undefined) ||
      (ranks.length === bars.length && rankIndex >= 0 ? ranks[rankIndex] : undefined) ||
      (rankIndex >= 0 ? ranks[rankIndex] : undefined) ||
      parseCourierRank(rankText) ||
      ''
    const nextRank = rankIndex >= 0 ? (ladder[rankIndex + 1] ?? '') : ''
    const faction = parseFactionName(factionText) || parseFactionName(headerText)
    const standing =
      parseStanding(standingText) || parseStanding(headerText) || parseStanding(factionText)
    const isRepPage =
      looksLikeRepPage(bars, text) && Boolean(faction || ranks.length || resolvedTrack)
    onProgress?.({ status: 'Reputation read', progress: 1 })
    return {
      isRepPage,
      faction,
      track: resolvedTrack || inferRepTrack(rank, ranks, text),
      standing,
      rank,
      nextRank,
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
  const next = reading.nextRank ? ` to ${reading.nextRank}` : ''
  return `${faction}${standing}${track} · ${rank} · ${pct}${next}`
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
