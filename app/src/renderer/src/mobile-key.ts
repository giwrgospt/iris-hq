const KEY_RE = /^[A-Za-z0-9_-]{32,}$/

export function parsePairInput(input: string): string | null {
  const s = input.trim()
  let raw = s
  const i = s.indexOf('#k=')
  if (i >= 0) {
    raw = s.slice(i + 3).split('&')[0]
    try { raw = decodeURIComponent(raw) } catch { return null }
  }
  return KEY_RE.test(raw) ? raw : null
}
