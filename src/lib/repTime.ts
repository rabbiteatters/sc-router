/** `today, 14:05` or `23 Dec 2026, 23:39`, in the viewer's own format. */
export function formatWhen(at: number): string {
  if (!at) return ''
  const date = new Date(at)
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (date.toDateString() === new Date().toDateString()) return `today, ${time}`
  const day = date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
  return `${day}, ${time}`
}
