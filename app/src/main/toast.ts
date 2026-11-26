import {BrowserWindow, screen} from 'electron'

export interface ToastOptions {
  title: string
  project?: string
  line?: string
  onClick: () => void
}

interface ToastPosition {
  x: number
  y: number
}

let currentToast: BrowserWindow | null = null

/**
 * Escape HTML entities for safe injection into inline HTML.
 * Pure function - separately exported for unit testing.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

/**
 * Compute toast position at bottom-right of primary display workArea.
 * Pure function - separately exported for unit testing.
 */
export function computeToastPosition(width: number, height: number, margin: number): ToastPosition {
  const {workArea} = screen.getPrimaryDisplay()
  return {
    x: workArea.x + workArea.width - width - margin,
    y: workArea.y + workArea.height - height - margin,
  }
}

/**
 * Build the inline HTML for the toast window.
 * Pure function - separately exported for unit testing.
 */
export function buildToastHtml(title: string, project?: string, line?: string): string {
  const safeTitle = escapeHtml(title)
  const safeProject = project ? escapeHtml(project) : ''
  const safeLine = line ? escapeHtml(line) : ''

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}
body {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", sans-serif;
  background: transparent;
  overflow: hidden;
  cursor: pointer;
  -webkit-user-select: none;
  user-select: none;
}
.pi-done {
  display: flex;
  gap: 10px;
  align-items: start;
  padding: 10px 12px;
  background: #1a1428;
  border: 1px solid #6b5191;
  border-left: 3px solid #6edab3;
  border-radius: 5px;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.2);
  min-width: 260px;
  max-width: 340px;
  animation: pi-slide-in 0.25s ease-out;
}
.pi-done:hover {
  border-color: #8b74b0;
}
.pi-done-badge {
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: 3px;
  background: #6edab3;
  color: #0d0d12;
  display: grid;
  place-items: center;
  font-size: 14px;
  font-weight: 700;
  box-shadow: 0 0 8px rgba(110, 218, 179, 0.5);
}
.pi-done strong {
  display: block;
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 2px;
  color: #e8e8f0;
}
.pi-done-project {
  display: inline-block;
  margin-left: 6px;
  font-size: 11px;
  color: #9b8bb5;
}
.pi-done-reply {
  margin: 4px 0 0;
  font-size: 11px;
  color: #9b8bb5;
  line-height: 1.35;
}
@keyframes pi-slide-in {
  from {
    opacity: 0;
    transform: translateX(20px);
  }
}
</style>
</head>
<body onclick="document.title='iris-toast-click'">
<div class="pi-done">
  <div class="pi-done-badge">${safeTitle.startsWith('✓') ? '✓' : '🔔'}</div>
  <div>
    <strong>${safeTitle}</strong>${safeProject ? `<span class="pi-done-project">${safeProject}</span>` : ''}${safeLine ? `<p class="pi-done-reply">${safeLine}</p>` : ''}
  </div>
</div>
</body>
</html>`
}

/**
 * Show a custom toast notification.
 * Creates a frameless, transparent, always-on-top window at the bottom-right
 * of the screen that auto-closes after 6 seconds.
 */
export function showToast(options: ToastOptions): void {
  const {title, project, line, onClick} = options

  // Close and replace any existing toast
  if (currentToast && !currentToast.isDestroyed()) {
    currentToast.close()
    currentToast = null
  }

  const width = 360
  const height = 96
  const margin = 16
  const position = computeToastPosition(width, height, margin)

  const html = buildToastHtml(title, project, line)
  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`

  const toast = new BrowserWindow({
    width,
    height,
    x: position.x,
    y: position.y,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  })

  // Set screen-saver level for alwaysOnTop
  toast.setAlwaysOnTop(true, 'screen-saver')

  // Load the inline HTML
  void toast.loadURL(dataUrl)

  // Show without stealing focus
  toast.showInactive()

  // Handle click: close and invoke callback
  toast.webContents.on('page-title-updated', (e, t) => {
    if (t === 'iris-toast-click') {
      toast.close()
      onClick()
    }
  })

  // Auto-close after 6 seconds
  const timer = setTimeout(() => {
    if (!toast.isDestroyed()) {
      toast.close()
    }
  }, 6000)

  toast.on('closed', () => {
    clearTimeout(timer)
    if (currentToast === toast) {
      currentToast = null
    }
  })

  currentToast = toast
}
