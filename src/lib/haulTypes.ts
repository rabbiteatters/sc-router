import type { CourierRank, DeliveryType } from '../types'

export const DELIVERY_TYPES: DeliveryType[] = [
  'Local Delivery',
  'Planetary Delivery',
  'Stellar Delivery',
  'Interstellar Delivery',
]

/** Courier contractor standings (high → low). */
export const COURIER_RANKS: CourierRank[] = [
  'Elite Contractor',
  'Head Contractor',
  'Veteran Contractor',
  'Sr. Contractor',
  'Contractor',
  'Jr. Contractor',
  'Applicant',
]

/** Covalex package runs are ranked on the hauling ladder instead. */
const HAULING_RANKS = ['Master', 'Expert', 'Senior', 'Experienced', 'Junior', 'Rookie', 'Trainee']

/** Same-system reach: loose enough that OCR never drops a real stop on an unknown contract. */
export const DEFAULT_DELIVERY_TYPE: DeliveryType = 'Stellar Delivery'
export const DEFAULT_COURIER_RANK: CourierRank = 'Applicant'

/** Title shorthand on FTL "COURIER NEEDED … – EXP: E" contracts. */
const EXP_CODES: Record<string, string> = {
  E: 'Applicant',
  JR: 'Jr. Contractor',
  S: 'Sr. Contractor',
  EX: 'Veteran Contractor',
  EL: 'Elite Contractor',
}

export function parseCourierRank(text: string): string | undefined {
  const lower = text.toLowerCase()
  // Longest names first so "Sr. Contractor" wins over "Contractor".
  const names = [...COURIER_RANKS, ...HAULING_RANKS].sort((a, b) => b.length - a.length)
  for (const r of names) {
    const pattern = r.toLowerCase().replace(/[.]/g, '\\.?').replace(/\s+/g, '\\s*')
    if (new RegExp(`(?:^|[^a-z])${pattern}(?![a-z])`).test(lower)) return r
  }
  const exp = text.match(/\bEXP\s*[:.]?\s*([A-Z]{1,2})\b/)?.[1]
  return exp ? EXP_CODES[exp] : undefined
}

/**
 * Auto title: Giver | Rank | Delivery Type | route
 * - 1 pickup + 1 dropoff → From A To B
 * - multi pickup + 1 dropoff → From MULTI To B
 * - 1 pickup + multi dropoff → From A To MULTI
 * - multi both → From MULTI To MULTI
 */
export function buildAutoMissionName(parts: {
  giver?: string
  rank?: string
  deliveryType?: string
  from?: string
  to?: string
  pickupCount?: number
  dropoffCount?: number
  /** Prefix title with (DEMO) for sample deliveries */
  demo?: boolean
}): string {
  const fromLabel = parts.from?.trim() || ''
  const toLabel = parts.to?.trim() || ''
  const pickups = parts.pickupCount ?? (fromLabel ? 1 : 0)
  const dropoffs = parts.dropoffCount ?? (toLabel ? 1 : 0)

  let route = ''
  if (pickups >= 1 && dropoffs >= 1) {
    const fromPart = pickups === 1 ? fromLabel : 'MULTI'
    const toPart = dropoffs === 1 ? toLabel : 'MULTI'
    route = `From ${fromPart} To ${toPart}`
  } else if (pickups === 1 && fromLabel) {
    route = `From ${fromLabel}`
  } else if (dropoffs === 1 && toLabel) {
    route = `To ${toLabel}`
  } else if (pickups > 1) {
    route = 'From MULTI'
  } else if (dropoffs > 1) {
    route = 'To MULTI'
  }

  const core = [parts.giver, parts.rank, parts.deliveryType, route]
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean)
    .join(' | ')
  if (!core) return parts.demo ? '(DEMO)' : ''
  return parts.demo ? `(DEMO) ${core}` : core
}

/** Max stops per side (pickups or dropoffs). Both sides may be multi. */
export const MAX_DELIVERY_STOPS = 6

/**
 * Cap each side at max. Multi pickups and multi dropoffs may both be set.
 * `changed` is kept for call-site compatibility.
 */
export function reconcileDeliveryStops(
  pickupIds: string[],
  dropoffIds: string[],
  _changed: 'pickup' | 'dropoff',
  max = MAX_DELIVERY_STOPS,
): { pickupIds: string[]; dropoffIds: string[] } {
  return {
    pickupIds: pickupIds.filter(Boolean).slice(0, max),
    dropoffIds: dropoffIds.filter(Boolean).slice(0, max),
  }
}

export function parseDeliveryType(text: string): DeliveryType | undefined {
  const lower = text.toLowerCase()
  for (const d of DELIVERY_TYPES) {
    if (lower.includes(d.toLowerCase())) return d
  }
  const scope = lower.match(/\b(local|planetary|stellar|interstellar)\b/)?.[1]
  if (scope) return `${scope.replace(/^./, (c) => c.toUpperCase())} Delivery` as DeliveryType
  if (/\b(?:inter-outpost|errand|stroll)\b/.test(lower)) return 'Local Delivery'
  if (/\b(?:long distance|special covalex)\b/.test(lower)) return 'Stellar Delivery'
  return undefined
}

export function inferDeliveryType(
  _pickupCount: number,
  _dropoffCount: number,
  name?: string,
): DeliveryType {
  return (name ? parseDeliveryType(name) : undefined) ?? DEFAULT_DELIVERY_TYPE
}
