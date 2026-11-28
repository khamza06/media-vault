import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
const here = fileURLToPath(new URL('.', import.meta.url))
export default defineConfig({
  root: here, envDir: here, envPrefix: 'NO_BROWSER_ENV_',
  server: { host: '127.0.0.1', port: 4179, strictPort: true, fs: { allow: [fileURLToPath(new URL('../..', import.meta.url))] } },
  plugins: [{ name: 'isolated-browser-boundaries', enforce: 'pre', resolveId(id) {
    if (id.endsWith('/data/items') || id.endsWith('/metadata-language-server') || id.endsWith('/i18n-server')) return here + 'public.ts'
    if (id === 'next/navigation') return here + 'navigation.ts'
    if (id === 'next/image') return here + 'next-image.tsx'
    if (id === 'next/link') return here + 'next-element.tsx'
    if (/\/(supabase|auth)\//.test(id)) throw new Error('Database/auth imports forbidden in browser fixture')
    if (/app\/actions\//.test(id)) return here + 'actions.ts'
    if (id.endsWith('/cover-upload')) return here + 'upload.ts'
  } }],
})
