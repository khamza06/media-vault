import { setTimeout as wait } from 'node:timers/promises'
import { QaError, browserHosts, browserSession, discover, email, isbnSearchRequest, preview, requestKind, requireCheck } from './policy.mjs'

const heading = (page, name) => page.getByRole('heading', { name, exact: true })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const visible = locator => locator.waitFor({ state: 'visible', timeout: 8500 })
const signIn = page => heading(page.locator('main'), 'Sign in')
const library = page => heading(page.locator('main'), 'Library')

export async function browserEngine() {
  // Do not enable Playwright protocol/trace logging for credential-bearing profiles.
  for (const key of ['DEBUG', 'PWDEBUG', 'PW_TEST_CONNECT_WS_ENDPOINT', 'PLAYWRIGHT_WS_ENDPOINT']) delete process.env[key]
  return (await import('@playwright/test')).chromium
}

export function chromeOptions({ headless = false, offline = false } = {}) {
  return {
    channel: 'chrome',
    headless,
    offline,
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--password-store=basic', '--use-mock-keychain'],
    serviceWorkers: 'block',
    acceptDownloads: false,
    viewport: { width: 1440, height: 950 },
    args: [
      '--disable-sync', '--disable-extensions', '--disable-background-networking', '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND' +
        (offline ? '' : ', ' + browserHosts.map(host => 'EXCLUDE ' + host).join(', ')),
    ],
  }
}

export function isLoginRequired(url, status) {
  const target = new URL(url)
  if (target.origin === preview && [401, 403].includes(status)) return 'VERCEL_SIGN_IN_REQUIRED'
  if (target.origin === preview && target.pathname === '/login') return 'MEDIA_VAULT_SIGN_IN_REQUIRED'
  if (target.origin !== preview && browserHosts.includes(target.hostname)) return 'VERCEL_SIGN_IN_REQUIRED'
  return null
}

export async function launchProfile(chromium, dir, side, setup, exactIsbns) {
  const context = await chromium.launchPersistentContext(dir, chromeOptions())
  const env = { context, side, login: setup, loginSent: false, grant: null, blockedTarget: null, page: null }
  const sentIsbns = new Set()
  try {
    await context.addInitScript(({ origin, account }) => {
      if (location.origin !== origin || location.pathname !== '/login') return
      document.addEventListener('submit', event => {
        const form = event.target
        if (form instanceof HTMLFormElement &&
          form.querySelector('input[type="email"]')?.value.trim().toLowerCase() === account &&
          form.querySelector('input[type="password"]') &&
          event.submitter?.textContent.trim() === 'Sign in') return
        event.preventDefault()
        event.stopImmediatePropagation()
      }, true)
    }, { origin: preview, account: email(side) })

    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      const method = request.method()
      const headers = request.headers()
      let payload
      if (url.origin === preview && url.pathname === '/api/catalog-search') {
        try { payload = request.postDataJSON() } catch { /* reject malformed search */ }
        if (exactIsbns) {
          const isbn = payload?.query
          if (!exactIsbns.includes(isbn) || sentIsbns.has(isbn) || !isbnSearchRequest(url, method, payload, isbn)) {
            return route.abort('blockedbyclient')
          }
          sentIsbns.add(isbn)
        }
      }
      const decision = requestKind({ url: url.href, method, login: env.login, serverAction: Boolean(headers['next-action']), payload })
      if (decision === 'ALLOW') return route.continue()
      if (decision === 'LOGIN' && !env.loginSent) {
        env.loginSent = true
        return route.continue()
      }
      if (decision === 'MUTATION' && env.grant?.(request.postData())) return route.continue()
      if (request.isNavigationRequest() && url.origin !== preview) env.blockedTarget = browserHosts.includes(url.hostname) ? 'VERCEL_SIGN_IN_REQUIRED' : 'WRONG_TARGET'
      return route.abort('blockedbyclient')
    })
    // A profile always starts the planned route in one fresh QA tab.
    const restored = context.pages()
    env.page = await context.newPage()
    env.page.setDefaultTimeout(8500)
    for (const page of restored) await page.close()
    return env
  } catch (error) {
    await context.close()
    throw error
  }
}

