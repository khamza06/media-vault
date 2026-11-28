import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { beta, isId, preview, QaError, requireCheck, validateAnonKey } from './policy.mjs'
import { button, go, isbn, verifyBeta, verifyBrowserFields, visible } from './browser.mjs'

const fields = 'id,user_id,title,type,notes,image_url,status,rating,progress'
const linkFields = 'item_id,user_id,source,work_id,media_type'
const by = (field, value) => ({ [field]: 'eq.' + value })
const imageAbsent = { image_url: 'is.null' }
const route = id => '/items/' + id
const catalogTables = {
  catalog_works: 'id,work_kind,parent_work_id,title,grant_id',
  catalog_book_details: 'catalog_id,grant_id,authors,description,language_tag,publisher,publication_date,format,page_count,cover_path',
  catalog_aliases: 'id,work_id,language_tag,title,grant_id',
  catalog_external_ids: 'id,work_id,namespace,entity_kind,external_id,verified_at,grant_id',
}

export function publicKeyFromKeychain() {
  // A public project config value, namespaced by user. Nothing is written to Keychain by the runner.
  let key
  try {
    key = execFileSync('/usr/bin/security', [
      'find-generic-password', '-s', 'Media Vault QA Beta public anon', '-a', userInfo().username, '-w',
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 45_000, maxBuffer: 40_000 }).trim()
  } catch (error) {
    if (error?.code === 'ETIMEDOUT') throw new QaError('BETA_PUBLIC_KEYCHAIN_READ_TIMEOUT')
    throw new QaError('BETA_PUBLIC_KEYCHAIN_ITEM_REQUIRED')
  }
  return validateAnonKey(key)
}

export function fixturesFor(scope, editions) {
  requireCheck(isId(scope.id) && editions.length === 2 && editions.every(e => isId(e.id)) &&
    editions[0].id !== editions[1].id, 'INVALID_FIXTURE_SCOPE', true)
  return editions.map((edition, index) => {
    const label = index === 0 ? 'EN' : 'RU'
    return {
      label, edition, title: 'QA V1.2 Books ' + scope.id + ' ' + label,
      notes: 'Synthetic QA V1.2 ' + scope.id + ' ' + label,
      status: index === 0 ? 'Reading' : 'Planning',
      rating: index === 0 ? 8 : 5, progress: index === 0 ? 17 : 0,
      sent: false, id: null, absent: false,
    }
  })
}

export function oneSave(f, record) {
  return raw => {
    if (f.sent) return false
    let args
    try { args = JSON.parse(raw) } catch { return false }
    if (!Array.isArray(args) || args.length !== 2) return false
    const [item, catalog] = args
    if (catalog !== 'local:' + f.edition.id || !item ||
      item.type !== 'Book' || item.title !== f.title || item.notes !== f.notes ||
      item.imageUrl !== '' || item.status !== f.status ||
      String(item.rating) !== String(f.rating) || String(item.progress) !== String(f.progress)) return false
    record('SEND_AUTHORIZED', f)
    f.sent = true
    return true
  }
}

