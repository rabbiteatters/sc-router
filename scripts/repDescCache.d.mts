export interface RepDossier {
  name: string
  description: string
  area: string
  focus: string
  founded: string
  headquarters: string
  leadership: string
}

export function factionDescKey(name: string): string
export function ensureRepDescriptions(): Promise<string>
export function cachedRepDescription(name: string): RepDossier | null
