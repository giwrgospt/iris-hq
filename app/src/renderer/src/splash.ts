// Update splash: shows the status sent by the main process. percent = number -> determinate bar,
// percent = null -> indeterminate (sliding) bar.
const statusLine = document.getElementById('status')!, track = document.getElementById('track')!, bar = document.getElementById('bar')!
window.api.splash.onStatus(({ text, percent }) => {
  statusLine.textContent = text
  const busy = typeof percent !== 'number'
  track.classList.toggle('busy', busy)
  bar.style.width = busy ? '' : `${Math.max(0, Math.min(100, percent))}%`
})