export function bindApi(key, session, http = fetch) {
  const { subject, access } = session
  requireCheck(isId(subject) && typeof access === 'string' && validateAnonKey(key), 'DATA_SESSION_SCOPE', true)
  async function request(endpoint, method, filters, select) {
    const url = new URL(endpoint, beta)
    for (const [name, value] of Object.entries(filters ?? {})) url.searchParams.set(name, value)
    if (select) url.searchParams.set('select', select)
    const headers = { apikey: key, Authorization: 'Bearer ' + access, Accept: 'application/json' }
    if (method === 'DELETE') headers.Prefer = 'return=representation'
    let response
    try { response = await http(url, { method, headers, redirect: 'error', signal: AbortSignal.timeout(5000) }) }
    catch { throw new QaError(method === 'DELETE' ? 'DELETE_TRANSPORT_UNCERTAIN' : 'DATA_READ_TRANSPORT') }
    requireCheck(response.status === 200, 'DATA_HTTP_' + response.status, [401,403].includes(response.status))
    try { return await response.json() }
    catch { throw new QaError(method === 'DELETE' ? 'DELETE_RESPONSE_UNCERTAIN' : 'DATA_RESPONSE_INVALID') }
  }
  return {
    subject,
    async verify() {
      const user = await request('/auth/v1/user', 'GET')
      requireCheck(user?.id === subject && user.role === 'authenticated', 'SERVER_SESSION_IDENTITY', true)
    },
    async read(table, filter, select) {
      requireCheck(['items', 'item_work_links', 'progress_events', 'list_items'].includes(table), 'DATA_READ_OUT_OF_SCOPE', true)
      const rows = await request('/rest/v1/' + table, 'GET', { ...filter, limit: '3' }, select)
      requireCheck(Array.isArray(rows) && rows.length <= 3, 'DATA_RESPONSE_INVALID', true)
      return rows
    },
    catalog(table, filter, order) {
      requireCheck(Object.hasOwn(catalogTables, table), 'CATALOG_READ_OUT_OF_SCOPE', true)
      return request('/rest/v1/' + table, 'GET', { ...filter, order, limit: '13' }, catalogTables[table])
    },
    remove(f, row) {
      requireCheck(isId(f.id) && row.id === f.id && row.user_id === subject && row.title === f.title &&
        row.notes === f.notes && row.type === 'Book' && row.image_url === null, 'CLEANUP_TARGET_UNVERIFIED', true)
      return request('/rest/v1/items', 'DELETE', {
        ...by('id', f.id), ...by('user_id', subject), ...by('title', f.title), ...by('notes', f.notes), ...by('type', 'Book'), ...imageAbsent,
      }, 'id')
    },
  }
}

export async function reconcile(read, pauses = [0, 500, 1200, 2300, 3800]) {
  for (const ms of pauses) {
    if (ms) await wait(ms)
    try {
      const result = await read()
      if (result !== undefined) return result
    } catch (error) {
      if (error.code !== 'DATA_READ_TRANSPORT') throw error
    }
  }
  throw new QaError('EXACT_STATE_UNCONFIRMED')
}

async function matches(api, f) {
  const found = await api.read('items', { ...by('user_id', api.subject), ...by('title', f.title) }, fields)
  requireCheck(found.length <= 1, 'FIXTURE_MARKER_AMBIGUOUS', true)
  const row = found[0]
  if (!row) return undefined
  requireCheck(isId(row.id) && (!f.id || f.id === row.id) && row.user_id === api.subject &&
    row.title === f.title && row.type === 'Book' && row.notes === f.notes && row.image_url === null,
    'FIXTURE_IDENTITY_UNVERIFIED', true)
  return row
}

async function editionLink(api, f) {
  const links = await api.read('item_work_links', {
    ...by('user_id', api.subject), ...by('work_id', f.edition.id), ...by('source', 'local'),
  }, linkFields)
  requireCheck(links.length <= 1, 'FIXTURE_EDITION_LINK_AMBIGUOUS', true)
  const link = links[0]
  if (!link) return undefined
  requireCheck(isId(link.item_id) && link.work_id === f.edition.id && link.source === 'local' &&
    link.user_id === api.subject && link.media_type === 'Book' && (!f.id || f.id === link.item_id),
    'FIXTURE_EDITION_LINK_UNVERIFIED', true)
  return link.item_id
}

async function recovered(api, f, record) {
  const row = await matches(api, f)
  if (!row) return undefined
  const id = await editionLink(api, f)
  requireCheck(!id || id === row.id, 'FIXTURE_EDITION_LINK_UNVERIFIED', true)
  if (!id) return undefined
  if (!f.id) {
    f.id = id
    record('EXACT_ID_VERIFIED', f)
  }
  return row
}

