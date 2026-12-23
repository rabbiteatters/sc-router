export interface GameScreenshotEvent {
  name: string
  mtime: number
  url: string
}

export interface GameScreenshotStatus {
  watching: boolean
  dir: string
  latest: GameScreenshotEvent | null
}

function shotsBase(): string {
  const base = import.meta.env.BASE_URL || '/'
  return `${base}__shots`
}

export async function fetchScreenshotStatus(): Promise<GameScreenshotStatus | null> {
  try {
    const res = await fetch(`${shotsBase()}/status`, { cache: 'no-store' })
    if (!res.ok) return null
    return (await res.json()) as GameScreenshotStatus
  } catch {
    return null
  }
}

export async function fetchScreenshotFile(event: GameScreenshotEvent): Promise<File> {
  const res = await fetch(event.url, { cache: 'no-store' })
  if (!res.ok) throw new Error('Could not read the screenshot')
  const blob = await res.blob()
  return new File([blob], event.name, { type: blob.type || 'image/jpeg' })
}

export async function fetchLatestScreenshot(): Promise<File | null> {
  const status = await fetchScreenshotStatus()
  if (!status?.latest) return null
  return fetchScreenshotFile(status.latest)
}

/** Local Vite watcher: Print Screen in Star Citizen writes a new file. */
export function watchGameScreenshots(
  onShot: (event: GameScreenshotEvent) => void,
): () => void {
  let closed = false
  let source: EventSource | null = null
  let poll = 0
  let lastName = ''
  let lastMtime = 0

  const emit = (event: GameScreenshotEvent) => {
    if (closed) return
    if (event.name === lastName && event.mtime === lastMtime) return
    lastName = event.name
    lastMtime = event.mtime
    onShot(event)
  }

  const startPoll = () => {
    if (poll || closed) return
    poll = window.setInterval(() => {
      void fetchScreenshotStatus().then((status) => {
        if (status?.latest) emit(status.latest)
      })
    }, 1200)
  }

  void fetchScreenshotStatus().then((status) => {
    if (closed) return
    if (!status?.watching) return
    if (status.latest) {
      lastName = status.latest.name
      lastMtime = status.latest.mtime
    }
    // Poll as well as SSE: Windows folder watches can miss a Print Screen file.
    startPoll()
    try {
      source = new EventSource(`${shotsBase()}/events`)
      source.onmessage = (msg) => {
        try {
          emit(JSON.parse(msg.data) as GameScreenshotEvent)
        } catch {
          /* ignore malformed watcher events */
        }
      }
      source.onerror = () => {
        source?.close()
        source = null
      }
    } catch {
      /* polling already covers missed events */
    }
  })

  return () => {
    closed = true
    source?.close()
    if (poll) window.clearInterval(poll)
  }
}
