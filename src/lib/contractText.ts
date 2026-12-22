/**
 * Contract text as the game shows it: SCMDB templates rendered through the
 * active language pack, plus the reverse direction for OCR (pack titles →
 * template, pack objective lines → Deliver/Collect lines the parser knows).
 */
import {
  cleanPackText,
  getLanguagePack,
  packLookup,
  renderPackString,
  type LanguagePack,
} from './languagePack'
import type { ScmdbDeliveryTemplate } from './scmdbDeliveries'

export interface TemplateStops {
  /** First drop-off short name → ~mission(Destination) / [DESTINATION] */
  destination?: string
  /** First pickup short name → ~mission(Location) / [LOCATION] */
  location?: string
}

export interface RenderedTitle {
  text: string
  /** Some token had no value (no stops given) */
  unresolved: boolean
}

const VANILLA_TOKEN = /\[(DESTINATION|LOCATION)\]/gi

export function templateTitle(
  t: ScmdbDeliveryTemplate,
  stops: TemplateStops = {},
  pack: LanguagePack | null = getLanguagePack(),
): RenderedTitle {
  const raw = packLookup(pack, t.titleKey)
  if (raw?.trim()) {
    const r = renderPackString(pack, raw, {
      tokens: t.tokens,
      values: { Destination: stops.destination, Location: stops.location },
    })
    return { text: r.text, unresolved: r.unresolved.length > 0 }
  }
  let unresolved = false
  const text = t.title.replace(VANILLA_TOKEN, (match, name: string) => {
    const value = name.toUpperCase() === 'DESTINATION' ? stops.destination : stops.location
    if (value) return value
    unresolved = true
    return match
  })
  return { text, unresolved }
}

export function templateGiver(
  t: ScmdbDeliveryTemplate,
  pack: LanguagePack | null = getLanguagePack(),
): string | undefined {
  const raw = packLookup(pack, t.giverKey)
  const text = raw ? cleanPackText(raw) : ''
  return text || t.giver
}

/** How many contract titles the pack changes, with a few before/after samples. */
export function languagePackPreview(
  templates: ScmdbDeliveryTemplate[],
  pack: LanguagePack | null,
  sampleCount = 3,
): { changed: number; total: number; samples: Array<{ before: string; after: string }> } {
  const seen = new Set<string>()
  const samples: Array<{ before: string; after: string }> = []
  let changed = 0
  let total = 0
  for (const t of templates) {
    const key = t.titleKey ?? t.title
    if (seen.has(key)) continue
    seen.add(key)
    total += 1
    const before = templateTitle(t, {}, null).text
    const after = templateTitle(t, {}, pack).text
    if (before === after) continue
    changed += 1
    if (samples.length < sampleCount) samples.push({ before, after })
  }
  return { changed, total, samples }
}

// ---------------------------------------------------------------------------
// OCR title → template

const SLOT = '\u0000'

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, ' ')
    .trim()
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

type TitleMatcher = { re: RegExp; literal: number; template: ScmdbDeliveryTemplate }

let matcherCache: Array<{
  pack: LanguagePack | null
  templates: ScmdbDeliveryTemplate[]
  matchers: TitleMatcher[]
}> = []

function titlePattern(t: ScmdbDeliveryTemplate, pack: LanguagePack | null): string {
  const raw = packLookup(pack, t.titleKey)
  if (raw?.trim()) {
    return renderPackString(pack, raw, { tokens: t.tokens, placeholder: () => SLOT }).text
  }
  return t.title.replace(VANILLA_TOKEN, SLOT)
}

function buildMatchers(templates: ScmdbDeliveryTemplate[], pack: LanguagePack | null): TitleMatcher[] {
  const out: TitleMatcher[] = []
  for (const template of templates) {
    const parts = titlePattern(template, pack)
      .split(SLOT)
      .map((p) => normalizeForMatch(p))
    const literal = parts.join('').replace(/\s/g, '').length
    if (literal < 4) continue
    const body = parts.map(escapeRegex).join('\\s*(.+?)\\s*').trim()
    // Allow a little OCR noise after the title (icons, cut-off tags).
    out.push({ re: new RegExp(`^${body}(?:\\s.{0,24})?$`, 'u'), literal, template })
  }
  return out.sort((a, b) => b.literal - a.literal)
}