export function journal(file) {
  return (event, f) => appendFileSync(file, JSON.stringify({
    event, label: f.label, marker: f.title, editionId: f.edition.id, syntheticId: f.id,
  }) + '\n', { mode: 0o600 })
}

async function add(env, api, work, f, record, step) {
  requireCheck(!(await matches(api, f)) && !(await editionLink(api, f)), 'PREEXISTING_EDITION_OR_MARKER', true)
  const page = env.page
  const dialog = await isbn(env, work, f.edition, step)
  await button(dialog, 'Add to vault').click()
  const form = page.getByRole('dialog', { name: 'Add New Entry', exact: true })
  await visible(form.getByText('ISBN ' + f.edition.isbn13))
  await form.getByRole('searchbox', { name: 'Title', exact: true }).fill(f.title)
  await form.locator('textarea').fill(f.notes)
  await form.getByRole('spinbutton', { name: 'My Rating', exact: true }).fill(String(f.rating))
  await form.getByRole('spinbutton', { name: 'Current Page', exact: true }).fill(String(f.progress))
  await form.getByRole('combobox', { name: 'Status', exact: true }).click()
  await page.getByRole('option', { name: f.status, exact: true }).click()

  env.grant = oneSave(f, record)
  try {
    // One click only. The UI transport can be uncertain even when the row committed.
    await button(form, 'Save Item').click({ timeout: 8500 }).catch(() => {})
    const row = await reconcile(() => f.sent ? recovered(api, f, record) : undefined)
    requireCheck(f.sent && row.status === f.status && row.rating === f.rating && row.progress === f.progress,
      'PERSONAL_FIELDS_MISMATCH')
  } finally { env.grant = null }

  await form.waitFor({ state: 'hidden', timeout: 8500 })
  await go(env, route(f.id))
  await visible(page.getByRole('heading', { name: f.title, exact: true }))
  await verifyBrowserFields(page, f.edition)
}

async function persisted(env, api, f) {
  const row = await matches(api, f)
  requireCheck(row?.id === f.id && await editionLink(api, f) === f.id &&
    row.status === f.status && row.rating === f.rating && row.progress === f.progress, 'PERSONAL_FIELDS_MISMATCH')
  const page = env.page
  await go(env, route(f.id) + '/edit')
  const expected = [
    [page.locator('main textarea'), f.notes],
    [page.getByRole('spinbutton', {name:'Current Page', exact:true}), String(f.progress)],
    [page.getByRole('spinbutton', {name:'My Rating', exact:true}), String(f.rating)],
  ]
  for (const [input, value] of expected) {
    await visible(input)
    requireCheck(await input.inputValue() === value, 'PERSONAL_FIELDS_UI_MISMATCH')
  }
  requireCheck((await page.getByRole('combobox', { name: 'Status', exact: true }).textContent()).trim() === f.status, 'PERSONAL_FIELDS_UI_MISMATCH')
}

async function duplicate(env, api, work, f, step) {
  const dialog = await isbn(env, work, f.edition, step)
  await visible(dialog.getByText('Already in vault', { exact: true }))
  const open = dialog.getByRole('link', { name: 'Open item', exact: true })
  requireCheck(await open.getAttribute('href') === route(f.id) && !await button(dialog, 'Add to vault').count(),
    'DUPLICATE_UI_SCOPE_MISMATCH')
  await persisted(env, api, f)
}

async function privacy(env, api, owner, fixtures) {
  for (const f of fixtures) {
    requireCheck((await matches(owner, f))?.id === f.id && await editionLink(owner, f) === f.id, 'OWNER_CONTROL_MISSING', true)
    const item = await api.read('items', by('id', f.id), 'id')
    const links = await api.read('item_work_links', by('item_id', f.id), 'item_id')
    requireCheck(item.length === 0 && links.length === 0, 'CROSS_USER_DATA_EXPOSURE', true)
    await go(env, route(f.id), { allowNotFound: true })
    requireCheck(!await env.page.getByRole('heading', { name: f.title, exact: true }).count() &&
      !await env.page.getByText(f.notes, { exact: true }).count(), 'CROSS_USER_UI_EXPOSURE', true)
    await visible(env.page.getByRole('heading', { name: 'This entry does not exist', exact: true }))
  }
}