export async function authCheck(env, setup) {
  const p = env.page
  // Check the account boundary before navigating with any cached cookies.
  await browserSession(env.context, env.side)
  let response
  try { response = await p.goto(preview + '/', { waitUntil: 'domcontentloaded', timeout: 25000 }) }
  catch (error) {
    if (env.blockedTarget === 'WRONG_TARGET') throw new QaError('WRONG_TARGET', true)
    if (!setup && env.blockedTarget) return env.blockedTarget
    if (!setup) throw error
  }
  if (!setup) {
    const required = isLoginRequired(p.url(), response?.status())
    if (required) return required
    requireCheck(new URL(p.url()).origin === preview, 'WRONG_TARGET', true)
    await visible(library(p))
  } else {
    if (p.url() !== preview + '/' || !await library(p).isVisible()) {
      console.log('QA-' + env.side.toUpperCase() + ' · при необходимости войдите в Vercel через GitHub, затем в Media Vault под выделенным QA-аккаунтом.')
    }
    const deadline = Date.now() + 240_000
    while (true) {
      requireCheck(env.blockedTarget !== 'WRONG_TARGET', 'WRONG_TARGET', true)
      requireCheck(!p.isClosed(), 'OWNER_CLOSED_WINDOW')
      if (p.url() === preview + '/' && await library(p).isVisible()) break
      if (env.loginSent && p.url() === preview + '/login' && await signIn(p).isVisible() &&
        await p.locator('main form [role="alert"]').first().isVisible()) throw new QaError('APPLICATION_LOGIN_REJECTED')
      requireCheck(Date.now() < deadline, 'OWNER_AUTH_TIMEOUT')
      await wait(300)
    }
  }
  env.login = false
  return (await browserSession(env.context, env.side)).status
}

export async function go(env, relative, { allowNotFound = false } = {}) {
  requireCheck(relative.startsWith('/') && !relative.startsWith('//'), 'WRONG_TARGET', true)
  const planned = new URL(relative, preview)
  requireCheck(planned.origin === preview, 'WRONG_TARGET', true)
  const response = await env.page.goto(planned.href, { waitUntil: 'domcontentloaded', timeout: 24000 })
  const actual = new URL(env.page.url())
  requireCheck(actual.origin === preview && actual.pathname === planned.pathname, 'SESSION_LOST_OR_WRONG_TARGET', true)
  const status = response?.status()
  requireCheck(Number.isInteger(status) && (status < 400 || (allowNotFound && status === 404)), 'PREVIEW_HTTP_' + status, status === 401 || status === 403)
  return status
}

export async function verifyBeta(env) {
  const session = await browserSession(env.context, env.side)
  requireCheck(session.status === 'READY', 'MEDIA_VAULT_SESSION_EXPIRED', true)
  return session
}

