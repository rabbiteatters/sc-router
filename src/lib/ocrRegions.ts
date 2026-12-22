import type { OcrRegionId, OcrRegionMap, OcrRegionRect } from '../types'

/** Layout used for OCR runs (last Save / Mark as default). */
const ACTIVE_KEY = 'sc-packages-ocr-regions-active-v1'
/** Personal default — “Mark as default”. */
const DEFAULT_KEY = 'sc-packages-ocr-regions-default-v1'
/** Hauling companion layout — same contract screen, so reuse it once. */
const LEGACY_KEY = 'sc-hauling-ocr-regions-default-v3'

export const DEFAULT_OCR_REGIONS: OcrRegionMap = {
  title: { x: 0.3, y: 0.06, w: 0.66, h: 0.14 },
  reward: { x: 0.72, y: 0.21, w: 0.24, h: 0.06 },
  giver: { x: 0.3, y: 0.21, w: 0.4, h: 0.06 },
  info: { x: 0.3, y: 0.29, w: 0.66, h: 0.18 },
  objectives: { x: 0.3, y: 0.5, w: 0.66, h: 0.4 },
}

export const OCR_REGION_LABELS: Record<OcrRegionId, string> = {
  title: 'Mission title',
  reward: 'Reward',
  giver: 'Giver',
  info: 'Briefing',
  objectives: 'Objectives',
}

export const OCR_REGION_IDS: OcrRegionId[] = [
  'title',
  'reward',
  'giver',
  'info',
  'objectives',
]

const MIN_SIZE = 0.04

export function clampRect(r: OcrRegionRect): OcrRegionRect {
  let w = Math.min(1, Math.max(MIN_SIZE, Number(r.w) || MIN_SIZE))
  let h = Math.min(1, Math.max(MIN_SIZE, Number(r.h) || MIN_SIZE))
  let x = Number(r.x) || 0
  let y = Number(r.y) || 0

  if (x + w > 1) x = 1 - w
  if (y + h > 1) y = 1 - h
  x = Math.max(0, Math.min(x, 1 - MIN_SIZE))
  y = Math.max(0, Math.min(y, 1 - MIN_SIZE))
  w = Math.min(Math.max(MIN_SIZE, w), 1 - x)
  h = Math.min(Math.max(MIN_SIZE, h), 1 - y)
  return { x, y, w, h }
}

export function clampRegionMap(regions: OcrRegionMap): OcrRegionMap {
  const out = { ...DEFAULT_OCR_REGIONS }
  for (const id of OCR_REGION_IDS) {
    out[id] = clampRect(regions[id] ?? DEFAULT_OCR_REGIONS[id])
  }
  return out
}

function parseStored(raw: string): OcrRegionMap | null {
  try {
    const parsed = JSON.parse(raw) as Partial<OcrRegionMap> & Record<string, OcrRegionRect>
    const out = { ...DEFAULT_OCR_REGIONS }
    let any = false
    for (const id of OCR_REGION_IDS) {
      const rect = parsed[id] ?? (id === 'title' ? parsed.header : undefined)
      if (rect) {
        out[id] = clampRect(rect)
        any = true
      }
    }
    return any ? out : null
  } catch {
    return null
  }
}

function readKey(key: string): OcrRegionMap | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    return parseStored(raw)
  } catch {
    return null
  }
}

function writeKey(key: string, regions: OcrRegionMap): void {
  localStorage.setItem(key, JSON.stringify(clampRegionMap(regions)))
}

function migrateLegacyOnce(): void {
  if (readKey(ACTIVE_KEY) || readKey(DEFAULT_KEY)) return
  const legacy = readKey(LEGACY_KEY)
  if (!legacy) return
  writeKey(ACTIVE_KEY, legacy)
  writeKey(DEFAULT_KEY, legacy)
}

migrateLegacyOnce()

export function loadOcrRegions(): OcrRegionMap {
  return (
    readKey(DEFAULT_KEY) ??
    readKey(ACTIVE_KEY) ??
    { ...DEFAULT_OCR_REGIONS }
  )
}

export function loadMarkedDefaultRegions(): OcrRegionMap | null {
  return readKey(DEFAULT_KEY)
}

