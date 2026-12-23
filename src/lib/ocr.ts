/**
 * Package contract OCR — region crops + full-image fallback.
 * Keep parsing simple; no digit “fixes” that corrupt 6/8/9.
 */
import { createWorker, PSM } from 'tesseract.js'
import {
  createLocationResolveCtx,
  customStopInstance,
  editDistance,
  isCustomLocationId,
  parseCustomLocationId,
  resolveContractLocation,
  type HaulMatchContext,
} from '../store/catalog'
import { haulScopeOf } from './haulScope'
import type {
  DeliveryType,
  Location,
  Mission,
  MissionObjective,
  OcrRegionId,
  OcrRegionMap,
} from '../types'
import { inferDeliveryType, parseCourierRank, parseDeliveryType } from './haulTypes'
import {
  parseGiverName,
  parseRewardAmount,
  parseRewardAmountFromFull,
  pickBestRewardText,
  reconstructPackageTitle,
} from './ocrEnhance'
import { createEmptyObjective, DEFAULT_PACKAGE_ITEM, formatPackages } from './objectives'
import {
  clampRegionMap,
  cropImageRegion,
  loadOcrRegions,
  OCR_REGION_IDS,
  OCR_REGION_LABELS,
} from './ocrRegions'
import {
  COLLECT_VERB,
  DELIVER_VERB,
  parseBriefingHints,
  parsePackageLegs,
  type PackageLeg,
} from './packageObjectives'
import { createMission } from './spread'
import {
  matchContractTitle,
  templateGiver,
  translateObjectiveText,
  type ContractTitleMatch,
} from './contractText'
import { loadScmdbDeliveryCatalog } from './scmdbDemo'
import { getLanguagePack, packOcrLanguages } from './languagePack'

export interface OcrProgress {
  status: string
  progress: number
}

export interface OcrRegionTexts {
  title: string
  reward: string
  giver: string
  /** Briefing / contract details (pickup + drop-off hints) */
  info: string
  objectives: string
  full: string
}

type TessWorker = Awaited<ReturnType<typeof createWorker>>

/**
 * Reward crop is already large enough for icon + amount.
 * Run sharp + smooth + ink passes; if they only disagree on 8↔9, keep the 9.
 */
async function readRewardRegion(
  worker: TessWorker,
  bitmap: ImageBitmap,
  rect: Parameters<typeof cropImageRegion>[1],
): Promise<string> {
  const tryCrop = async (enhance: 'none' | 'ink' | 'tophat', smooth: boolean) => {
    const blob = await cropImageRegion(bitmap, rect, 'reward', {
      enhance,
      minEdge: 480,
      smooth,
    })
    try {
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789,. ',
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
      })
      const { data } = await worker.recognize(blob)
      return (data.text ?? '').trim()
    } finally {
      await worker.setParameters({
        tessedit_char_whitelist: '',
        tessedit_pageseg_mode: PSM.AUTO,
      })
    }
  }

  const candidates = [
    await tryCrop('none', false),
    await tryCrop('none', true),
    await tryCrop('ink', false),
    await tryCrop('tophat', true),
  ]
  return pickBestRewardText(candidates)
}

type TessPage = Awaited<ReturnType<TessWorker['recognize']>>['data']

/** Lines Tesseract is fairly sure of — drops glare blotches read as letters. */
const CONFIDENT_LINE = 60

