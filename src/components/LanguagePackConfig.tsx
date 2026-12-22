import { useMemo, useRef, useState } from 'react'
import { findLanguagePackPreset, LANGUAGE_PACK_PRESETS } from '../data/languagePacks'
import { languagePackPreview } from '../lib/contractText'
import {
  clearStoredLanguagePack,
  fetchGithubLanguagePack,
  packOcrLanguages,
  readLanguagePackFile,
  saveStoredLanguagePack,
  type LanguagePack,
} from '../lib/languagePack'
import { loadScmdbDeliveryCatalog } from '../lib/scmdbDemo'

interface Props {
  pack: LanguagePack | null
  onChange: (next: LanguagePack | null) => void
}

const NONE = ''
const CUSTOM = 'custom'
const FILE = 'file'
const IMPORT = 'import'
const PRESET_GROUPS = [...new Set(LANGUAGE_PACK_PRESETS.map((p) => p.group))]

function packChoice(pack: LanguagePack | null): string {
  if (!pack) return NONE
  if (pack.source.kind === 'file') return FILE
  return findLanguagePackPreset(pack.source.input)?.id ?? CUSTOM
}

export function LanguagePackConfig({ pack, onChange }: Props) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [customOpen, setCustomOpen] = useState(packChoice(pack) === CUSTOM)
  const [url, setUrl] = useState(
    pack?.source.kind === 'github' && packChoice(pack) === CUSTOM ? pack.source.input : '',
  )
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [shownPack, setShownPack] = useState(pack)
  if (pack !== shownPack) {
    setShownPack(pack)
    if (pack?.source.kind === 'github' && packChoice(pack) === CUSTOM) setUrl(pack.source.input)
  }

  const choice = customOpen ? CUSTOM : packChoice(pack)
  const preset =
    pack?.source.kind === 'github' ? findLanguagePackPreset(pack.source.input) : undefined

  const preview = useMemo(
    () => (pack ? languagePackPreview(loadScmdbDeliveryCatalog().deliveries, pack) : null),
    [pack],
  )

  async function load(label: string, task: () => Promise<{ pack: LanguagePack; text: string }>) {
    setBusy(label)
    setError(null)
    try {
      const result = await task()
      await saveStoredLanguagePack(result.pack, result.text).catch(() => {
        /* still usable this session */
      })
      onChange(result.pack)
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    await clearStoredLanguagePack()
    setError(null)
    onChange(null)
  }

  function choose(value: string) {
    setError(null)
    if (value === IMPORT) {
      // Select change counts as a user gesture, so the picker may open.
      fileRef.current?.click()
      return
    }
    if (value === CUSTOM) {
      setCustomOpen(true)
      return
    }
    setCustomOpen(false)
    if (value === NONE) {
      void remove()
      return
    }
    const p = LANGUAGE_PACK_PRESETS.find((x) => x.id === value)
    if (p) void load(`Downloading ${p.label}…`, () => fetchGithubLanguagePack(p.url, p.label))
  }

  function loadCustom() {
    if (!url.trim()) return
    void load('Downloading from GitHub…', () => fetchGithubLanguagePack(url)).then((ok) => {
      if (ok) setCustomOpen(false)
    })
  }

  function refresh() {
    if (pack?.source.kind !== 'github') return
    const input = pack.source.input
    void load(`Updating ${pack.name}…`, () => fetchGithubLanguagePack(input, pack.name))
  }

  const source = pack?.source

  return (
    <section className="language-pack" aria-labelledby="language-pack-title">
      <h3 id="language-pack-title" className="language-pack-title">
        Language pack
      </h3>
      <p className="hint tight">
        Match the <code>global.ini</code> in your game&apos;s{' '}
        <code>LIVE/data/Localization/&lt;language&gt;/</code> folder. Contract titles, givers and
        screenshot reading follow it.
      </p>

      <div className="language-pack-row">
        <select
          aria-label="Community language pack"
          value={choice}
          disabled={Boolean(busy)}
          onChange={(e) => choose(e.target.value)}
        >
          <option value={NONE}>None — stock game text</option>
          {PRESET_GROUPS.map((group) => (
            <optgroup key={group} label={group}>
              {LANGUAGE_PACK_PRESETS.filter((p) => p.group === group).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          ))}
          <optgroup label="Other">
            {source?.kind === 'file' && (
              <option value={FILE} disabled>
                Imported: {source.fileName}
              </option>
            )}
            <option value={IMPORT}>Import from computer…</option>
            <option value={CUSTOM}>GitHub link…</option>
          </optgroup>
        </select>
        <input
          ref={fileRef}
          type="file"
          accept=".ini,text/plain"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            setCustomOpen(false)
            void load(`Reading ${file.name}…`, () => readLanguagePackFile(file))
          }}
        />
      </div>

      {customOpen && (
        <form
          className="language-pack-row"
          onSubmit={(e) => {
            e.preventDefault()
            loadCustom()
          }}
        >
          <input
            type="text"
            inputMode="url"
            aria-label="Language pack GitHub link"
            placeholder="github.com/owner/repo or a link to global.ini"
            value={url}
            autoFocus
            onChange={(e) => setUrl(e.target.value)}
          />
          <button type="submit" className="ghost" disabled={Boolean(busy) || !url.trim()}>
            Load
          </button>
        </form>
      )}

      {busy && <p className="hint tight">{busy}</p>}
      {error && <p className="hint tight language-pack-error">{error}</p>}

      {pack && (
        <div className="language-pack-status">
          <div>
            <strong>{pack.name}</strong>
            <span className="language-pack-meta">
              {' '}
              · {pack.keyCount.toLocaleString()} strings · loaded{' '}
              {new Date(pack.loadedAt).toLocaleDateString()}
            </span>
          </div>
          {preset && <div className="language-pack-meta">{preset.note}</div>}
          <div className="language-pack-meta" title={source?.kind === 'github' ? source.rawUrl : undefined}>
            {source?.kind === 'github' ? source.path : source?.fileName}
          </div>
          {preview && (
            <div className="language-pack-meta">
              {preview.changed} of {preview.total} delivery titles change · screenshots read as{' '}
              {packOcrLanguages(pack).replace(/\+/g, ' + ')}
            </div>
          )}
          {preview?.samples.map((s) => (
            <div key={s.before} className="language-pack-sample">
              <span className="before">{s.before}</span>
              <span className="after">{s.after}</span>
            </div>
          ))}
          <div className="language-pack-actions">
            {source?.kind === 'github' && (
              <button
                type="button"
                className="ghost"
                disabled={Boolean(busy)}
                title="Packs change every patch — fetch the latest file"
                onClick={refresh}
              >
                Update
              </button>
            )}
            <button
              type="button"
              className="ghost danger"
              disabled={Boolean(busy)}
              onClick={() => void remove()}
            >
              Remove
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
