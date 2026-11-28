// Validate the path component through bounded decoding. Query and fragment are
// opaque URL data, so encoded percent signs and separators there still work.
export function getSafeInternalPath(value: unknown): string | null {
  if (typeof value !== 'string' || /[\\\u0000-\u0020\u007f]/.test(value)) return null

  const origin = 'https://navigation.invalid'
  let path = value.split(/[?#]/, 1)[0]

  for (let depth = 0; depth < 6; depth++) {
    if (!path.startsWith('/') || path.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(path)) return null
    const normalized = new URL(path, origin)
    if (normalized.origin !== origin || normalized.pathname.startsWith('//')) return null
    try {
      const decoded = decodeURIComponent(path)
      if (decoded === path) {
        const url = new URL(value, origin)
        return `${url.pathname}${url.search}${url.hash}`
      }
      path = decoded
    } catch {
      return null
    }
  }
  return null
}