export async function catalogSnapshot(api, works) {
  const expected = works.flatMap(w => [
    { id: w.id, title: w.title, work_kind: 'work', parent_work_id: null },
    ...w.editions.map(e => ({ id: e.id, title: e.title, work_kind: 'edition', parent_work_id: w.id })),
  ]).sort((a, b) => a.id.localeCompare(b.id))
  requireCheck(works.length === 3 && expected.length === 9 && expected.every(w => isId(w.id)), 'CATALOG_EXPECTED_SCOPE', true)
  const ids = 'in.(' + expected.map(w => w.id).join(',') + ')'
  const records = await api.catalog('catalog_works', by('media_type', 'Book'), 'id.asc')
  requireCheck(Array.isArray(records) && records.length === 9 && expected.every((w, i) =>
    Object.entries(w).every(([key, value]) => records[i]?.[key] === value)), 'CATALOG_WORK_EDITION_MISMATCH', true)
  const [details, aliases, identifiers] = await Promise.all([
    api.catalog('catalog_book_details', { catalog_id: ids }, 'catalog_id.asc'),
    api.catalog('catalog_aliases', { work_id: ids }, 'id.asc'),
    api.catalog('catalog_external_ids', { work_id: ids }, 'id.asc'),
  ])
  requireCheck([details, aliases, identifiers].every(Array.isArray) &&
    details.length === 9 && aliases.length === 5 && identifiers.length === 12, 'CATALOG_METADATA_COUNT_MISMATCH', true)
  return JSON.stringify({ records, details, aliases, identifiers })
}

export function libraryItemLink(page, f) {
  requireCheck(isId(f.id), 'LIBRARY_CARD_ID_UNVERIFIED', true)
  const itemPath = route(f.id)
  const title = page.getByRole('heading', { name: f.title, exact: true })
  // A reading item can appear in both Continue and its media shelf.
  return page.locator('main').locator(`a[href="${itemPath}"], a[href^="${itemPath}?"]`)
    .filter({ has: title, visible: true }).first()
}

async function libraryView(env, scope, fixtures, width, height) {
  const page = env.page
  const before = page.viewportSize()
  try {
    await page.setViewportSize({ width, height })
    await go(env, '/?q=' + encodeURIComponent('QA V1.2 Books ' + scope.id))
    const main = page.locator('main')
    await visible(main.getByRole('heading', { name: 'Library', exact: true }))
    for (const f of fixtures) await visible(libraryItemLink(page, f))
    requireCheck(await page.evaluate(() =>
      document.documentElement.scrollWidth <= innerWidth + 2), 'LIBRARY_HORIZONTAL_OVERFLOW')
  } finally { if (before) await page.setViewportSize(before) }
}

function browserHealth(pages) {
  let critical = 0
  const core = r => r.isNavigationRequest() || r.method() === 'POST' || ['script', 'stylesheet'].includes(r.resourceType())
  const response = r => {
    const u = new URL(r.url())
    const request = r.request()
    if (u.origin === preview && core(request) &&
      (r.status() >= 500 || (r.status() >= 400 && ['script', 'stylesheet'].includes(request.resourceType())))) critical++
  }
  const failed = r => {
    const u = new URL(r.url())
    if (u.origin === preview && core(r) &&
      !/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test(r.failure()?.errorText ?? '')) critical++
  }
  const consoleError = message => {
    if (message.type() === 'error' && /hydration failed|minified react error|typeerror|referenceerror/i.test(message.text())) critical++
  }
  const pageError = () => { critical++ }
  for (const page of pages) {
    page.on('response', response).on('requestfailed', failed).on('console', consoleError).on('pageerror', pageError)
  }
  return () => {
    for (const page of pages) {
      page.off('response', response).off('requestfailed', failed).off('console', consoleError).off('pageerror', pageError)
    }
    return critical
  }
}

