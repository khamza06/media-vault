import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync, rmdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'

export const deployment = 'dpl_4kaA2pR9WYCrf6SMDXW9xap1qc9s'
export const release = 'db0987835f07d30d90d8a045f11f154f95b915e8'
export const project = 'taehoxwahhqwkrstdiha'
export const beta = 'https://' + project + '.supabase.co'
const accounts = {
  a: 'cf38f4616a01dced9cd8c8d398e3d2eaa81afbe3cb46459374ea37fbfab4b7aa',
  b: '898952d08619276c69e94c0f9a7b0208a11b09723b049fe00a8b884f94614e0f',
}
const hash = value => createHash('sha256').update(value).digest('hex')
export const isId = value => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(value)
export const discover = '/discover?type=book&source=local-only'
export const profileName = side => 'media-vault-qa-' + side
export const email = side => 'mv-beta-qa-' + side + '-20261102@example.invalid'

export class QaError extends Error {
  constructor(code, fatal = false) {
    super(code)
    this.code = code
    this.fatal = fatal
  }
}

export function requireCheck(ok, code, fatal = false) {
  if (!ok) throw new QaError(code, fatal)
}

export function qaPreviewOrigin(value) {
  const origin = value?.trim()
  if (!origin) return null
  requireCheck(/^https:\/\/media-vault-beta-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.vercel\.app\/?$/.test(origin),
    'INVALID_QA_BETA_PREVIEW_URL', true)
  return origin.replace(/\/$/, '')
}

export const preview = qaPreviewOrigin(process.env.QA_BETA_PREVIEW_URL)

export function requirePreview() {
  requireCheck(preview, 'QA_BETA_PREVIEW_URL_REQUIRED', true)
  return preview
}

export function safeError(error) {
  if (error instanceof QaError) return error.code
  return error?.name === 'TimeoutError' ? 'BROWSER_TIMEOUT' : 'ACTION_OR_ASSERTION_FAILED'
}

export function parseArgs(args) {
  const [mode = 'run', ...options] = args
  requireCheck(['setup', 'run', 'reset', 'help'].includes(mode), 'INVALID_MODE')
  if (mode === 'reset') {
    requireCheck(options.length === 1 && ['a', 'b'].includes(options[0]), 'INVALID_PROFILE')
    return { mode, side: options[0] }
  }
  if (mode === 'setup' || mode === 'help') {
    requireCheck(options.length === 0, 'UNEXPECTED_OPTION')
    return { mode }
  }
  let groups, writes = false
  for (const option of options) {
    if (option === '--mutations' && !writes) writes = true
    else if (option.startsWith('--groups=') && !groups) groups = option.slice(9).split(',')
    else throw new QaError('UNEXPECTED_OPTION')
  }
  groups ??= writes ? ['catalog', 'responsive', 'library'] : ['catalog', 'responsive']
  requireCheck(groups.every(g => ['catalog', 'responsive', 'library', 'library-ui'].includes(g)) &&
    new Set(groups).size === groups.length, 'INVALID_GROUPS')
  requireCheck(groups.includes('library') === writes, 'LIBRARY_REQUIRES_EXPLICIT_MUTATION_SCOPE')
  requireCheck(!groups.includes('library-ui') || (groups.length === 1 && !writes), 'LIBRARY_UI_REQUIRES_READ_ONLY_SCOPE')
  return { mode, groups, writes }
}

export function profilesFor(config) {
  if (config.mode === 'setup' || config.writes) return ['a', 'b']
  return ['a', 'b'].filter(side => side === 'a'
    ? config.groups.includes('catalog') || config.groups.includes('library-ui')
    : config.groups.includes('responsive'))
}

export function isbnSearchRequest(url, method, payload, isbn) {
  return url.origin === preview && url.pathname === '/api/catalog-search' && method === 'POST' &&
    payload?.query === isbn && payload.type === 'book' && payload.source === 'local-only' &&
    payload.mode === 'full' && payload.page === 1 && payload.bookWorkId === undefined && payload.year === undefined
}

function claims(token) {
  if (typeof token !== 'string' || token.length > 16000 || !/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token)) return {}
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) ?? {} }
  catch { return {} }
}

