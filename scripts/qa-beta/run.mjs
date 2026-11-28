import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import {
  acquire, deployment, makeScope, parseArgs, preview, privateDir, profileName, profileRoot,
  profilesFor, project, release, requireCheck, requirePreview, safeError,
} from './policy.mjs'
import { authCheck, browserEngine, isbn, launchProfile, responsive } from './browser.mjs'
import { journal, libraryRun, publicKeyFromKeychain, readOnlyLibraryUi } from './fixtures.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const fixtureHash = '5b5fd6b971508e90b268545a715e2ddab185cd57bb0ed218008c6a754bcade41'

function bookFixtures() {
  const raw = readFileSync(join(repo, 'tests', 'fixtures', 'verified-book-editions.json'))
  requireCheck(createHash('sha256').update(raw).digest('hex') === fixtureHash, 'BOOK_FIXTURE_CHANGED', true)
  const { works } = JSON.parse(raw)
  const work = works.find(w => w.key === 'hobbit')
  requireCheck(work.editions.length === 2 && work.editions[0].isbn13 === '9780547928227' &&
    work.editions[1].isbn13 === '9785170838912', 'BOOK_FIXTURE_INVALID', true)
  return { work, works }
}

async function confirm(prompt, expected) {
  requireCheck(process.stdin.isTTY && process.stdout.isTTY, 'OWNER_TERMINAL_REQUIRED', true)
  const reader = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = await reader.question(prompt + '\nВведите ' + expected + '\n> ')
    requireCheck(answer === expected, 'OWNER_SCOPE_DECLINED')
  } finally { reader.close() }
}

function chromeLockPresent(dir) {
  if (!existsSync(dir)) return false
  try { lstatSync(join(dir, 'SingletonLock')); return true }
  catch (error) { if (error.code !== 'ENOENT') throw error; return false }
}

async function reset(root, side) {
  const dir = join(root, profileName(side))
  if (!existsSync(dir)) return
  privateDir(dir)
  requireCheck(!chromeLockPresent(dir), 'QA_CHROME_PROFILE_IN_USE', true)
  await confirm('Сбросить только локальные данные профиля ' + profileName(side) + '?', 'RESET ' + profileName(side))
  requireCheck(!chromeLockPresent(dir), 'QA_CHROME_PROFILE_IN_USE', true)
  rmSync(dir, { recursive: true })
}

