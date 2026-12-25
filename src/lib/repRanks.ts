/**
 * Rank ladders, lowest rank first, with the total reputation each rank starts at.
 * Hauling, Security, Bounty Hunting, Technician, Wikelo and Recco Battaglia
 * thresholds are printed in the game's rank names (`Rookie [200+]`). The
 * contractor and guild ladders have no printed numbers, so those come from the
 * 5.0 tables on citadelsc.com.
 */
export interface RepRank {
  name: string
  at: number
}

function ladder(...ranks: Array<[string, number]>): RepRank[] {
  return ranks.map(([name, at]) => ({ name, at }))
}

const CONTRACTOR = ladder(
  ['Applicant', 0],
  ['Jr. Contractor', 350],
  ['Contractor', 750],
  ['Sr. Contractor', 1_650],
  ['Veteran Contractor', 4_800],
  ['Head Contractor', 10_250],
  ['Elite Contractor', 21_150],
)

const GUILD = ladder(
  ['Applicant', 0],
  ['Jr. Contractor', 650],
  ['Contractor', 1_550],
  ['Sr. Contractor', 2_600],
  ['Veteran Contractor', 3_750],
  ['Head Contractor', 5_050],
)

const HAULING = ladder(
  ['Trainee', 0],
  ['Rookie', 200],
  ['Junior', 500],
  ['Member', 950],
  ['Experienced', 2_650],
  ['Senior', 7_400],
  ['Master', 16_600],
)

const SECURITY = ladder(
  ['Applicant', 0],
  ['Security Trainee', 1],
  ['Jr. Security Contractor', 5_000],
  ['Security Contractor', 30_000],
  ['Sr. Security Contractor', 120_000],
  ['Lead Security Contractor', 480_000],
  ['Elite Security Contractor', 1_600_000],
)

const BOUNTY_GUILD = ladder(
  ['Applicant', 0],
  ['Probationary Guild Member', 500],
  ['Junior Guild Member', 1_050],
  ['Guild Member', 2_100],
  ['Senior Guild Member', 17_200],
  ['Veteran Guild Member', 53_750],
  ['Guild Steward', 128_550],
)

const TRACKER = ladder(
  ['Applicant', 0],
  ['Tracker Trainee', 1],
  ['Associate Tracker', 5_000],
  ['Tracker', 30_000],
  ['Advanced Tracker', 120_000],
  ['Senior Tracker', 480_000],
  ['Master Tracker', 1_600_000],
)

const TECHNICIAN = ladder(
  ['Applicant', 0],
  ['Technician-in-Training', 1],
  ['Jr. Technician', 3_000],
  ['Technician', 9_000],
  ['Sr. Technician', 27_000],
  ['Master Technician', 81_000],
)

const RECCO = ladder(
  ['Prospective Associate', 0],
  ['Associate', 2_400],
  ['Trusted Associate', 6_000],
  ['Prestige 1', 10_800],
  ['Prestige 2', 30_000],
  ['Prestige 3', 69_600],
)

const WIKELO = ladder(
  ['New Customer', 0],
  ['Very Good Customer', 340],
  ['Very Best Customer', 999],
)

/** Factions whose only track has its own ladder. */
const FACTION_LADDERS: Record<string, RepRank[]> = {
  reccobattaglia: RECCO,
  wikeloemporium: WIKELO,
}

/** Guilds whose Standing track stops at Head Contractor. */
const CONTRACTOR_GUILDS = new Set([
  'academyofscience',
  'academyofsciences',
  'interstellartransportguild',
  'mercenaryguild',
  'unitedresourceworkers',
])

export const ALL_RANK_NAMES = [
  ...new Set(
    [CONTRACTOR, HAULING, SECURITY, BOUNTY_GUILD, TRACKER, TECHNICIAN, RECCO, WIKELO]
      .flat()
      .map((rank) => rank.name),
  ),
]

export const HAULING_RANK_NAMES = HAULING.map((rank) => rank.name)
export const CONTRACTOR_RANK_NAMES = CONTRACTOR.map((rank) => rank.name)

/** `hint` is any rank text from the page; it separates the two bounty ladders. */
export function repLadder(track: string, faction = '', hint: string | string[] = ''): RepRank[] {
  const key = faction.toLowerCase().replace(/[^a-z0-9]/g, '')
  const own = FACTION_LADDERS[key]
  if (own) return own
  const hay = (Array.isArray(hint) ? hint.join(' ') : hint).toLowerCase()
  if (track === 'Hauling') return HAULING
  if (track === 'Security') return SECURITY
  if (track === 'Bounty Hunting') return hay.includes('tracker') ? TRACKER : BOUNTY_GUILD
  if (track === 'Technician') return TECHNICIAN
  return CONTRACTOR_GUILDS.has(key) ? GUILD : CONTRACTOR
}

export function rankIndexOf(ranks: RepRank[], rank: string): number {
  const key = rank.replace(/\s+/g, ' ').trim().toLowerCase()
  return key ? ranks.findIndex((item) => item.name.toLowerCase() === key) : -1
}
