import { useEffect, useMemo, useRef, useState } from 'react'
import { FieldClearButton } from './FieldClearButton'

interface Props {
  /** Known package names (defaults + items already on missions) */
  suggestions: string[]
  value: string
  onChange: (name: string) => void
  idPrefix?: string
}

function matchScore(name: string, q: string): number {
  const n = name.toLowerCase()
  if (n === q) return 0
  if (n.startsWith(q)) return 1
  const idx = n.indexOf(q)
  if (idx >= 0) return 2 + idx
  return -1
}

export function ItemPicker({ suggestions, value, onChange, idPrefix = 'item' }: Props) {
  const [focused, setFocused] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const q = value.trim().toLowerCase()

  useEffect(() => {
    if (!focused) return
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setFocused(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFocused(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [focused])

  const matches = useMemo(() => {
    const unique = [...new Set(suggestions.map((s) => s.trim()).filter(Boolean))]
    if (!q) return unique.slice(0, 8)
    return unique
      .map((name) => ({ name, score: matchScore(name, q) }))
      .filter((m) => m.score >= 0 && m.name.toLowerCase() !== q)
      .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
      .slice(0, 8)
      .map((m) => m.name)
  }, [suggestions, q])

  return (
    <div className="commodity-picker field" ref={rootRef}>
      <span>Item</span>
      <div className="commodity-picker-bar">
        <div className="field-input-wrap">
          <input
            id={`${idPrefix}-search`}
            type="text"
            className="commodity-picker-search"
            value={value}
            placeholder="Package"
            onChange={(e) => {
              onChange(e.target.value)
              setFocused(true)
            }}
            onFocus={() => setFocused(true)}
            autoComplete="off"
            spellCheck={false}
          />
          <FieldClearButton
            visible={Boolean(value.trim())}
            label="Clear item"
            onClear={() => {
              onChange('')
              setFocused(true)
            }}
          />
        </div>
      </div>

      {focused && matches.length > 0 && (
        <ul className="commodity-picker-closest" role="listbox" aria-label="Item suggestions">
          {matches.map((name) => (
            <li key={name}>
              <button
                type="button"
                role="option"
                aria-selected={value === name}
                className={value === name ? 'active' : undefined}
                onClick={() => {
                  onChange(name)
                  setFocused(false)
                }}
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
