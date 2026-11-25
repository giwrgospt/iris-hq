import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { resolve } from 'node:path'

export default defineConfig(({ command })=>({
  main: { plugins: [externalizeDepsPlugin()], build: { rollupOptions: { input: 'src/main/index.ts' } } },
  preload: { plugins: [externalizeDepsPlugin()], build: { rollupOptions: { input: 'src/preload/index.ts', output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: { base: './', publicDir: resolve('public'), plugins: [react(), tailwind(),{name:'hq-dev-csp',apply:'serve',transformIndexHtml:html=>html.replace("script-src 'self'", "script-src 'self' 'nonce-iris-hq-dev'")}], html:command==='serve'?{cspNonce:'iris-hq-dev'}:undefined, build: { rollupOptions: { input: { index: resolve('src/renderer/index.html'), picker: resolve('src/renderer/picker.html'), splash: resolve('src/renderer/splash.html') } } } }
}))
