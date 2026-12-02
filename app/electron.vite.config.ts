import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { resolve, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

function getRepoSlug(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    const repoRoot = resolve(here, '..')
    
    // Only inject repo on master branch
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    
    if (branch !== 'master') {
      return ''
    }
    
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    const m = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/i.exec(url)
    return m ? `${m[1]}/${m[2]}` : ''
  } catch {
    return ''
  }
}

export default defineConfig(({ command })=>({
  main: { plugins: [externalizeDepsPlugin()], define: { __UPDATE_REPO__: JSON.stringify(getRepoSlug()) }, build: { rollupOptions: { input: 'src/main/index.ts' } } },
  preload: { plugins: [externalizeDepsPlugin()], build: { rollupOptions: { input: 'src/preload/index.ts', output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: { base: './', publicDir: resolve('public'), plugins: [react(), tailwind(),{name:'hq-dev-csp',apply:'serve',transformIndexHtml:html=>html.replace("script-src 'self'", "script-src 'self' 'nonce-iris-hq-dev'")}], html:command==='serve'?{cspNonce:'iris-hq-dev'}:undefined, build: { rollupOptions: { input: { index: resolve('src/renderer/index.html'), picker: resolve('src/renderer/picker.html'), splash: resolve('src/renderer/splash.html'), mobile: resolve('src/renderer/mobile.html') } } } }
}))
