export type RepOrgKind = 'Guild' | 'Faction'

const GUILDS = new Set([
  'Academy of Science',
  'Academy of Sciences',
  'Bounty Hunters Guild',
  'Imperial Sports Federation',
  'Interstellar Transport Guild',
  'Mercenary Guild',
  'The Council',
  'United Resource Workers',
])

/** Factions that belong to each guild. */
const GUILD_FACTIONS: Record<string, string[]> = {
  'Academy of Science': ['Highpoint Wilderness Specialists', 'Rayari Incorporated'],
  'Bounty Hunters Guild': ['Crusader Security', 'Hurston Security'],
  'Imperial Sports Federation': ['Wildstar Racing'],
  'Interstellar Transport Guild': [
    'Covalex',
    'FTL Courier',
    'Ling Family Hauling',
    'Red Wind Linehaul',
  ],
  'Mercenary Guild': [
    'Citizens For Prosperity',
    'Eckhart Security',
    'Foxwell Enforcement',
    'Hockrow Agency',
    'InterSec Defense Solutions',
    'Northrock Service Group',
  ],
  'The Council': ['Bit Zeros', 'Dead Saints', 'Headhunters', 'Vaughn'],
  'United Resource Workers': [
    'Adagio Holdings',
    'Cornerstone Developments',
    'Shubin Interstellar',
    'United Wayfarers Club',
  ],
}

const GUILD_OF: Record<string, string> = {
  covalexindependentcontractors: 'Interstellar Transport Guild',
  academyofsciences: 'Academy of Science',
}

for (const [guild, factions] of Object.entries(GUILD_FACTIONS)) {
  GUILD_OF[orgKey(guild)] = guild
  for (const faction of factions) GUILD_OF[orgKey(faction)] = guild
}

function orgKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function guildName(name: string): string {
  const key = orgKey(name)
  if (key === 'academyofscience' || key === 'academyofsciences') return 'Academy of Science'
  for (const guild of GUILDS) {
    if (orgKey(guild) === key) return guild === 'Academy of Sciences' ? 'Academy of Science' : guild
  }
  return ''
}

export function repOrgKind(name: string): RepOrgKind {
  return guildName(name) || orgKey(name).endsWith('guild') ? 'Guild' : 'Faction'
}

/** Guild a faction belongs to. Empty when the faction has no guild. */
export function repGuildTag(name: string): string {
  if (repOrgKind(name) === 'Guild') return ''
  return GUILD_OF[orgKey(name)] ?? ''
}

/** Factions that belong to this guild. */
export function repGuildFactionTags(name: string): string[] {
  const guild = guildName(name) || (repOrgKind(name) === 'Guild' ? name : '')
  if (!guild) return []
  return GUILD_FACTIONS[guild] ?? []
}

/** Local game icon, served from the Star Citizen install when the cache is ready. */
export function factionIconSrc(name: string): string {
  const base = import.meta.env.BASE_URL || '/'
  return `${base}__rep-icons?name=${encodeURIComponent(name)}`
}