function pageLines(page: TessPage) {
  return (page.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
}

/** Letters and digits in confidently read words, weighted by confidence. */
function readQuality(page: TessPage): number {
  let score = 0
  for (const line of pageLines(page)) {
    for (const w of line.words) {
      if (w.confidence < CONFIDENT_LINE) continue
      score += (w.text.replace(/[^\p{L}\p{N}]/gu, '').length * w.confidence) / 100
    }
  }
  return score
}

/**
 * Plain crop, then a glare-proof crop; keeps whichever read more text with
 * confidence. Glare blooms hide whole lines in the plain pass.
 */
async function readTextRegion(
  worker: TessWorker,
  bitmap: ImageBitmap,
  rect: Parameters<typeof cropImageRegion>[1],
  key: OcrRegionId,
): Promise<string> {
  const shortLine = key === 'giver'
  let best = { score: -1, text: '' }
  for (const enhance of ['none', shortLine ? 'tophat' : 'flatten'] as const) {
    const blob = await cropImageRegion(bitmap, rect, key, { enhance })
    const { data } = await worker.recognize(blob, {}, { text: true, blocks: true })
    const score = readQuality(data)
    if (score <= best.score) continue
    const text = shortLine
      ? pageLines(data)
          .filter((l) => l.confidence >= CONFIDENT_LINE)
          .map((l) => l.text.trim())
          .join('\n')
      : (data.text ?? '').trim()
    best = { score, text }
  }
  return best.text
}

export async function readMissionImage(
  file: File | Blob,
  onProgress?: (p: OcrProgress) => void,
  regions?: OcrRegionMap,
): Promise<{ text: string; missions: Mission[]; regions: OcrRegionTexts }> {
  const map = clampRegionMap(regions ?? loadOcrRegions())
  const bitmap = await createImageBitmap(file)

  // One continuum for the whole image: full pass + each region (not per Tesseract call).
  const phaseCount = 1 + OCR_REGION_IDS.length
  let phaseIndex = 0
  let phaseLabel = 'Starting OCR…'
  let lastProgress = 0
  const report = (local = 0) => {
    const frac = Math.min(1, Math.max(0, local))
    // Never go backwards when a region runs multiple recognize passes.
    const progress = Math.max(
      lastProgress,
      Math.min(0.99, (phaseIndex + frac) / phaseCount),
    )
    lastProgress = progress
    onProgress?.({ status: phaseLabel, progress })
  }

  const worker = await createWorker(packOcrLanguages(getLanguagePack()), 1, {
    logger: (m) => {
      if (typeof m.progress === 'number') report(m.progress)
    },
  })

  try {
    const texts: OcrRegionTexts = {
      title: '',
      reward: '',
      giver: '',
      info: '',
      objectives: '',
      full: '',
    }

    phaseIndex = 0
    phaseLabel = 'Reading image…'
    report(0)
    const fullResult = await worker.recognize(file)
    texts.full = (fullResult.data.text ?? '').trim()

    let step = 0
    for (const key of OCR_REGION_IDS) {
      phaseIndex = 1 + step
      phaseLabel = `Reading ${OCR_REGION_LABELS[key]}…`
      report(0)
      try {
        if (key === 'reward') {
          texts.reward = await readRewardRegion(worker, bitmap, map.reward)
        } else {
          texts[key] = await readTextRegion(worker, bitmap, map[key], key)
        }
      } catch {
        texts[key] = ''
      }
      step += 1
    }
    onProgress?.({ status: 'Parsing…', progress: 1 })

    const debugDump = [
      '--- FULL ---',
      texts.full || '(empty)',
      ...OCR_REGION_IDS.map(
        (k) => `--- ${OCR_REGION_LABELS[k].toUpperCase()} ---\n${texts[k] || '(empty)'}`,
      ),
    ].join('\n\n')

    bitmap.close()
    return { text: debugDump, missions: parseRegionTexts(texts), regions: texts }
  } finally {
    await worker.terminate()
  }
}

export function parseRegionTexts(texts: OcrRegionTexts): Mission[] {
  const mission = parsePackageContract(texts)
  return mission ? [mission] : []
}

/** Pasted contract text (or a whole-screen OCR dump). */
export function parseMissionText(text: string): Mission[] {
  return parseRegionTexts({
    title: '',
    reward: '',
    giver: '',
    info: '',
    objectives: '',
    full: text.replace(/\r/g, '\n'),
  })
}

const HAS_OBJECTIVE = new RegExp(`${DELIVER_VERB}|${COLLECT_VERB}`, 'i')

function parsePackageContract(texts: OcrRegionTexts): Mission | null {
  const full = translateObjectiveText(texts.full.trim())
  const titleText = texts.title.trim()
  const crop = translateObjectiveText(texts.objectives.trim())

  const hints = {
    ...parseBriefingHints(full),
    ...parseBriefingHints(texts.info),
  }
  let legs = crop && HAS_OBJECTIVE.test(crop) ? parsePackageLegs(crop, hints) : []
  if (!legs.length) legs = parsePackageLegs(full, hints)
  if (!legs.length) return null

  const rawTitle = reconstructPackageTitle(titleText) || firstTitleLine(full)
  const parsedGiver =
    parseGiverName(texts.giver, { regionCrop: true }) ??
    parseGiverName(full, { regionCrop: false })
  const giver =
    texts.giver
      .split('\n')
      .map(knownGiver)
      .find(Boolean) ?? (parsedGiver && (knownGiver(parsedGiver) ?? parsedGiver))
  const contract = rawTitle ? matchTitle(rawTitle, giver) : null
  // The matched contract's type is inferred from SCMDB names, so it only wins
  // when it places at least as many legs as the looser fallback.
  const candidates = [
    parseDeliveryType(titleText) ?? parseDeliveryType(full),
    parseDeliveryType(contract?.deliveryType ?? ''),
    inferDeliveryType(0, 0, rawTitle),
  ].filter((t, i, all): t is DeliveryType => Boolean(t) && all.indexOf(t) === i)
  const shape = declaredStopShape(rawTitle || full, full, contract, legs.length)
  let best: ResolvedLegs | null = null
  for (const type of candidates) {
    const resolved = resolveLegs(legs, type, shape)
    if (!best || resolved.placed > best.placed) best = resolved
  }
  if (!best?.objectives.length) return null
  const { deliveryType, anchors } = best

  const list = best.objectives
  const total = list.reduce((sum, o) => sum + o.total, 0)
  const pickupIds = [...new Set(list.map((o) => o.pickups[0].locationId))]
  const dropoffIds = [...new Set(list.map((o) => o.dropoffs[0].locationId))]
  const items = [...new Set(list.map((o) => o.item))]
  const destLabel =
    dropoffIds.length > 1
      ? `${dropoffIds.length} stops`
      : anchors.find((a) => a.id === dropoffIds[0])?.shortName ?? 'drop-off'

  return createMission({
    name: rawTitle || `${formatPackages(total)} → ${destLabel}`,
    deliveryType,
    rank: parseCourierRank(titleText || full),
    giver: giver ?? contract?.giver,
    item: items.length === 1 ? items[0] : DEFAULT_PACKAGE_ITEM,
    total,
    rewardAuec: parseRewardAmount(texts.reward) ?? parseRewardAmountFromFull(full),
    pickupIds,
    dropoffIds,
    source: 'ocr',
    objectives: list,
  })
}

type ResolvedLegs = {
  deliveryType: DeliveryType
  objectives: MissionObjective[]
  anchors: Location[]
  /** Legs whose pickup and drop-off both resolved */
  placed: number
}

type StopShape = {
  pickups?: number
  dropoffs?: number
  multiPickups: boolean
  multiDropoffs: boolean
}

/** Stop counts the contract declares, so repeated “Campsite” lines can be split or kept together. */
function declaredStopShape(
  title: string,
  full: string,
  contract: ContractTitleMatch | null,
  legCount: number,
): StopShape {
  const text = `${title}\n${full}`
  const templates = contract?.templates ?? []
  let pickups = declaredCount(
    templates.map((t) => t.pickups),
    legCount,
  )
  let dropoffs = declaredCount(
    templates.map((t) => t.dropoffs),
    legCount,
  )
  const multiTo = text.match(/MULTI-TO-(\d)/i)
  if (dropoffs == null && multiTo && Number(multiTo[1]) > 1) dropoffs = Number(multiTo[1])
  if (dropoffs == null && /three different destinations/i.test(text)) dropoffs = 3
  if (/MULTI-TO-MULTI/i.test(text)) {
    pickups = pickups ?? undefined
    dropoffs = dropoffs ?? undefined
  }
  return {
    pickups,
    dropoffs,
    multiPickups: (pickups ?? 0) > 1 || /PICKUP LOCATIONS|multiple points/i.test(text),
    multiDropoffs: (dropoffs ?? 0) > 1 || /DROPOFF LOCATIONS|different destinations/i.test(text),
  }
}

function declaredCount(counts: number[], legCount: number): number | undefined {
  const valid = counts.filter((n) => Number.isFinite(n) && n > 0)
  if (!valid.length) return undefined
  const unique = [...new Set(valid)]
  if (unique.length === 1) return unique[0]
  return Math.min(Math.max(legCount, 1), Math.max(...unique))
}

type ResolvedLeg = { leg: PackageLeg; pickup: Location; dropoff: Location }

/**
 * The game names every procedural campsite “Campsite”. On a multi-stop side,
 * repeated unlisted names are separate places unless the contract’s stop count
 * only fits when some of those lines share a place.
 */
function separateRepeatedCustomStops(rows: ResolvedLeg[], side: 'pickup' | 'dropoff', shape: StopShape) {
  const declared = side === 'pickup' ? shape.pickups : shape.dropoffs
  const multi = side === 'pickup' ? shape.multiPickups : shape.multiDropoffs
  if (!multi && !(declared && declared > 1)) return
  const catalog = new Set(
    rows.map((row) => row[side].id).filter((id) => !isCustomLocationId(id)),
  )
  const customRows = rows.filter((row) => isCustomLocationId(row[side].id))
  if (!customRows.length) return
  const bases: string[] = []
  const rowsByBase = new Map<string, ResolvedLeg[]>()
  for (const row of customRows) {
    const base = parseCustomLocationId(row[side].id).base
    const list = rowsByBase.get(base)
    if (list) list.push(row)
    else {
      bases.push(base)
      rowsByBase.set(base, [row])
    }
  }
  let slotsLeft = declared && declared > 1 ? Math.max(1, declared - catalog.size) : customRows.length
  for (const base of bases) {
    const list = rowsByBase.get(base) ?? []
    const instances = Math.min(list.length, Math.max(1, slotsLeft))
    const places: Location[] = []
    list.forEach((row, index) => {
      const loc = row[side]
      if (index < instances) {
        const next = index === 0 ? loc : customStopInstance(loc, index + 1)
        places.push(next)
        row[side] = next
        return
      }
      row[side] = places[0] ?? loc
    })
    slotsLeft = Math.max(0, slotsLeft - instances)
  }
}

/** One objective per package route; repeated legs add to the count. */
function resolveLegs(legs: PackageLeg[], deliveryType: DeliveryType, shape: StopShape): ResolvedLegs {
  const scope = haulScopeOf(deliveryType)
  const anchors: Location[] = []
  const matchFor = (): HaulMatchContext => ({ scope, anchors: [...anchors] })
  const ctx = createLocationResolveCtx({ nyxOnDuplicate: false })
  const resolve = (raw: string) => {
    const loc = resolveContractLocation(raw, ctx, matchFor())
    if (loc && !anchors.some((a) => a.id === loc.id)) anchors.push(loc)
    return loc
  }

  const rows: ResolvedLeg[] = []
  for (const leg of legs) {
    const pickup = resolve(leg.pickupRaw)
    const dropoff = resolve(leg.dropoffRaw)
    if (!pickup || !dropoff || pickup.id === dropoff.id) continue
    rows.push({ leg, pickup, dropoff })
  }
  separateRepeatedCustomStops(rows, 'pickup', shape)
  separateRepeatedCustomStops(rows, 'dropoff', shape)
  anchors.length = 0
  for (const row of rows) {
    if (!anchors.some((a) => a.id === row.pickup.id)) anchors.push(row.pickup)
    if (!anchors.some((a) => a.id === row.dropoff.id)) anchors.push(row.dropoff)
  }

  const objectives = new Map<string, MissionObjective>()
  let placed = 0
  for (const row of rows) {
    const { leg, pickup, dropoff } = row
    if (pickup.id === dropoff.id) continue
    placed += 1
    const item = leg.item || DEFAULT_PACKAGE_ITEM
    const key = `${item.toLowerCase()}|${pickup.id}|${dropoff.id}`
    const existing = objectives.get(key)
    if (existing) {
      existing.total += leg.count
      existing.pickups[0].count += leg.count
      existing.dropoffs[0].count += leg.count
      continue
    }
    objectives.set(
      key,
      createEmptyObjective({
        item,
        total: leg.count,
        pickups: [{ locationId: pickup.id, count: leg.count, confirmed: false }],
        dropoffs: [{ locationId: dropoff.id, count: leg.count }],
      }),
    )
  }
  return { deliveryType, objectives: [...objectives.values()], anchors, placed }
}

/** OCR look-alikes folded together so “Fti Courier” still finds “FTL Courier”. */
function giverKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[!|1i]/g, 'l')
    .replace(/0/g, 'o')
    .replace(/[^\p{L}\p{N}]/gu, '')
}

/** Snap a read giver line to a contract giver, allowing a few misread letters. */
function knownGiver(raw: string): string | undefined {
  const key = giverKey(raw)
  if (key.length < 3) return undefined
  let best: { name: string; dist: number } | undefined
  for (const t of loadScmdbDeliveryCatalog().deliveries) {
    for (const name of new Set([templateGiver(t), t.giver])) {
      if (!name) continue
      const dist = editDistance(key, giverKey(name))
      if (dist <= Math.floor(key.length / 5) && (!best || dist < best.dist)) best = { name, dist }
    }
  }
  return best?.name
}

function matchTitle(title: string, giver?: string): ContractTitleMatch | null {
  return matchContractTitle(title, loadScmdbDeliveryCatalog().deliveries, giver)
}

/** First header-looking line of pasted text, e.g. “COURIER NEEDED (MULTI-TO-3)”. */
function firstTitleLine(text: string): string | undefined {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !HAS_OBJECTIVE.test(l.slice(0, 8)))
  const known = lines.slice(0, 12).find((l) => matchTitle(l))
  const line = known ?? lines.find((l) => /courier|deliver|package|parcel|errand|covalex|ftl/i.test(l))
  return line ? reconstructPackageTitle(line) : undefined
}
