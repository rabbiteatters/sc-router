import { useEffect, useRef, useState } from 'react'
import { FactionRepPanel } from './components/FactionRepPanel'
import {
  fetchLatestScreenshot,
  fetchScreenshotFile,
  watchGameScreenshots,
} from './lib/gameScreenshots'
import { loadStoredLanguagePack, setLanguagePack } from './lib/languagePack'
import {
  canonicalFactionName,
  cropFactionLogo,
  imageLooksLikeRepPage,
  readFactionRepImage,
  summarizeRepReading,
} from './lib/repOcr'
import {
  loadFactionReps,
  recordFactionScan,
  saveFactionReps,
  toggleFactionTrack,
  type FactionRepStore,
} from './lib/repStore'

function imageFiles(files: Array<File | Blob | null | undefined>): File[] {
  return files.filter((file): file is File => {
    if (!(file instanceof File)) return false
    return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)
  })
}

export function ReputationApp() {
  const [store, setStore] = useState<FactionRepStore>(() => {
    const loaded = loadFactionReps(canonicalFactionName)
    saveFactionReps(loaded)
    return loaded
  })
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const queueRef = useRef<File[]>([])
  const processingRef = useRef(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const enqueueFilesRef = useRef<(files: File[], source: 'upload' | 'print') => void>(() => {})

  useEffect(() => {
    void loadStoredLanguagePack().then((pack) => {
      if (pack) setLanguagePack(pack)
    })
  }, [])

  async function scanFactionRep(file: File, screenshot?: string, batchLabel = ''): Promise<string> {
    const reading = await readFactionRepImage(file, (progress) => {
      setStatus(batchLabel ? `${batchLabel} · ${progress.status}` : progress.status)
    })
    const faction = canonicalFactionName(reading.faction)
    if (!reading.isRepPage || !faction) {
      return 'Could not read faction reputation from that screenshot'
    }
    const summary = summarizeRepReading({ ...reading, faction })
    const logo = await cropFactionLogo(file)
    setStore((prev) =>
      recordFactionScan(
        prev,
        {
          at: Date.now(),
          faction,
          track: reading.track,
          standing: reading.standing,
          rank: reading.rank,
          nextRank: reading.nextRank,
          progress: reading.progress,
          screenshot,
          logo,
        },
        summary,
      ),
    )
    return summary
  }

  async function processQueue(source: 'upload' | 'print') {
    if (processingRef.current) return
    processingRef.current = true
    setBusy(true)
    let scanned = 0
    let skipped = 0
    let failed = 0
    let lastSummary = ''
    try {
      while (queueRef.current.length) {
        const file = queueRef.current.shift()
        if (!file) break
        const done = scanned + skipped + failed
        const total = done + 1 + queueRef.current.length
        setStatus(total > 1 ? `Scanning ${done + 1} of ${total}…` : 'Scanning Reputation & Career…')
        try {
          if (!(await imageLooksLikeRepPage(file))) {
            skipped++
            continue
          }
          const summary = await scanFactionRep(
            file,
            file.name,
            total > 1 ? `Scanning ${done + 1} of ${total}` : '',
          )
          if (summary.startsWith('Could not read')) failed++
          else {
            scanned++
            lastSummary = summary
          }
        } catch (err) {
          failed++
          lastSummary = err instanceof Error ? err.message : 'Reputation scan failed'
        }
      }
      if (scanned + skipped + failed > 1) {
        const parts = [`Scanned ${scanned} reputation screenshot${scanned === 1 ? '' : 's'}`]
        if (skipped) parts.push(`skipped ${skipped}`)
        if (failed) parts.push(`${failed} unread`)
        setStatus(parts.join(', '))
      } else if (scanned === 1) {
        setStatus(lastSummary)
      } else if (failed === 1) {
        setStatus(lastSummary || 'Could not read faction reputation from that screenshot')
      } else if (skipped === 1) {
        setStatus(
          source === 'print'
            ? 'Print Screen captured, but that shot is not the Reputation & Career page'
            : 'That image is not the Reputation & Career page',
        )
      }
    } finally {
      processingRef.current = false
      setBusy(false)
      if (queueRef.current.length) void processQueue(source)
    }
  }

  function enqueueFiles(files: File[], source: 'upload' | 'print') {
    if (!files.length) return
    queueRef.current.push(...files)
    void processQueue(source)
  }

  async function scanLatestScreenshot() {
    try {
      const file = await fetchLatestScreenshot()
      if (!file) {
        setStatus('No Star Citizen screenshot found yet')
        return
      }
      enqueueFiles([file], 'print')
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not scan the latest screenshot')
    }
  }

  useEffect(() => {
    enqueueFilesRef.current = enqueueFiles
  })

  useEffect(() => {
    const stop = watchGameScreenshots((event) => {
      void fetchScreenshotFile(event)
        .then((file) => enqueueFilesRef.current([file], 'print'))
        .catch((err: unknown) => {
          setStatus(err instanceof Error ? err.message : 'Screenshot scan failed')
        })
    })
    const onPrintScreen = (event: KeyboardEvent) => {
      if (event.key !== 'PrintScreen') return
      setStatus('Print Screen pressed — waiting for the screenshot…')
    }
    const onPaste = (event: ClipboardEvent) => {
      const files = imageFiles(
        [...(event.clipboardData?.items ?? [])]
          .filter((item) => item.type.startsWith('image/'))
          .map((item) => item.getAsFile()),
      )
      if (!files.length) return
      event.preventDefault()
      enqueueFilesRef.current(files, 'upload')
    }
    window.addEventListener('keyup', onPrintScreen)
    window.addEventListener('paste', onPaste)
    return () => {
      stop()
      window.removeEventListener('keyup', onPrintScreen)
      window.removeEventListener('paste', onPaste)
    }
  }, [])

  return (
    <div className="rep-app">
      <div className="atmosphere" aria-hidden />
      <header
        className={`rep-topbar${dragOver ? ' is-over' : ''}`}
        onDragEnter={(event) => {
          event.preventDefault()
          setDragOver(true)
        }}
        onDragOver={(event) => {
          event.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragOver(false)
          enqueueFiles(imageFiles([...event.dataTransfer.files]), 'upload')
        }}
      >
        <div>
          <p className="brand">SC Faction Reputation</p>
          <p className="tagline">
            Reputation & Career scans · Print Screen, Scan latest, drop, paste, or choose several images
          </p>
        </div>
        <div className="rep-scan-actions">
          <button
            type="button"
            className="ghost"
            disabled={busy}
            onClick={() => void scanLatestScreenshot()}
          >
            {busy ? 'Scanning…' : 'Scan latest'}
          </button>
          <button
            type="button"
            className="ghost"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            Scan screenshot
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            const files = imageFiles([...(event.target.files ?? [])])
            event.target.value = ''
            enqueueFiles(files, 'upload')
          }}
        />
      </header>

      <main className="rep-shell">
        <FactionRepPanel
          store={store}
          busy={busy}
          status={status}
          onScanLatest={() => void scanLatestScreenshot()}
          showScanButton={false}
          onToggleTrack={(faction) => setStore((prev) => toggleFactionTrack(prev, faction))}
        />
      </main>
    </div>
  )
}