function matchersFor(templates: ScmdbDeliveryTemplate[], pack: LanguagePack | null): TitleMatcher[] {
  const hit = matcherCache.find((c) => c.pack === pack && c.templates === templates)
  if (hit) return hit.matchers
  const matchers = buildMatchers(templates, pack)
  matcherCache = [{ pack, templates, matchers }, ...matcherCache].slice(0, 2)
  return matchers
}

function bestTitleHits(norm: string, matchers: TitleMatcher[]): ScmdbDeliveryTemplate[] {
  const hits: TitleMatcher[] = []
  for (const m of matchers) {
    if (hits.length && m.literal < hits[0].literal) break
    if (m.re.test(norm)) hits.push(m)
  }
  return hits.map((h) => h.template)
}

export interface ContractTitleMatch {
  templates: ScmdbDeliveryTemplate[]
  /** Set when every matching template agrees */
  deliveryType?: string
  giver?: string
}

function unanimous(values: Array<string | undefined>): string | undefined {
  const set = new Set(values.filter((v): v is string => Boolean(v)))
  return set.size === 1 ? [...set][0] : undefined
}

/** Contract templates whose (pack-rendered) title reads like `title`. */
export function matchContractTitle(
  title: string,
  templates: ScmdbDeliveryTemplate[],
  giver?: string,
): ContractTitleMatch | null {
  const norm = normalizeForMatch(title)
  if (norm.length < 4) return null
  const pack = getLanguagePack()
  let found = bestTitleHits(norm, matchersFor(templates, pack))
  // OCR often drops the pack's coloured tags; the stock title may still fit.
  if (!found.length && pack) found = bestTitleHits(norm, matchersFor(templates, null))
  if (!found.length) return null
  if (giver) {
    const g = normalizeForMatch(giver)
    const byGiver = found.filter(
      (t) => normalizeForMatch(templateGiver(t) ?? '') === g || normalizeForMatch(t.giver ?? '') === g,
    )
    if (byGiver.length) found = byGiver
  }
  return {
    templates: found,
    deliveryType: unanimous(found.map((t) => t.deliveryType)),
    giver: unanimous(found.map((t) => templateGiver(t))),
  }
}

// ---------------------------------------------------------------------------
// Translated objective lines → Deliver / Collect

type Role = 'item' | 'amount' | 'total' | 'place' | 'skip'
type ObjectivePattern = { re: RegExp; roles: Role[]; kind: 'deliver' | 'collect'; literal: number }

const ENGLISH_VERB = /^\W*(?:deliver|collect|pick\s*up|drop\s*off)\b/i
const NOT_OBJECTIVE_KEY = /title|desc|brief|name|marker|journal|hint|tutorial/i
/** Stock English starts these with Deliver / Pick up — tells a translation from an English pack. */
const ENGLISH_PROBE_KEYS = [
  'chaineddeliverymodule_drop_long_001',
  'chaineddeliverymodule_long_001',
  'industrial_obj_short_01',
  'haulcargo_obj_itemspecifics_01',
]
const PLACE_TOKEN = /~mission\((?:destination|location|dropoff|pickup)\w*(?:\|[^)]*)?\)/i

function tokenRole(name: string): Role {
  const n = name.toLowerCase()
  if (/^(?:item\d*|objectivesetup)$/.test(n)) return 'item'
  if (n === 'amount') return 'amount'
  if (n === 'total') return 'total'
  if (/^(?:destination|location|dropoff|pickup)\d*$/.test(n)) return 'place'
  return 'skip'
}

/** Last kind segment in the key wins (`…_Delivery_Obj_Pickup_01` is a pickup); else the place token. */
function objectiveKind(key: string, value: string): 'deliver' | 'collect' | null {
  const segs = key.toLowerCase().split('_')
  for (let i = segs.length - 1; i >= 0; i--) {
    if (/^(?:drop|dropoff|deliver|delivery)$/.test(segs[i])) return 'deliver'
    if (/^(?:pickup|pick|collect|collection)$/.test(segs[i])) return 'collect'
  }
  const place = value.match(PLACE_TOKEN)?.[0].toLowerCase() ?? ''
  if (/destination|dropoff/.test(place)) return 'deliver'
  if (/location|pickup/.test(place)) return 'collect'
  return null
}

