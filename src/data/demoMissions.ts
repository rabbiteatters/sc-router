import { createMission, formatDemoMissionCode } from '../lib/spread'
import { ensureLocation } from '../store/catalog'
import type { Mission } from '../types'

function loc(...names: string[]): string[] {
  return names.map((n) => ensureLocation(n).id)
}

type DemoSeed = Omit<
  Parameters<typeof createMission>[0],
  'code' | 'source' | 'id'
>

/** Sample courier runs — resolved against live location catalog. */
function demoSeeds(): DemoSeed[] {
  return [
    {
      name: '(DEMO) COURIER NEEDED (MULTI-TO-3) – EXP: E',
      deliveryType: 'Planetary Delivery',
      giver: 'FTL Courier',
      rank: 'Jr. Contractor',
      item: 'Package',
      total: 3,
      rewardAuec: 35750,
      pickupIds: loc('Lorville'),
      dropoffIds: loc('HDMS-Edmond', 'HDMS-Oparei', 'HDMS-Pinewood'),
    },
    {
      name: '(DEMO) Long Distance Covalex Delivery Stanton',
      deliveryType: 'Stellar Delivery',
      giver: 'Covalex Independent Contractors',
      rank: 'Jr. Contractor',
      item: 'Package',
      total: 3,
      rewardAuec: 86750,
      pickupIds: loc('Everus Harbor'),
      dropoffIds: loc('Port Tressler'),
    },
    {
      name: '(DEMO) Red Wind Easy Package Recovery',
      deliveryType: 'Stellar Delivery',
      giver: 'Red Wind Linehaul',
      rank: 'Jr. Contractor',
      item: 'Package',
      total: 2,
      rewardAuec: 42750,
      pickupIds: loc('Seraphim Station'),
      dropoffIds: loc('Area18'),
    },
    {
      name: '(DEMO) COURIER NEEDED (MULTI-TO-1) – EXP: E',
      deliveryType: 'Planetary Delivery',
      giver: 'FTL Courier',
      rank: 'Applicant',
      item: 'Package',
      total: 2,
      rewardAuec: 24500,
      pickupIds: loc('HDMS-Stanhope', 'HDMS-Hadley'),
      dropoffIds: loc('Lorville'),
    },
  ]
}

export const DEMO_MISSION_COUNT = 4

/** One demo sample by index (wraps). Pass `code` when appending to an existing list. */
export function createDemoMission(index: number, code?: string): Mission {
  const seeds = demoSeeds()
  const seed = seeds[((index % seeds.length) + seeds.length) % seeds.length]
  return createMission({
    ...seed,
    code: code ?? formatDemoMissionCode((index % seeds.length) + 1),
    source: 'demo',
  })
}

export function createDemoMissions(): Mission[] {
  return demoSeeds().map((_, i) => createDemoMission(i, formatDemoMissionCode(i + 1)))
}