export async function sampleLibraryCard(page) {
  const main = page.locator('main')
  const link = main.locator('a[href^="/items/"]').filter({ has: page.locator('h3'), visible: true }).first()
  const empty = main.getByRole('heading', { name: 'No items match these filters.', exact: true })
    .or(main.getByRole('button', { name: 'Add your first title', exact: true }))
  await visible(link.or(empty).first())
  if (!await link.count()) return null
  const href = new URL(await link.getAttribute('href'), preview)
  const id = href.pathname.split('/')[2]
  const title = (await link.locator('h3').innerText()).trim()
  requireCheck(href.origin === preview && isId(id) && href.pathname === route(id) && title, 'LIBRARY_CARD_ID_UNVERIFIED')
  return { id, title }
}

async function openLibraryForUi(env, relative) {
  const page = env.page
  await go(env, relative)
  await page.waitForLoadState('load', { timeout: 15000 })
  await visible(page.locator('main').getByRole('heading', { name: 'Library', exact: true, level: 1 }))
}

async function checkSampleNavigation(env, card, relative) {
  const page = env.page
  const link = libraryItemLink(page, card)
  await visible(link)
  await Promise.all([
    page.waitForURL(u => u.origin === preview && u.pathname === route(card.id), { timeout: 15000 }),
    link.click(),
  ])
  await visible(page.locator('main').getByRole('heading', { name: card.title, exact: true, level: 1 }))
  await Promise.all([
    page.waitForURL(u => u.origin === preview && u.pathname === '/', { timeout: 15000 }),
    page.locator('main').getByRole('link', { name: 'Back to vault', exact: true }).click(),
  ])
  requireCheck(new URL(page.url()).search === new URL(relative, preview).search, 'LIBRARY_RETURN_FILTER_MISMATCH')
  await visible(page.locator('main').getByRole('heading', { name: 'Library', exact: true, level: 1 }))
}

export async function readOnlyLibraryUi(env, run) {
  const page = env.page
  const closeHealth = browserHealth([page])
  let sample, book
  const checkView = async width => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 950 })
    let relative = '/?type=Book'
    await openLibraryForUi(env, relative)
    if (book === undefined) {
      sample = await sampleLibraryCard(page)
      book = Boolean(sample)
    }
    if (!book) {
      requireCheck(await sampleLibraryCard(page) === null, 'BOOK_SAMPLE_CHANGED_DURING_RUN')
      relative = '/'
      await openLibraryForUi(env, relative)
      sample ??= await sampleLibraryCard(page)
    }
    requireCheck(await page.evaluate(w => innerWidth === w && document.documentElement.scrollWidth <= w + 2, width),
      'LIBRARY_VIEWPORT_OR_OVERFLOW')
    if (sample) await checkSampleNavigation(env, sample, relative)
    return {
      status: book ? 'PASS' : 'NOT_TESTABLE',
      sample: book ? 'BOOK' : sample ? 'OTHER_MEDIA' : 'NONE',
      layout: 'PASS',
      selector: sample ? 'PASS' : 'NOT_TESTABLE',
      navigation: sample ? 'PASS' : 'NOT_TESTABLE',
    }
  }
  const desktop = await run('DESKTOP_LIBRARY_UI', () => checkView(1440))
  const mobile = await run('MOBILE_390_LIBRARY_UI', () => checkView(390))
  return { desktop, mobile, critical_browser_errors: closeHealth() }
}