export function hasMarkedDefaultRegions(): boolean {
  return readKey(DEFAULT_KEY) != null
}

export function getEditorStartRegions(): OcrRegionMap {
  return (
    loadMarkedDefaultRegions() ??
    readKey(ACTIVE_KEY) ??
    { ...DEFAULT_OCR_REGIONS }
  )
}

export function saveOcrRegions(regions: OcrRegionMap): void {
  writeKey(ACTIVE_KEY, regions)
}

export function markOcrRegionsAsDefault(regions: OcrRegionMap): void {
  const clean = clampRegionMap(regions)
  writeKey(DEFAULT_KEY, clean)
  writeKey(ACTIVE_KEY, clean)
}

export type CropEnhance = 'none' | 'invert' | 'ink' | 'flatten' | 'tophat'

/**
 * Continuous grayscale — no hard 0/255 cut (that caused 6/8/9 swaps).
 * invert: white UI text → dark ink
 */
function softEnhance(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    const v = Math.max(0, Math.min(255, Math.round(255 - lum)))
    d[i] = v
    d[i + 1] = v
    d[i + 2] = v
    d[i + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
}

/**
 * White UI glyphs → dark ink; dark holes stay white.
 * Full invert fills the gap in “9” so Tesseract reads “8”.
 */
function whiteInkEnhance(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    let v = 255
    if (lum > 125) {
      v = Math.max(0, Math.min(255, Math.round(255 - (lum - 125) * 2.4)))
    }
    d[i] = v
    d[i + 1] = v
    d[i + 2] = v
    d[i + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
}

function luminance(d: Uint8ClampedArray, n: number): Float32Array {
  const out = new Float32Array(n)
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    out[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
  }
  return out
}

function writeInk(img: ImageData, ink: (p: number) => number): void {
  const d = img.data
  for (let p = 0, i = 0; i < d.length; p++, i += 4) {
    const v = 255 - Math.max(0, Math.min(255, ink(p)))
    d[i] = v
    d[i + 1] = v
    d[i + 2] = v
    d[i + 3] = 255
  }
}

/**
 * Glare-proof ink for text blocks: each pixel is compared with its
 * neighbourhood mean instead of a fixed level, so white text on a bright
 * bloom still reads. Light text → dark ink.
 */
function flattenEnhance(ctx: CanvasRenderingContext2D, w: number, h: number, radius: number): void {
  const img = ctx.getImageData(0, 0, w, h)
  const bright = luminance(img.data, w * h)

  // Summed-area table → O(1) box mean per pixel.
  const stride = w + 1
  const sat = new Float64Array(stride * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      row += bright[y * w + x]
      sat[(y + 1) * stride + x + 1] = sat[y * stride + x + 1] + row
    }
  }

  writeInk(img, (p) => {
    const x = p % w
    const y = (p - x) / w
    const x0 = Math.max(0, x - radius)
    const x1 = Math.min(w, x + radius + 1)
    const y0 = Math.max(0, y - radius)
    const y1 = Math.min(h, y + radius + 1)
    const sum = sat[y1 * stride + x1] - sat[y0 * stride + x1] - sat[y1 * stride + x0] + sat[y0 * stride + x0]
    const mean = sum / ((x1 - x0) * (y1 - y0))
    return (bright[p] - mean - FLATTEN_FLOOR) * FLATTEN_GAIN
  })
  ctx.putImageData(img, 0, 0)
}

/** Separable square min / max filter (erode / dilate). */
function rankFilter(src: Float32Array, w: number, h: number, r: number, useMax: boolean): Float32Array {
  const pick = useMax ? Math.max : Math.min
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = src[y * w + x]
      for (let k = Math.max(0, x - r), end = Math.min(w - 1, x + r); k <= end; k++) {
        v = pick(v, src[y * w + k])
      }
      tmp[y * w + x] = v
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = tmp[y * w + x]
      for (let k = Math.max(0, y - r), end = Math.min(h - 1, y + r); k <= end; k++) {
        v = pick(v, tmp[k * w + x])
      }
      out[y * w + x] = v
    }
  }
  return out
}

/**
 * Glare-proof ink for short value lines (reward, giver): a white top-hat keeps
 * only bright strokes thinner than the radius, dropping the soft bloom behind
 * them, then stretches what is left so faint text becomes solid ink.
 */
