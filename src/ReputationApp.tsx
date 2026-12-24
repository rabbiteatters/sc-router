import { useEffect, useRef, useState } from 'react'
import { FactionRepPanel } from './components/FactionRepPanel'
import {
  fetchLatestScreenshot,
  fetchScreenshotFile,
  fetchScreenshotStatus,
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
  type FactionRepStore,
} from './lib/repStore'

function imageFiles(files: Array<File | Blob | null | undefined>): File[] {
  return files.filter((file): file is File => {
    if (!(file instanceof File)) return false
    return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)
  })
}

export function ReputationApp() {
  const [store, setStore] = useState<FactionRepStore>(() =>
    loadFactionReps(canonicalFactionName),
  )
  const [watching, setWatching] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const busyRef = useRef(false)
  const pendingFileRef = useRef<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const handlePrintScreenFileRef = useRef<(file: File) => Promise<void>>(async () => {})
  const scanDroppedImagesRef = useRef<(files: File[]) => Promise<void>>(async () => {})

  useEffect(() => {
    void loadStoredLanguagePack().then((pack) => {
      if (pack) setLanguagePack(pack)
    })
  }, [])

  async function scanFactionRep(file: File | Blob, screenshot?: string) {
    if (busyRef.current) {
      if (file instanceof File) pendingFileRef.current = file
      return
    }
    setBusy(true)
    busyRef.current = true
    setStatus('Scanning Reputation & Career…')
    try {
      const reading = await readFactionRepImage(file, (progress) => {
        setStatus(progress.status)
      })
      if (!reading.isRepPage || !reading.faction) {
        setStatus('Could not read faction reputation from that screenshot')
        return
      }
      const faction = canonicalFactionName(reading.faction) || reading.faction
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
      setStatus(summary)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Reputation scan failed')
    } finally {
      setBusy(false)
      busyRef.current = false
      const pending = pendingFileRef.current
      pendingFileRef.current = null
      if (pending) void handlePrintScreenFileRef.current(pending)
    }
  }

  async function handlePrintScreenFile(file: File) {
    if (busyRef.current) {
      pendingFileRef.current = file
      return
    }
    if (await imageLooksLikeRepPage(file)) {
      await scanFactionRep(file, file.name)
      return
    }
    setStatus('Print Screen captured, but that shot is not the Reputation & Career page')
  }

  async function scanLatestScreenshot() {
    try {
      const file = await fetchLatestScreenshot()
      if (!file) {
        setStatus('No Star Citizen screenshot found yet')
        return
      }
      await handlePrintScreenFile(file)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not scan the latest screenshot')
    }
  }

  async function scanDroppedImages(files: File[]) {
    if (!files.length) return
    for (const file of files) {
      if (await imageLooksLikeRepPage(file)) {
        await scanFactionRep(file, file.name)
      } else {
        setStatus('That image is not the Reputation & Career page')
      }
    }
  }

  useEffect(() => {
    handlePrintScreenFileRef.current = handlePrintScreenFile
    scanDroppedImagesRef.current = scanDroppedImages
  })

  useEffect(() => {
    void fetchScreenshotStatus().then((next) => {
      setWatching(Boolean(next?.watching))
    })
    const stop = watchGameScreenshots((event) => {
      void fetchScreenshotFile(event)
        .then((file) => handlePrintScreenFileRef.current(file))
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
      void scanDroppedImagesRef.current(files)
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
      <header className="rep-topbar">
        <div>
          <p className="brand">SC Faction Reputation</p>
          <p className="tagline">
            Reputation & Career scans · Print Screen, Scan latest, drop, or paste
          </p>
        </div>
        <button
          type="button"
          className="ghost"
          disabled={busy}
          onClick={() => void scanLatestScreenshot()}
        >
          {busy ? 'Scanning…' : 'Scan latest'}
        </button>
      </header>

      <main className="rep-shell">
        <section
          className={`panel rep-drop${dragOver ? ' is-over' : ''}`}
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
            void scanDroppedImages(imageFiles([...event.dataTransfer.files]))
          }}
        >
          <div className="panel-head">
            <h2>Scan a screenshot</h2>
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              Choose image
            </button>
          </div>
          <p className="hint tight">
            {watching
              ? 'Open Reputation & Career, then press Print Screen. Drop or paste a Rep screenshot here too.'
              : 'Print Screen scanning needs the local app. You can still drop or paste a Rep screenshot.'}
          </p>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              const files = imageFiles([...(event.target.files ?? [])])
              event.target.value = ''
              void scanDroppedImages(files)
            }}
          />
        </section>

        <FactionRepPanel
          store={store}
          watching={watching}
          busy={busy}
          status={status}
          onScanLatest={() => void scanLatestScreenshot()}
          showScanButton={false}
        />
      </main>
    </div>
  )
}