async function perform(config, root, scope, key) {
  const report = { run: scope.id, mode: config.mode, preview, deployment, release, project,
    auth: {}, scenarios: {}, checkpoints: [], writes: config.writes ? 'APPROVED' : 'DISABLED',
    cleanup: { cleanup: config.writes ? 'NOT_RUN' : 'PASS', remaining: 0, sent: 0 } }
  const reportDir = privateDir(join(root, 'reports'))
  const contexts = new Map()
  let fatal = false, currentGroup
  const step = async (name, action) => {
    const start = Date.now()
    try {
      const result = await action()
      const entry = { group: currentGroup, name, status: 'PASS', duration_ms: Date.now() - start }
      if (name === 'RESPONSE_RECEIVED' && Number.isInteger(result) && result >= 100 && result <= 599) entry.http_status = result
      report.checkpoints.push(entry)
      return result
    } catch (error) {
      report.checkpoints.push({ group: currentGroup, name, status: 'FAIL', error: safeError(error), duration_ms: Date.now() - start })
      throw error
    }
  }
  const run = async (name, action, { teardown = false } = {}) => {
    if (fatal && !teardown) {
      report.scenarios[name] = { status: 'SKIP', reason: 'SAFETY_STOP' }
      return
    }
    const parent = currentGroup
    currentGroup = name
    try {
      const outcome = await action()
      report.scenarios[name] = { status: outcome?.status === 'NOT_TESTABLE' ? 'NOT_TESTABLE' : 'PASS' }
      return outcome
    } catch (error) {
      report.scenarios[name] = { status: 'FAIL', reason: safeError(error) }
      if (error.fatal) fatal = true
    } finally { currentGroup = parent }
  }
  try {
    const { work, works } = bookFixtures()
    const chrome = await browserEngine()
    const setup = config.mode === 'setup'
    const catalogOnly = !setup && !config.writes && config.groups.length === 1 && config.groups[0] === 'catalog'
    const exactIsbns = config.groups?.includes('library-ui') ? [] :
      catalogOnly ? work.editions.map(edition => edition.isbn13) : undefined
    for (const side of profilesFor(config)) {
      const dir = join(root, profileName(side))
      if (!setup && !existsSync(dir)) {
        report.auth[side] = 'PROFILE_SETUP_REQUIRED'
        continue
      }
      await run('AUTH_' + side.toUpperCase(), async () => {
        requireCheck(!chromeLockPresent(dir), 'QA_CHROME_PROFILE_IN_USE', true)
        const env = await launchProfile(chrome, privateDir(dir), side, setup, exactIsbns)
        contexts.set(side, env)
        const status = await authCheck(env, setup)
        report.auth[side] = status
        requireCheck(status === 'READY', status)
      })
    }
    if (setup) return
    const [en, ru] = work.editions
    const a = contexts.get('a'), b = contexts.get('b')
    const runWith = async (name, sides, action) => {
      if (sides.some(side => report.auth[side] !== 'READY')) {
        report.scenarios[name] = { status: 'SKIP', reason: 'QA_SESSION_REQUIRED' }
        return
      }
      return run(name, action)
    }
    if (config.groups.includes('catalog')) {
      await runWith('ISBN_SEARCH_EN', ['a'], () => isbn(a, work, en, step))
      await runWith('ISBN_SEARCH_RU', ['a'], () => isbn(a, work, ru, step))
    }
    if (config.groups.includes('responsive')) {
      await runWith('EDITION_PICKER_390', ['b'], () => responsive(b, work, en, ru, step))
    }
    if (config.groups.includes('library-ui')) {
      await runWith('LIBRARY_UI_READ_ONLY', ['a'], async () => {
        report.library_ui = await readOnlyLibraryUi(a, run)
        requireCheck(report.library_ui.critical_browser_errors === 0, 'CRITICAL_BROWSER_OR_NETWORK_ERROR')
      })
    }
    if (config.writes) {
      await runWith('QA_A_LIBRARY', ['a', 'b'], async () => {
        report.cleanup = { cleanup: 'UNVERIFIED', remaining: null }
        const outcome = await libraryRun({
          a, b, scope, work, works, editions: work.editions, key, run, step,
          record: journal(join(reportDir, 'qa-beta-fixtures-' + scope.id + '.jsonl')),
          stopped: () => fatal,
          cleanupSafe: () => !fatal,
        })
        report.cleanup = outcome
        requireCheck(outcome.cleanup === 'PASS', 'FIXTURE_CLEANUP_UNVERIFIED')
        for (const name of ['ADD_EN', 'ADD_RU', 'PERSONAL_FIELDS', 'DUPLICATE_PRESERVATION', 'DISTINCT_EDITIONS',
          'CROSS_USER_PRIVACY', 'LIBRARY_DESKTOP_UI', 'LIBRARY_MOBILE_UI', 'CONSOLE_NETWORK', 'CATALOG_AFTER']) {
          requireCheck(report.scenarios[name]?.status === 'PASS', 'LIBRARY_ASSERTIONS_INCOMPLETE')
        }
      })
    }
  } catch (error) {
    report.failure = safeError(error)
  } finally {
    // Wait for Chrome to flush cookies. If closing fails the process leaves its lock.
    const closed = await Promise.allSettled([...contexts.values()].map(env => env.context.close()))
    if (closed.some(x => x.status !== 'fulfilled')) report.failure ??= 'PROFILE_CLOSE_UNCONFIRMED'
    const file = join(reportDir, 'qa-beta-report-' + scope.id + '.json')
    writeFileSync(file, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    const authStates = Object.values(report.auth)
    if (authStates.some(x => x !== 'READY')) console.log('Для профиля, которому требуется вход: npm run qa:beta -- setup')
    console.log('Квитанция QA: ' + file)
    if (report.failure || Object.values(report.scenarios).some(row => row.status !== 'PASS') || authStates.some(x => x !== 'READY')) {
      process.exitCode = 1
    }
    requireCheck(report.failure !== 'PROFILE_CLOSE_UNCONFIRMED', 'PROFILE_CLOSE_UNCONFIRMED', true)
  }
}

async function main() {
  process.umask(0o077)
  const config = parseArgs(process.argv.slice(2))
  if (config.mode === 'help') {
    console.log('npm run qa:beta -- setup | run [--groups=catalog,responsive] | run --groups=library-ui | run --mutations [--groups=library] | reset a|b')
    return
  }
  if (config.mode !== 'reset') requirePreview()
  const scope = makeScope()
  let key
  if (config.writes) {
    requireCheck(process.stdin.isTTY && process.stdout.isTTY, 'OWNER_TERMINAL_REQUIRED', true)
    console.log('Проверяю локальный элемент Keychain. Если macOS запросит доступ, разрешите чтение только этого элемента.')
    key = publicKeyFromKeychain()
    await confirm('Hosted Beta ' + project + '\nPreview ' + preview +
      '\nРазрешить для этого прогона не более двух новых синтетических книг QA-A и точечную очистку?',
      scope.approval)
  }
  const root = profileRoot(repo)
  const releaseLock = acquire(root)
  let closeUnconfirmed = false
  try {
    if (config.mode === 'reset') await reset(root, config.side)
    else await perform(config, root, scope, key)
  } catch (error) {
    closeUnconfirmed = error?.code === 'PROFILE_CLOSE_UNCONFIRMED'
    throw error
  } finally { if (!closeUnconfirmed) releaseLock() }
}

main().catch(error => { console.error('QA_BETA: ' + safeError(error)); process.exitCode = 1 })
