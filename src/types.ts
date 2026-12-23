export type LocationBody = string

export interface Location {
  id: string
  name: string
  shortName: string
  body: LocationBody
  type: 'city' | 'outpost' | 'station' | 'rest' | 'landing'
  /** Position in Gm (UEX meters / 1e9) for routing — same unit as sc-hauling.tools */
  x: number
  y: number
  z: number
  system?: string
  aliases?: string[]
  /**
   * Exterior loading dock / zero-G freight elevator (UEX `has_loading_dock`).
   * True only when UEX reports a loading dock at this place.
   */
  hasExteriorElevator?: boolean
  /** Custom stop whose position is only a guess near its mission's other stops. */
  unplaced?: boolean
}

export interface Ship {
  id: string
  name: string
  manufacturer: string
  cargoScu: number
  containerSizes?: number[]
}

/** How far apart a delivery's stops may be (rank is separate in the title). */
export type DeliveryType =
  | 'Local Delivery'
  | 'Planetary Delivery'
  | 'Stellar Delivery'
  | 'Interstellar Delivery'

/** Courier contractor standings (FTL, Red Wind, Ling, …). Covalex uses hauling ranks. */
export type CourierRank =
  | 'Applicant'
  | 'Jr. Contractor'
  | 'Contractor'
  | 'Sr. Contractor'
  | 'Veteran Contractor'
  | 'Head Contractor'
  | 'Elite Contractor'

export interface MissionStop {
  locationId: string
  /** Planned or confirmed packages at this stop */
  count: number
  /** User confirmed actual amount on site — following stops re-spread around this */
  confirmed?: boolean
}

/** One package line within a mission (source of truth for what moves where). */
export interface MissionObjective {
  id: string
  /** Package name from the contract, e.g. "Package" or "Medical Supplies" */
  item: string
  /** Packages in this line */
  total: number
  pickups: MissionStop[]
  dropoffs: MissionStop[]
  /**
   * Per-stop pickup count is unknown. Only the total was given, so the counts
   * are a calculated balance. False means the amounts were entered.
   */
  pickupAuto?: boolean
  /** Same as pickupAuto, for dropoff counts. */
  dropoffAuto?: boolean
  /**
   * Marker name when it differs from the contract board, or a load-position note.
   * A filled note is shown as the package name on the route.
   */
  loadNote?: string
}

export interface Mission {
  id: string
  /** Short label e.g. c01, c02 — stable while the mission is in the list */
  code: string
  name: string
  /** Title matches the generated contract name, so a share can rebuild it. */
  nameAuto?: boolean
  /** Delivery reach: Local, Planetary, Stellar, Interstellar */
  deliveryType: DeliveryType
  /** Contract rank: Applicant, Jr. Contractor, … (or a hauling rank for Covalex) */
  rank?: CourierRank | string
  /** Contract giver / org from OCR */
  giver?: string
  /** Aggregated from objectives (first / joined) for list display */
  item?: string
  rewardAuec?: number
  /** Packages across all objectives */
  total: number
  /** Flattened from objectives for legacy UI / amend helpers */
  pickups: MissionStop[]
  dropoffs: MissionStop[]
  /** Package lines — source of truth when present */
  objectives: MissionObjective[]
  source: 'manual' | 'ocr' | 'demo'
  /** SCMDB contract the title came from, so a language pack can re-render it */
  templateId?: string
  /** When false, listed but skipped by routing. Default true. */
  enabled?: boolean
  /** Distance readings that locate this contract's custom stops, by stop id. */
  places?: Record<string, MissionPlace>
}

/** In-game marker distance to an unknown stop, read while at a known one. */
export interface PlaceReading {
  fromId: string
  km: number
}

/**
 * Campsites and similar stops spawn somewhere new for every contract, so their
 * position lives on the mission rather than in the location catalog.
 */
export interface MissionPlace {
  readings: PlaceReading[]
}

/** Normalized OCR crop rectangles (fractions of image width/height). */
export interface OcrRegionRect {
  x: number
  y: number
  w: number
  h: number
}

export type OcrRegionId = 'title' | 'reward' | 'giver' | 'info' | 'objectives'

export type OcrRegionMap = Record<OcrRegionId, OcrRegionRect>

export type StopKind = 'pickup' | 'dropoff'

export interface RouteStop {
  missionId: string
  missionName: string
  kind: StopKind
  locationId: string
  locationName: string
  cargoDelta: number
  cargoAfter: number
  legDistance: number
  trip: number
  stopRemaining?: number
  item?: string
  confirmed?: boolean
  /** Count was split across stops automatically and has not been confirmed on site. */
  balanced?: boolean
  /** Copied from the package line for display. */
  loadNote?: string
}

/** Consecutive route actions at the same place, collapsed for display */
export interface RouteLocationGroup {
  locationId: string
  locationName: string
  trip: number
  legDistance: number
  /** Leg runs to or from a stop that has not been located yet. */
  approx?: boolean
  actions: RouteStop[]
  totalLoad: number
  totalDrop: number
}

export interface OptimizedRoute {
  selectedMissionIds: string[]
  skippedMissionIds: string[]
  stops: RouteStop[]
  totalDistance: number
  totalReward: number
  totalPackages: number
  /** Packages that fit at once; 0 means unlimited */
  capacity: number
  tripCount: number
  method: 'exact' | 'heuristic' | 'multitrip' | 'following'
  peakLoad: number
}
