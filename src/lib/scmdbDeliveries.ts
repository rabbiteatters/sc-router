/**
 * SCMDB merged dump → courier/delivery contract templates.
 * Self-contained so scripts/fetch-scmdb-deliveries.mjs can import it under Node.
 *
 * SCMDB rarely lists concrete stops for deliveries (the game picks them at
 * runtime), so templates carry scope / system / shape and demos choose real
 * catalog locations that fit.
 */

export interface ScmdbDeliveryTemplate {
  id: string
  debugName: string
  /** May contain [LOCATION] / [DESTINATION] tokens */
  title: string
  giver?: string
  rank?: string
  rewardAuec: number
  deliveryType: string
  /** 'stanton' | 'pyro' | 'nyx' when the contract is tied to one system */
  system?: string
  packages: number
  pickups: number
  dropoffs: number
  /** Named stops when SCMDB lists them */
  pickupPool: string[]
  dropoffPool: string[]
  illegal?: boolean
  /** global.ini keys, so a language pack can re-render the contract text */
  titleKey?: string
  giverKey?: string
  /** `~mission(Token)` → literal text or `@key` */
  tokens?: Record<string, string>
}

export interface ScmdbDeliveryCatalog {
  version: string
  generatedAt: string
  count: number
  givers: string[]
  deliveries: ScmdbDeliveryTemplate[]
}

type Pool = { name?: string; type?: string }
type Contract = Record<string, unknown> & {
  debugName?: string
  title?: string
  missionType?: string
  contractorName?: string
  rewardUEC?: number
  illegal?: boolean
  haulingOrders?: unknown[] | null
  minStanding?: { name?: string } | null
  titleLocKey?: string
  titleKey?: string
  contractorNameKey?: string
  tokenSubstitutions?: Record<string, unknown> | null
  locations?: string[]
  destinations?: string[]
  locationSets?: Array<{ locations?: string[]; destinations?: string[] }>
}

const NAMED_POOL_TYPES = new Set(['Outpost', 'Station', 'LandingZone', 'Destination'])
const GENERIC_POOL = /^(?:outpost |a |an |the |service entrance|storage depot|@|inhabited_)/i
/** Cargo-container jobs share the Delivery type but aren't hand-carried. */
const CONTAINER_JOB = /\d+\s*SCU|HaulCargo|LingFamily|\bLing\b|cargo container|cargo relocation/i

function namedStops(ids: string[] | undefined, pools: Record<string, Pool>): string[] {
  const out = new Set<string>()
  for (const id of ids ?? []) {
    const p = pools[id]
    if (!p?.name || !NAMED_POOL_TYPES.has(p.type ?? '') || GENERIC_POOL.test(p.name)) continue
    out.add(p.name.trim())
  }
  return [...out]
}

function inferDeliveryType(blob: string): string {
  if (/interstellar/i.test(blob)) return 'Interstellar Delivery'
  if (/Local|Errand|Stroll|Inter-Outpost|Campsite|Trdpst|Heavy Lifting/.test(blob)) {
    return 'Local Delivery'
  }
  if (/Med\.? Distance|RoundTheWorld|Multi(?:Pickup)?Delivery|Planetary/i.test(blob)) {
    return 'Planetary Delivery'
  }
  return 'Stellar Delivery'
}

function inferSystem(blob: string): string | undefined {
  if (/Nyx/i.test(blob)) return 'nyx'
  if (/Pyro/i.test(blob)) return 'pyro'
  if (/Stanton/i.test(blob)) return 'stanton'
  return undefined
}

function inferPackages(debugName: string, title: string): number {
  // Debug names use underscores (“3boxes_Single”), so no \b here.
  const boxes = debugName.match(/(\d+)\s*box(?:es)?(?![a-z])/i) ?? debugName.match(/(\d+)Items/i)
  if (boxes) return Number(boxes[1])
  const covalexRank = debugName.match(/^Covalex_.*_Rank(\d)/i)
  if (covalexRank) return 2 + Number(covalexRank[1])
  // Size suffix means more boxes only on multi-stop courier runs (not difficulty).
  const size = /Multi/i.test(debugName)
    ? debugName.match(/_(Small|Medium|Large)$/i)?.[1]?.toLowerCase()
    : undefined
  if (size) return size === 'small' ? 2 : size === 'medium' ? 3 : 4
  const multiTo = title.match(/MULTI-TO-(\d)/i)
  if (multiTo) return Math.max(2, Number(multiTo[1]))
  return 1
}

