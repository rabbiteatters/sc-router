import { useEffect, useMemo, useRef, useState } from 'react'
import { FactionRepPanel } from './components/FactionRepPanel'
import { RepScanSettingsPanel } from './components/RepScanSettingsPanel'
import {
  canPickFolder,
  captureTime,
  folderPermission,
  folderSource,
  loadShotFolder,
  openLocalSource,
  pickRecent,
  pickShotFolder,
  saveShotFolder,
  shotKey,
  startTicker,
  type Shot,
  type ShotFolder,
  type ShotSource,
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
  loadScanSettings,
  loadSeenShots,
  rememberSeenShot,
  saveScanSettings,
  type RepScanSettings,
} from './lib/repScanSettings'
import {
  loadFactionReps,
  recordFactionScan,
  saveFactionReps,
  toggleFactionTrack,
  type FactionRepStore,
} from './lib/repStore'
import { formatWhen } from './lib/repTime'

const AUTO_SCAN_MS = 2000

type ScanSource = 'upload' | 'print'

interface PickedFolder {
  folder: ShotFolder
  allowed: boolean
}

function imageFiles(files: Array<File | Blob | null | undefined>): File[] {
  return files.filter((file): file is File => {
    if (!(file instanceof File)) return false
    return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)
  })
}

/** Oldest first, so the newest screenshot is the last one read. */
async function readShots(shots: Shot[]): Promise<File[]> {
  const ordered = [...shots].sort((a, b) => a.at - b.at)
  const files = await Promise.all(ordered.map((shot) => shot.read().catch(() => null)))
  return imageFiles(files)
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
  const [settings, setSettings] = useState<RepScanSettings>(loadScanSettings)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [local, setLocal] = useState<ShotSource | null>(null)
  const [picked, setPicked] = useState<PickedFolder | null>(null)
  const [sourceReady, setSourceReady] = useState(false)
  const queueRef = useRef<File[]>([])
  const processingRef = useRef(false)
  const seenRef = useRef<Set<string>>(new Set())
  const fileRef = useRef<HTMLInputElement>(null)
  const enqueueFilesRef = useRef<(files: File[], source: ScanSource) => void>(() => {})

  const pickedSource = useMemo(() => (picked ? folderSource(picked.folder) : null), [picked])
  const source = picked ? (picked.allowed ? pickedSource : null) : local
  const needsPermission = Boolean(picked && !picked.allowed)
  const watching = Boolean(settings.auto && source)

  useEffect(() => {
    void loadStoredLanguagePack().then((pack) => {
      if (pack) setLanguagePack(pack)
    })
  }, [])

  useEffect(() => {
    let cancelled = false
    seenRef.current = loadSeenShots()
    void Promise.all([openLocalSource(), loadShotFolder()]).then(async ([localSource, folder]) => {
      const allowed = folder ? await folderPermission(folder, false) : false
      if (cancelled) return
      setLocal(localSource)
      if (folder) setPicked({ folder, allowed })
      setSourceReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function scanFactionRep(file: File, batchLabel = ''): Promise<string> {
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
          at: captureTime(file.name, file.lastModified),
          faction,
          track: reading.track,
          standing: reading.standing,
          rank: reading.rank,
          nextRank: reading.nextRank,
          progress: reading.progress,
          screenshot: file.name,
          logo,
        },
        summary,
      ),
    )
    return summary
  }

  async function processQueue(from: ScanSource) {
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
        } finally {
          rememberSeenShot(shotKey(file.name, file.lastModified))
        }
      }
      if (scanned + failed === 0 && skipped > 1) {
        setStatus(`None of the ${skipped} screenshots show the Reputation & Career page`)
      } else if (scanned + skipped + failed > 1) {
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
          from === 'print'
            ? 'Print Screen captured, but that shot is not the Reputation & Career page'
            : 'That image is not the Reputation & Career page',
        )
      }
    } finally {
      processingRef.current = false
      setBusy(false)
      if (queueRef.current.length) void processQueue(from)
    }
  }

  function enqueueFiles(files: File[], from: ScanSource) {
    if (!files.length) return
    for (const file of files) seenRef.current.add(shotKey(file.name, file.lastModified))
    queueRef.current.push(...files)
    void processQueue(from)
  }

  /** The browser only shows its permission prompt from a click. */
  async function allowPickedFolder(): Promise<ShotSource | null> {
    if (!picked) return null
    const allowed = await folderPermission(picked.folder, true)
    setPicked({ folder: picked.folder, allowed })
    if (!allowed) setStatus(`The browser did not allow access to ${picked.folder.name}`)
    return allowed ? pickedSource : null
  }

  async function scanLatest() {
    if (!picked && !local) {
      setSettingsOpen(true)
      setStatus('Choose your Star Citizen screenshot folder in Scan settings first')
      return
    }
    try {
      const from = source ?? (await allowPickedFolder())
      if (!from) return
      const { shots, newestAt } = await from.list(settings)
      if (shots.length) {
        enqueueFiles(await readShots(shots), 'print')
      } else if (newestAt) {
        const span = settings.minutes === 1 ? 'minute' : `${settings.minutes} minutes`
        setStatus(`No screenshots in the last ${span}. The newest is from ${formatWhen(newestAt)}`)
      } else {
        setStatus(`No screenshots found in ${from.label}`)
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not scan the latest screenshots')
    }
  }

  async function chooseFolder() {
    try {
      const folder = await pickShotFolder()
      if (!folder) return
      const allowed = await folderPermission(folder, true)
      setPicked({ folder, allowed })
      await saveShotFolder(folder)
      setStatus(allowed ? `Using ${folder.name} for screenshots` : `The browser did not allow access to ${folder.name}`)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not open that folder')
    }
  }

  async function forgetFolder() {
    setPicked(null)
    await saveShotFolder(null).catch(() => {})
  }

  /** Browsers without folder access hand over the folder's files once. */
  function scanFolderFiles(files: File[]) {
    const images = imageFiles(files).map((file) => ({
      file,
      at: captureTime(file.name, file.lastModified),
    }))
    const recent = pickRecent(images, settings).reverse()
    if (recent.length) enqueueFiles(recent.map((item) => item.file), 'print')
    else setStatus('No screenshots in that folder match the scan settings')
  }

  useEffect(() => {
    enqueueFilesRef.current = enqueueFiles
  })

  useEffect(() => {
    if (!settings.auto || !source) return
    let stopped = false
    let checking = false
    const check = async () => {
      if (checking || stopped) return
      checking = true
      try {
        const { shots } = await source.list(settings)
        if (stopped) return
        const fresh = shots.filter((shot) => !seenRef.current.has(shot.key))
        if (!fresh.length) return
        for (const shot of fresh) seenRef.current.add(shot.key)
        enqueueFilesRef.current(await readShots(fresh), 'print')
      } catch {
        /* the folder may be back on the next check */
      } finally {
        checking = false
      }
    }
    void check()
    const stopTicker = startTicker(AUTO_SCAN_MS, () => void check())
    return () => {
      stopped = true
      stopTicker()
    }
  }, [settings, source])

  useEffect(() => {
    const onPrintScreen = (event: KeyboardEvent) => {
      if (event.key !== 'PrintScreen') return
      setStatus(
        watching
          ? 'Print Screen pressed — waiting for the screenshot…'
          : 'Print Screen pressed — press Ctrl+V to scan it',
      )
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
      window.removeEventListener('keyup', onPrintScreen)
      window.removeEventListener('paste', onPaste)
    }
  }, [watching])

  const folderLabel = picked ? picked.folder.name : (local?.label ?? '')
  const tagline = needsPermission
    ? 'Auto scan is paused until you allow access to the screenshot folder'
    : watching
      ? 'Auto scan is on · Print Screen on the Reputation & Career page to update'
      : 'Scan, drop, or paste Reputation & Career screenshots'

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
          <p className="tagline">{sourceReady ? tagline : '\u00a0'}</p>
        </div>
        <div className="rep-scan-actions">
          {needsPermission ? (
            <button type="button" className="ghost" onClick={() => void allowPickedFolder()}>
              Allow folder
            </button>
          ) : null}
          <button
            type="button"
            className="ghost"
            disabled={busy || !sourceReady}
            onClick={() => void scanLatest()}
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
          <button
            type="button"
            className="ghost"
            aria-expanded={settingsOpen}
            aria-controls="rep-scan-settings"
            onClick={() => setSettingsOpen(!settingsOpen)}
          >
            Scan settings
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
        {settingsOpen ? (
          <RepScanSettingsPanel
            settings={settings}
            folderLabel={folderLabel}
            needsPermission={needsPermission}
            picked={Boolean(picked)}
            canPick={canPickFolder()}
            onChange={(next) => {
              setSettings(next)
              saveScanSettings(next)
            }}
            onPickFolder={() => void chooseFolder()}
            onForgetFolder={() => void forgetFolder()}
            onAllowFolder={() => void allowPickedFolder()}
            onScanFiles={scanFolderFiles}
            onClose={() => setSettingsOpen(false)}
          />
        ) : null}
        <FactionRepPanel
          store={store}
          status={status}
          onToggleTrack={(faction) => setStore((prev) => toggleFactionTrack(prev, faction))}
        />
      </main>
    </div>
  )
}
