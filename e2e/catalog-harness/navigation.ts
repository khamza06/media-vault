import { useSyncExternalStore } from 'react'
const subscribe = (fn: () => void) => { window.addEventListener('popstate', fn); return () => window.removeEventListener('popstate', fn) }
for (const method of ['pushState', 'replaceState'] as const) {
  const original = history[method].bind(history)
  history[method] = (...args: Parameters<typeof original>) => { original(args[0], args[1], args[2]); window.dispatchEvent(new PopStateEvent('popstate')) }
}
export const useSearchParams = () => new URLSearchParams(useSyncExternalStore(subscribe, () => location.search))
export const useRouter = () => ({ refresh() {}, push() { throw new Error('Unexpected navigation') } })
