/** Well-known community `global.ini` packs, loaded straight from GitHub. */
export interface LanguagePackPreset {
  id: string
  label: string
  group: 'English quality-of-life' | 'Translations'
  /** Repo / folder link — resolved to the pack's global.ini at load time */
  url: string
  note: string
}

const DYMERZ = 'https://github.com/Dymerz/StarCitizen-Localization/tree/main/data/Localization'

export const LANGUAGE_PACK_PRESETS: LanguagePackPreset[] = [
  {
    id: 'starstrings',
    label: 'StarStrings (MrKraken)',
    group: 'English quality-of-life',
    url: 'https://github.com/MrKraken/StarStrings',
    note: 'Rep awards, [BP] tags and cleaner contract titles',
  },
  {
    id: 'sccomplangpack',
    label: 'ScCompLangPack (ExoAE)',
    group: 'English quality-of-life',
    url: 'https://github.com/ExoAE/ScCompLangPack/tree/main/ScCompLangPack',
    note: 'Component size/grade names plus StarStrings contract text',
  },
  {
    id: 'sccomplangpack-remix',
    label: 'ScCompLangPack Remix (BeltaKoda)',
    group: 'English quality-of-life',
    url: 'https://github.com/BeltaKoda/ScCompLangPackRemix/tree/main/LIVE',
    note: 'Component names as type/size/grade prefixes',
  },
  {
    id: 'sccomplangpack-remix2',
    label: 'ScCompLangPack Remix2 (ExoAE)',
    group: 'English quality-of-life',
    url: 'https://github.com/ExoAE/ScCompLangPack/tree/main/ScCompLangPackRemix2',
    note: 'Military-style component names plus blueprint tags',
  },
  ...(
    [
      ['fr', 'Français', 'french_(france)'],
      ['de', 'Deutsch', 'german_(germany)'],
      ['it', 'Italiano', 'italian_(italy)'],
      ['es', 'Español', 'spanish_(spain)'],
      ['pt-br', 'Português (Brasil)', 'portuguese_(brazil)'],
      ['tr', 'Türkçe', 'turkish_(turkey)'],
      ['ko', '한국어', 'korean_(south_korea)'],
    ] as const
  ).map(
    ([id, label, folder]): LanguagePackPreset => ({
      id: `dymerz-${id}`,
      label: `${label} (Dymerz)`,
      group: 'Translations',
      url: `${DYMERZ}/${folder}`,
      note: 'Community translation of the whole game',
    }),
  ),
]

function normalizeRepoLink(url: string): string {
  return url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^(?:www\.)?github\.com\//, '')
    .replace(/\.git$|\/+$/g, '')
}

export function findLanguagePackPreset(url: string | undefined): LanguagePackPreset | undefined {
  if (!url) return undefined
  const norm = normalizeRepoLink(url)
  return LANGUAGE_PACK_PRESETS.find((p) => normalizeRepoLink(p.url) === norm)
}