let objectiveCache: { pack: LanguagePack; patterns: ObjectivePattern[] } | null = null

function isEnglishPack(pack: LanguagePack): boolean {
  const probes = ENGLISH_PROBE_KEYS.map((k) => pack.strings.get(k)).filter(
    (v): v is string => Boolean(v),
  )
  return probes.length > 0 && probes.some((v) => ENGLISH_VERB.test(cleanPackText(v)))
}

function buildObjectivePatterns(pack: LanguagePack): ObjectivePattern[] {
  // English packs keep the stock verbs, which the parser already reads.
  if (isEnglishPack(pack)) return []
  const out: ObjectivePattern[] = []
  for (const [key, value] of pack.strings) {
    if (value.length > 160 || NOT_OBJECTIVE_KEY.test(key) || !PLACE_TOKEN.test(value)) continue
    const kind = objectiveKind(key, value)
    if (!kind) continue
    const text = cleanPackText(value).replace(/[.。]\s*$/, '')
    if (ENGLISH_VERB.test(text)) continue
    const roles: Role[] = []
    let literal = 0
    let body = ''
    let last = 0
    for (const m of text.matchAll(/~mission\(([^)]*)\)/gi)) {
      const lit = text.slice(last, m.index)
      literal += lit.replace(/[\s\p{P}]/gu, '').length
      body += escapeRegex(lit).replace(/\s+/g, '\\s+')
      const role = tokenRole(m[1].split('|')[0].trim())
      roles.push(role)
      body += role === 'amount' || role === 'total' ? '(\\d+)' : '(.+?)'
      last = (m.index ?? 0) + m[0].length
    }
    const tail = text.slice(last)
    literal += tail.replace(/[\s\p{P}]/gu, '').length
    body += escapeRegex(tail).replace(/\s+/g, '\\s+')
    if (literal < 4 || !roles.includes('place')) continue
    out.push({ re: new RegExp(`^${body}[.。]?$`, 'iu'), roles, kind, literal })
  }
  return out.sort((a, b) => b.literal - a.literal)
}

function objectivePatterns(pack: LanguagePack): ObjectivePattern[] {
  if (objectiveCache?.pack !== pack) {
    objectiveCache = { pack, patterns: buildObjectivePatterns(pack) }
  }
  return objectiveCache.patterns
}

/** Rewrite one translated objective line in the parser's English form. */
export function translateObjectiveLine(line: string, pack: LanguagePack | null = getLanguagePack()): string {
  const trimmed = line.trim()
  if (!pack || !trimmed || ENGLISH_VERB.test(trimmed)) return line
  // Leading checkbox / bullet glyphs from OCR (sometimes read as a letter: “o Liefere …”)
  const body = trimmed.replace(/^[^\p{L}\p{N}]+/u, '')
  const bodies = [body, body.replace(/^\S{1,2}\s+/u, '')]
  for (const p of objectivePatterns(pack)) {
    let m: RegExpMatchArray | null = null
    for (const b of bodies) {
      m = b.match(p.re)
      if (m) break
    }
    if (!m) continue
    const get = (role: Role) => {
      const i = p.roles.indexOf(role)
      return i >= 0 ? m[i + 1]?.trim() : undefined
    }
    const place = get('place')
    if (!place) continue
    const amount = get('amount')
    const total = get('total')
    const item = get('item') || 'Package'
    const count = total ? `${amount ?? 0}/${total} ` : ''
    return p.kind === 'deliver' ? `Deliver ${count}${item} to ${place}` : `Collect ${count}${item} from ${place}`
  }
  return line
}

export function translateObjectiveText(text: string, pack: LanguagePack | null = getLanguagePack()): string {
  if (!pack || !text) return text
  return text
    .split('\n')
    .map((l) => translateObjectiveLine(l, pack))
    .join('\n')
}
