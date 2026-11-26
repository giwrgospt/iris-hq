export const MIN_TERMINAL = 320
export const MIN_MAP = 360

export function DEFAULT_WIDTH(viewport: number): number {
  return Math.min(Math.max(380, 0.38 * viewport), 760)
}

export function clampWidth(w: number, viewport: number): number {
  return Math.min(Math.max(MIN_TERMINAL, w), Math.max(MIN_TERMINAL, viewport - MIN_MAP))
}

export function loadWidth(viewport: number, storage: Pick<Storage, 'getItem' | 'setItem'>): number {
  const saved = storage.getItem('hq-terminal-width')
  if (saved !== null) {
    const parsed = parseFloat(saved)
    if (!isNaN(parsed)) return clampWidth(parsed, viewport)
  }
  // Legacy: check old 'big' preference
  if (storage.getItem('hq-terminal-big') === '1') {
    return clampWidth(0.62 * viewport, viewport)
  }
  return clampWidth(DEFAULT_WIDTH(viewport), viewport)
}

export function saveWidth(w: number, storage: Pick<Storage, 'getItem' | 'setItem'>): void {
  storage.setItem('hq-terminal-width', w.toString())
}