export async function verifyBrowserFields(scope, edition) {
  const values = [
    ['ISBN-13', edition.isbn13], ['Publisher', edition.publisher], ['Publication date', edition.publicationDate],
    ['Language', edition.language], ['Format', edition.format],
  ]
  for (const [name, value] of values) {
    const field = scope.locator('dt').filter({ hasText: new RegExp('^' + name + '$') })
    await visible(field)
    const dd = field.locator('..').locator('dd')
    const actual = await dd.evaluate(el => [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim())
    requireCheck(actual === value, 'EDITION_FIELD_MISMATCH_' + name.toUpperCase().replaceAll(/[^A-Z]+/g, '_'))
  }
}

function editionData(body, work, edition) {
  const found = body?.data
  requireCheck(Array.isArray(found) && found.length === 1, 'ISBN_RESULT_COUNT')
  const x = found[0]
  requireCheck(x.type === 'Book' && x.book?.workId === 'local:' + work.id &&
    x.book.originalTitle === work.title && x.authors?.includes(work.authors[0]), 'WORK_IDENTITY_MISMATCH')
  const list = x.book.editions
  requireCheck(Array.isArray(list) && list.length === 1, 'EXACT_EDITION_COUNT')
  const e = list[0]
  requireCheck(e.id === 'local:' + edition.id && e.isbn13 === edition.isbn13, 'EDITION_IDENTITY_MISMATCH')
  for (const key of ['title', 'language', 'publisher', 'publicationDate', 'format']) {
    requireCheck(e[key] === edition[key], 'EDITION_RESPONSE_FIELD_MISMATCH_' + key.toUpperCase())
  }
  requireCheck(e.coverUrl === '' && x.imageUrl === '', 'UNEXPECTED_COVER_SOURCE')
}

async function awaitSearchEvent(get, code, limit) {
  const deadline = performance.now() + limit
  while (performance.now() < deadline) {
    const value = get()
    if (value) return value
    await wait(40)
  }
  throw new QaError(code)
}

function observeSearch(page, isbn) {
  let request, response, failed
  const onRequest = candidate => {
    if (request) return
    const url = new URL(candidate.url())
    if (url.origin !== preview || url.pathname !== '/api/catalog-search' || candidate.method() !== 'POST') return
    let payload
    try { payload = candidate.postDataJSON() } catch { return }
    if (isbnSearchRequest(url, candidate.method(), payload, isbn)) request = candidate
  }
  const onResponse = candidate => { if (candidate.request() === request) response = candidate }
  const onFailure = candidate => { if (candidate === request) failed = true }
  page.on('request', onRequest)
  page.on('response', onResponse)
  page.on('requestfailed', onFailure)
  return {
    request: () => awaitSearchEvent(() => request, 'ISBN_REQUEST_NOT_OBSERVED', 6000),
    response: () => awaitSearchEvent(() => {
      if (response) return response
      requireCheck(!failed, 'ISBN_REQUEST_TRANSPORT_FAILED')
    }, 'ISBN_RESPONSE_NOT_RECEIVED', 13500),
    close() {
      page.off('request', onRequest)
      page.off('response', onResponse)
      page.off('requestfailed', onFailure)
    },
  }
}

function waitForSearchValue(page, value) {
  return page.waitForURL(u => u.origin === preview && u.pathname === '/discover' &&
    u.searchParams.get('type') === 'book' && u.searchParams.get('source') === 'local-only' &&
    u.searchParams.get('q') === value, { timeout: 5500 })
}

export async function isbn(env, work, edition, step) {
  const page = env.page
  let input, response, card, dialog
  await step('SEARCH_INPUT_READY', async () => {
    await go(env, discover)
    await page.waitForLoadState('load', { timeout: 15000 })
    await visible(heading(page, 'Discover'))
    input = page.getByRole('textbox', { name: 'Title, author or ISBN', exact: true })
    await visible(input)
    // The component reflects input state in the URL after debouncing. A
    // one-character probe is below its minimum and sends no search request.
    const probe = edition.isbn13[0]
    await input.fill(probe)
    await waitForSearchValue(page, probe)
  })
  const traffic = observeSearch(page, edition.isbn13)
  try {
    await step('SEARCH_SUBMITTED', async () => {
      await input.fill(edition.isbn13)
      await waitForSearchValue(page, edition.isbn13)
    })
    await step('REQUEST_OBSERVED', () => traffic.request())
    await step('RESPONSE_RECEIVED', async () => {
      response = await traffic.response()
      return response.status()
    })
    await step('RESPONSE_PARSED', async () => {
      const status = response.status()
      requireCheck(status === 200, 'CATALOG_HTTP_' + status, [401, 403].includes(status))
      let body, timer
      try {
        body = await Promise.race([response.json(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new QaError('CATALOG_BODY_TIMEOUT')), 6500)
        })])
      } catch (error) {
        if (error instanceof QaError) throw error
        throw new QaError('CATALOG_RESPONSE_UNREADABLE')
      } finally { clearTimeout(timer) }
      editionData(body, work, edition)
    })
  } finally { traffic.close() }
  await step('RESULT_RENDERED', async () => {
    card = page.locator('article[data-cinema-candidate="true"]').filter({ hasText: work.authors[0] })
    await visible(card)
    requireCheck(await card.count() === 1, 'WORK_CARD_AMBIGUOUS')
    await visible(card.getByRole('img', { name: /cover placeholder$/ }))
  })
  await step('WORK_IDENTIFICATION', async () => {
    await card.getByRole('button', { name: /^Preview / }).click()
    dialog = page.locator('dialog[open]')
    await visible(dialog)
  })
  await step('EDITION_DETAILS', async () => {
    await verifyBrowserFields(dialog, edition)
    await visible(dialog.getByRole('img', { name: /cover placeholder$/ }))
  })
  await step('EDITION_SELECTION', async () => {
    const picker = dialog.getByLabel('Choose edition', { exact: true })
    await visible(picker)
    requireCheck(await picker.inputValue() === 'local:' + edition.id, 'EDITION_SELECTION_MISMATCH')
  })
  return dialog
}

export async function responsive(env, work, en, ru, step) {
  await env.page.setViewportSize({ width: 390, height: 844 })
  try {
    const dialog = await isbn(env, work, en, step)
    await step('MOBILE_SWITCH_EDITION', async () => {
      await button(dialog, 'Browse all editions').click()
      await dialog.getByLabel('Choose edition', { exact: true }).selectOption('local:' + ru.id)
      await verifyBrowserFields(dialog, ru)
      await visible(dialog.getByRole('img', { name: /cover placeholder$/ }))
      const fits = await dialog.evaluate(el => {
        const bounds = el.getBoundingClientRect()
        return bounds.left >= -1 && bounds.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 2
      })
      requireCheck(fits, 'MOBILE_PICKER_OVERFLOW')
    })
  } finally {
    await env.page.setViewportSize({ width: 1440, height: 950 })
  }
}

export { button, editionData, visible }
