import type { ShotWindow } from './gameScreenshots'

export interface RepScanSettings extends ShotWindow {
  /** Scan new screenshots while the page is open. */
  auto: boolean
}

const SETTINGS_KEY = 'sc-packages-rep-scan-settings-v1'
const SEEN_KEY = 'sc-packages-rep-seen-shots-v1'
const SEEN_LIMIT = 500

export const MAX_MINUTES = 10_080
export const MAX_IMAGES = 100

export const DEFAULT_SCAN_SETTINGS: RepScanSettings = { auto: true, minutes: 30, maxImages: 10 }

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const number = Math.round(Number(value))
  if (value === null || value === undefined || !Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

export function cleanScanSettings(value: Partial<RepScanSettings>): RepScanSettings {
  return {
    auto: typeof value.auto === 'boolean' ? value.auto : DEFAULT_SCAN_SETTINGS.auto,
    minutes: clampInt(value.minutes, 0, MAX_MINUTES, DEFAULT_SCAN_SETTINGS.minutes),
    maxImages: clampInt(value.maxImages, 1, MAX_IMAGES, DEFAULT_SCAN_SETTINGS.maxImages),
  }
}

export function loadScanSettings(): RepScanSettings {
  try {
    return cleanScanSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}'))
  } catch {
    return DEFAULT_SCAN_SETTINGS
  }
}

export function saveScanSettings(settings: RepScanSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    /* settings still apply until the page closes */
  }
}

/** Screenshots auto scan has already read, so a reload does not read them again. */
export function loadSeenShots(): Set<string> {
  try {
    const seen: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')
    return new Set(Array.isArray(seen) ? seen.map(String) : [])
  } catch {
    return new Set()
  }
}

export function rememberSeenShot(key: string): void {
  const seen = loadSeenShots()
  seen.delete(key)
  seen.add(key)
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-SEEN_LIMIT)))
  } catch {
    /* worst case, the screenshot is read again after a reload */
  }
}