async function cleanup(api, f, record) {
  const owned = await reconcile(() => recovered(api, f, record))
  requireCheck((await api.read('list_items', by('item_id', f.id), 'id')).length === 0, 'CLEANUP_UNEXPECTED_LIST_LINK', true)
  record('DELETE_ONCE', f)
  try {
    const rows = await api.remove(f, owned)
    requireCheck(Array.isArray(rows) && rows.length === 1 && rows[0].id === f.id, 'DELETE_RESPONSE_UNCERTAIN')
  } catch (error) {
    if (!['DELETE_RESPONSE_UNCERTAIN', 'DELETE_TRANSPORT_UNCERTAIN'].includes(error.code)) throw error
    record('DELETE_UNCERTAIN_VERIFY_ONLY', f)
  }
  const absent = async () => {
    const row = await api.read('items', { ...by('id', f.id), ...by('user_id', api.subject) }, 'id')
    const links = await api.read('item_work_links', by('item_id', f.id), 'item_id')
    const progress = await api.read('progress_events', by('item_id', f.id), 'item_id')
    return !row.length && !links.length && !progress.length && !await matches(api, f) ? true : undefined
  }
  await reconcile(absent)
  f.absent = true
  record('ABSENCE_CONFIRMED', f)
}

export async function libraryRun({ a, b, scope, work, works, editions, key, record, run, step, stopped, cleanupSafe }) {
  const apiA = bindApi(key, await verifyBeta(a))
  const apiB = bindApi(key, await verifyBeta(b))
  requireCheck(apiA.subject !== apiB.subject, 'QA_SESSIONS_NOT_DISTINCT', true)
  await apiA.verify()
  await apiB.verify()
  const baseline = await run('CATALOG_BEFORE', () => catalogSnapshot(apiA, works))
  requireCheck(typeof baseline === 'string', 'CATALOG_BASELINE_UNAVAILABLE', true)
  const fixtures = fixturesFor(scope, editions)
  // Preflight both editions before any fixture can be created.
  for (const f of fixtures) {
    requireCheck(!(await editionLink(apiA, f)) && !(await matches(apiA, f)), 'PREEXISTING_EDITION_OR_MARKER', true)
  }
  const [en, ru] = fixtures
  const closeHealth = browserHealth([a.page, b.page])
  try {
    await run('ADD_EN', () => add(a, apiA, work, en, record, step))
    if (en.id) {
      await run('PERSONAL_FIELDS', () => persisted(a, apiA, en))
      await run('DUPLICATE_PRESERVATION', () => duplicate(a, apiA, work, en, step))
    }
    if (!en.sent || en.id) await run('ADD_RU', () => add(a, apiA, work, ru, record, step))
    if (en.id && ru.id) {
      await run('DISTINCT_EDITIONS', async () => {
        requireCheck(en.id !== ru.id, 'EDITION_PERSONAL_IDS_EQUAL', true)
        for (const f of fixtures) {
          requireCheck((await matches(apiA, f))?.id === f.id && await editionLink(apiA, f) === f.id,
            'DISTINCT_EDITION_LINK_UNVERIFIED', true)
        }
      })
      await run('CROSS_USER_PRIVACY', () => privacy(b, apiB, apiA, fixtures))
      await run('LIBRARY_DESKTOP_UI', () => libraryView(a, scope, fixtures, 1440, 950))
      await run('LIBRARY_MOBILE_UI', () => libraryView(a, scope, fixtures, 390, 844))
    }
  } finally {
    for (const f of fixtures.filter(f => f.sent)) {
      if (!cleanupSafe()) break
      await run('CLEANUP_' + f.label, () => cleanup(apiA, f, record), { teardown: true })
    }
    const critical = closeHealth()
    await run('CONSOLE_NETWORK', () => requireCheck(critical === 0, 'CRITICAL_BROWSER_OR_NETWORK_ERROR'), { teardown: true })
    await run('CATALOG_AFTER', async () => {
      requireCheck(await catalogSnapshot(apiA, works) === baseline, 'SEEDED_CATALOG_CHANGED', true)
    })
  }
  const pending = fixtures.filter(f => f.sent && !f.absent)
  return { cleanup: pending.length ? 'UNVERIFIED' : 'PASS', remaining: pending.length ? null : 0,
    pending: pending.length, sent: fixtures.filter(f => f.sent).length, stopped: stopped() }
}