export function sessionState(cookies, accountHash, now = Date.now() / 1000) {
  const candidates = cookies.filter(c => c.name === 'media-vault-access-token')
  if (!candidates.length) return { status: 'MEDIA_VAULT_SIGN_IN_REQUIRED' }
  requireCheck(candidates.length === 1, 'AMBIGUOUS_ACCESS_COOKIE', true)
  const cookie = candidates[0]
  const c = claims(cookie.value)
  requireCheck(cookie.httpOnly && cookie.secure && cookie.path === '/' &&
    c.iss === beta + '/auth/v1' && c.aud === 'authenticated' && c.role === 'authenticated' &&
    c.is_anonymous !== true && isId(c.sub) && hash(c.sub) === accountHash && Number.isFinite(c.exp),
    'WRONG_QA_OR_BETA_SESSION', true)
  if (c.exp <= now) return { status: 'MEDIA_VAULT_SIGN_IN_REQUIRED' }
  // Internal only. Reports consume status, never this object.
  return { status: 'READY', subject: c.sub, access: cookie.value }
}

export async function browserSession(context, side) {
  return sessionState(await context.cookies(requirePreview()), accounts[side])
}

export function validateAnonKey(key) {
  const c = claims(key)
  requireCheck(c.iss === 'supabase' && c.ref === project && c.role === 'anon' &&
    Number.isFinite(c.exp) && c.exp > Date.now() / 1000, 'BETA_PUBLIC_KEY_MISMATCH', true)
  return key
}

export function privateDir(dir) {
  try { mkdirSync(dir, { mode: 0o700 }) }
  catch (error) { if (error.code !== 'EEXIST') throw error }
  const stat = lstatSync(dir)
  requireCheck(stat.isDirectory() && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o700 &&
    realpathSync(dir) === dir, 'PRIVATE_DIRECTORY_UNSAFE', true)
  return dir
}

export function profileRoot(repo) {
  requireCheck(process.platform === 'darwin', 'MACOS_REQUIRED', true)
  const cache = join(realpathSync(homedir()), 'Library', 'Caches')
  const root = join(cache, 'com.media-vault.qa')
  requireCheck(realpathSync(cache) === cache && lstatSync(cache).uid === process.getuid(), 'CACHE_DIRECTORY_UNSAFE', true)
  const distance = relative(resolve(repo), root)
  requireCheck(distance.startsWith('../'), 'PROFILE_MUST_BE_OUTSIDE_REPOSITORY', true)
  return privateDir(root)
}

export function acquire(root) {
  const dir = join(root, '.run-lock')
  try { mkdirSync(dir, { mode: 0o700 }) }
  catch (error) {
    if (error.code === 'EEXIST') throw new QaError('QA_PROFILE_ALREADY_LOCKED', true)
    throw error
  }
  const file = join(dir, 'pid')
  writeFileSync(file, String(process.pid) + '\n', { mode: 0o600, flag: 'wx' })
  return () => { unlinkSync(file); rmdirSync(dir) }
}

export function makeScope(id = randomUUID()) {
  requireCheck(isId(id), 'INVALID_RUN_ID', true)
  return { id, approval: 'MUTATE ' + id + ' ' + deployment + ' TWO QA-A BOOKS' }
}

const sso = new Set(['vercel.com', 'www.vercel.com', 'assets.vercel.com', 'github.com', 'api.github.com', 'github.githubassets.com'])
export const browserHosts = preview ? [new URL(preview).hostname, ...sso] : []
const readPaths = new Set(['/', '/login', '/discover', '/favicon.ico', '/manifest.webmanifest', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png'])

export function requestKind({ url, method, login, serverAction, payload }) {
  const u = new URL(url)
  if (!preview || u.protocol !== 'https:') return 'BLOCK'
  if (u.origin !== preview) return login && sso.has(u.hostname) && !u.port && !u.username && !u.password ? 'ALLOW' : 'BLOCK'
  if (u.pathname === '/api/catalog-search') {
    return method === 'POST' && payload?.source === 'local-only' && payload.type === 'book' ? 'ALLOW' : 'BLOCK'
  }
  if (u.pathname.startsWith('/api/') || u.pathname === '/_next/image') return 'BLOCK'
  if (method === 'GET' || method === 'HEAD') {
    const item = u.pathname.match(/^\/items\/([^/]+)(?:\/edit)?$/)
    return readPaths.has(u.pathname) || u.pathname.startsWith('/_next/static/') ||
      (item && isId(item[1])) ? 'ALLOW' : 'BLOCK'
  }
  if (method !== 'POST' || !serverAction) return 'BLOCK'
  if (u.pathname === '/login' && login) return 'LOGIN'
  return u.pathname === '/discover' ? 'MUTATION' : 'BLOCK'
}