function tophatEnhance(ctx: CanvasRenderingContext2D, w: number, h: number, radius: number): void {
  const img = ctx.getImageData(0, 0, w, h)
  const n = w * h
  const bright = luminance(img.data, n)
  const opened = rankFilter(rankFilter(bright, w, h, radius, false), w, h, radius, true)
  const top = new Float32Array(n)
  for (let p = 0; p < n; p++) top[p] = Math.max(0, bright[p] - opened[p] - TOPHAT_FLOOR)
  const sorted = Float32Array.from(top).sort()
  const span = Math.max(TOPHAT_MIN_SPAN, sorted[Math.floor(TOPHAT_STRETCH_AT * (n - 1))])
  writeInk(img, (p) => (top[p] / span) * 255)
  ctx.putImageData(img, 0, 0)
}

/** Brightness above the local mean that still counts as background. */
const FLATTEN_FLOOR = 8
const FLATTEN_GAIN = 3
/** Neighbourhood radius as a share of screenshot height (~2 text lines). */
const FLATTEN_RADIUS = 0.025
/** Wider than a stroke, narrower than a glare blob; share of screenshot height. */
const TOPHAT_RADIUS = 0.004
const TOPHAT_FLOOR = 2
/** Percentile of stroke brightness mapped to solid ink. */
const TOPHAT_STRETCH_AT = 0.99
/** Keeps an empty crop from stretching noise into ink. */
const TOPHAT_MIN_SPAN = 24
/** Glare passes upscale to this many pixels per 1080p pixel. */
const GLARE_PASS_SCALE = 2

/**
 * Plain crop + mild upscale. Optional soft enhance for reward digits.
 * Reward uses nearest-neighbor — bilinear blur turns “9” into “8”.
 */
export async function cropImageRegion(
  source: ImageBitmap | HTMLImageElement,
  rect: OcrRegionRect,
  regionId?: OcrRegionId,
  opts?: { enhance?: CropEnhance; minEdge?: number; smooth?: boolean },
): Promise<Blob> {
  const r = clampRect(rect)
  const srcW = 'width' in source ? source.width : (source as HTMLImageElement).naturalWidth
  const srcH = 'height' in source ? source.height : (source as HTMLImageElement).naturalHeight
  const sx = Math.floor(r.x * srcW)
  const sy = Math.floor(r.y * srcH)
  const sw = Math.max(1, Math.min(srcW - sx, Math.floor(r.w * srcW)))
  const sh = Math.max(1, Math.min(srcH - sy, Math.floor(r.h * srcH)))

  const enhance = opts?.enhance ?? 'none'
  const glarePass = enhance === 'flatten' || enhance === 'tophat'
  const target =
    opts?.minEdge ??
    (regionId === 'reward' || regionId === 'info' ? 520 : 400)
  const scale = glarePass
    ? Math.max(1, (GLARE_PASS_SCALE * 1080) / srcH)
    : Math.max(1, target / Math.min(sw, sh))
  const dw = Math.max(1, Math.round(sw * scale))
  const dh = Math.max(1, Math.round(sh * scale))

  const smooth = opts?.smooth ?? (glarePass || regionId !== 'reward')
  const canvas = document.createElement('canvas')
  canvas.width = dw
  canvas.height = dh
  const ctx = canvas.getContext('2d', { willReadFrequently: enhance !== 'none' })!
  ctx.imageSmoothingEnabled = smooth
  if (smooth) ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, dw, dh)
  ctx.drawImage(source as CanvasImageSource, sx, sy, sw, sh, 0, 0, dw, dh)

  if (enhance === 'invert') softEnhance(ctx, dw, dh)
  else if (enhance === 'ink') whiteInkEnhance(ctx, dw, dh)
  else if (enhance === 'flatten') {
    flattenEnhance(ctx, dw, dh, Math.max(4, Math.round(FLATTEN_RADIUS * srcH * scale)))
  } else if (enhance === 'tophat') {
    tophatEnhance(ctx, dw, dh, Math.max(2, Math.round(TOPHAT_RADIUS * srcH * scale)))
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Crop failed'))),
      'image/png',
    )
  })
}