function inferShape(
  debugName: string,
  title: string,
  packages: number,
): { pickups: number; dropoffs: number } {
  const multiStops = Math.max(2, Math.min(3, packages))
  if (/MULTI-TO-MULTI/i.test(title)) return { pickups: multiStops, dropoffs: multiStops }
  const multiTo = title.match(/MULTI-TO-(\d)/i)
  if (multiTo && Number(multiTo[1]) > 1) return { pickups: 1, dropoffs: Number(multiTo[1]) }
  if (multiTo || /Reverse|MultiToSingle|\dto1|Recover_Multi|Split-Location/i.test(`${debugName} ${title}`)) {
    return { pickups: multiStops, dropoffs: 1 }
  }
  if (/SingleToMulti|\d+to\d+|Special Covalex/i.test(`${debugName} ${title}`)) {
    return { pickups: 1, dropoffs: multiStops }
  }
  return { pickups: 1, dropoffs: 1 }
}

function locKey(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const key = raw.trim().replace(/^@/, '')
  return key && !key.startsWith('~') ? key : undefined
}

function tokenMap(raw: Contract['tokenSubstitutions']): Record<string, string> | undefined {
  if (!raw) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim()
  }
  return Object.keys(out).length ? out : undefined
}

export function isPackageDelivery(c: Contract): boolean {
  if (!/^(?:Delivery|Courier)$/i.test(String(c.missionType ?? ''))) return false
  if (c.haulingOrders?.length) return false
  return !CONTAINER_JOB.test(`${c.debugName ?? ''} ${c.title ?? ''}`)
}

export function buildDeliveryCatalog(
  data: Record<string, unknown>,
  version: string,
): ScmdbDeliveryCatalog {
  const pools = (data.locationPools ?? {}) as Record<string, Pool>
  const contracts = (data.contracts ?? []) as Contract[]
  const seen = new Set<string>()
  const deliveries: ScmdbDeliveryTemplate[] = []

  for (const c of contracts) {
    if (!isPackageDelivery(c)) continue
    const debugName = String(c.debugName ?? '').trim()
    const title = String(c.title ?? debugName ?? 'Delivery').trim()
    const key = debugName || title
    if (seen.has(key)) continue
    seen.add(key)

    const pick = new Set(namedStops(c.locations, pools))
    const drop = new Set(namedStops(c.destinations, pools))
    for (const set of c.locationSets ?? []) {
      namedStops(set.locations, pools).forEach((n) => pick.add(n))
      namedStops(set.destinations, pools).forEach((n) => drop.add(n))
    }

    const blob = `${debugName} ${title}`
    const packages = inferPackages(debugName, title)
    const shape = inferShape(debugName, title, packages)
    const giver = typeof c.contractorName === 'string' ? c.contractorName.trim() : ''
    const rank = c.minStanding?.name?.trim()
    const titleKey = locKey(c.titleLocKey) ?? locKey(c.titleKey)
    const giverKey = locKey(c.contractorNameKey)
    const tokens = tokenMap(c.tokenSubstitutions)

    deliveries.push({
      id: String(c.id ?? key),
      debugName,
      title,
      ...(giver && !giver.startsWith('~') ? { giver } : {}),
      ...(rank ? { rank } : {}),
      rewardAuec: Number(c.rewardUEC) || 0,
      deliveryType: inferDeliveryType(blob),
      ...(inferSystem(blob) ? { system: inferSystem(blob) } : {}),
      packages: Math.max(packages, shape.pickups, shape.dropoffs),
      pickups: shape.pickups,
      dropoffs: shape.dropoffs,
      pickupPool: [...pick],
      dropoffPool: [...drop],
      ...(c.illegal ? { illegal: true } : {}),
      ...(titleKey ? { titleKey } : {}),
      ...(giverKey ? { giverKey } : {}),
      ...(tokens ? { tokens } : {}),
    })
  }

  const givers = [...new Set(deliveries.map((d) => d.giver).filter((g): g is string => Boolean(g)))]
  return {
    version: String(data.version ?? version),
    generatedAt: new Date().toISOString(),
    count: deliveries.length,
    givers: givers.sort((a, b) => a.localeCompare(b)),
    deliveries,
  }
}
