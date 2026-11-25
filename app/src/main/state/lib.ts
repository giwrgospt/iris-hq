// Both Electron's main process and the standalone hook import the exact same locking implementation.
export { appendEvent, localDay, lockedUpdateJson, readJson, redact, withFileLock, writeJson } from '../../../../hooks/state-lib.mjs'
