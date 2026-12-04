// Gate for team-tune worktrees: run app tests + typecheck, borrowing node_modules from the main checkout via a junction.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, symlinkSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const cwd = process.cwd()
const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' }).trim()
const main = dirname(common)
const nm = join(cwd, 'app', 'node_modules')
let linked = false
let status = 1
try {
  if (resolve(main) !== resolve(cwd) && !existsSync(nm)) {
    try { lstatSync(nm); unlinkSync(nm) } catch { /* nothing (or dangling link) to clear */ }
    symlinkSync(join(main, 'app', 'node_modules'), nm, 'junction')
    linked = true
  }
  const r = spawnSync('npm test && npm run typecheck', { cwd: join(cwd, 'app'), stdio: 'inherit', shell: true })
  status = r.status ?? 1
} finally {
  if (linked) { try { unlinkSync(nm) } catch { /* ignore */ } }
}
process.exit(status)
