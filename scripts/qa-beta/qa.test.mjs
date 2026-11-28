import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
// Use a fixture origin for the offline browser tests, independent of local settings.
process.env.QA_BETA_PREVIEW_URL = 'https://media-vault-beta-fixture.vercel.app'
const { acquire, beta, isbnSearchRequest, makeScope, parseArgs, preview, privateDir, profilesFor,
  qaPreviewOrigin, requestKind, sessionState } = await import('./policy.mjs')
const { browserEngine, chromeOptions, editionData, isbn, isLoginRequired, verifyBrowserFields } = await import('./browser.mjs')
const { bindApi, catalogSnapshot, fixturesFor, libraryItemLink, oneSave, reconcile, sampleLibraryCard } = await import('./fixtures.mjs')

const { works } = JSON.parse(readFileSync(new URL('../../tests/fixtures/verified-book-editions.json', import.meta.url)))
const book = works.find(work => work.key === 'hobbit')
const [en, ru] = book.editions
const id = 'e9b831a8-9e7b-448d-b63c-3208403625af'
const token = data => 'header.' + Buffer.from(JSON.stringify(data)).toString('base64url') + '.signature'

test('QA Preview requires an explicit HTTPS deployment origin', () => {
  assert.equal(qaPreviewOrigin(undefined), null)
  assert.equal(qaPreviewOrigin('   '), null)
  assert.equal(qaPreviewOrigin(preview + '/'), preview)
  for (const value of ['http:' + preview.slice(6), preview + '/login', preview + '?x=1',
    preview + '#fragment', preview + ':1234', 'https://name@' + new URL(preview).hostname,
    'https://media-vault-beta-fixture.vercel.app.example.invalid', 'https://example.invalid']) {
    assert.throws(() => qaPreviewOrigin(value), { code: 'INVALID_QA_BETA_PREVIEW_URL' })
  }
})

test('default is read-only and library requires one interactive approved run', () => {
  assert.deepEqual(parseArgs([]), { mode: 'run', groups: ['catalog', 'responsive'], writes: false })
  assert.deepEqual(parseArgs(['run', '--groups=library', '--mutations']), { mode: 'run', groups: ['library'], writes: true })
  assert.throws(() => parseArgs(['run', '--groups=library']), { code: 'LIBRARY_REQUIRES_EXPLICIT_MUTATION_SCOPE' })
  assert.throws(() => parseArgs(['setup', '--mutations']), { code: 'UNEXPECTED_OPTION' })
  const cli = spawnSync(process.execPath, ['scripts/qa-beta/run.mjs', 'run', '--mutations'], { input: 'yes\n', encoding: 'utf8' })
  assert.equal(cli.status, 1)
  assert.match(cli.stderr, /OWNER_TERMINAL_REQUIRED/)
  const a = makeScope()
  const b = makeScope()
  assert.notEqual(a.approval, b.approval)
  assert.match(a.approval, /TWO QA-A BOOKS$/)
})

test('catalog-only desktop diagnostics use QA-A exclusively', () => {
  assert.deepEqual(profilesFor(parseArgs(['run', '--groups=catalog'])), ['a'])
  assert.deepEqual(profilesFor(parseArgs(['run', '--groups=library-ui'])), ['a'])
  assert.throws(() => parseArgs(['run', '--groups=library-ui,library', '--mutations']),
    { code: 'LIBRARY_UI_REQUIRES_READ_ONLY_SCOPE' })
  assert.deepEqual(profilesFor(parseArgs(['run', '--groups=responsive'])), ['b'])
  assert.deepEqual(profilesFor(parseArgs([])), ['a', 'b'])
})

test('exact ISBN matcher distinguishes the local full search from adjacent traffic', () => {
  const url = new URL(preview + '/api/catalog-search')
  const body = { query: ru.isbn13, type: 'book', source: 'local-only', mode: 'full', page: 1 }
  const match = (u, method, payload) => isbnSearchRequest(u, method, payload, ru.isbn13)
  assert.equal(match(url, 'POST', body), true)
  assert.equal(match(url, 'GET', body), false)
  for (const endpoint of ['/api/catalog-discover', '/api/catalog-details']) {
    assert.equal(match(new URL(preview + endpoint), 'POST', body), false)
  }
  for (const different of [{query: en.isbn13}, {source: 'wikidata'}, {mode: 'suggest'}, {page: 2}, {bookWorkId: book.id}]) {
    assert.equal(match(url, 'POST', { ...body, ...different }), false)
  }
})

test('private directories reject symlinks and broad modes and serialize the two profiles', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'mv-qa-policy-'))
  try {
    privateDir(root)
    const unlock = acquire(root)
    assert.throws(() => acquire(root), { code: 'QA_PROFILE_ALREADY_LOCKED' })
    unlock()
    acquire(root)()
    const linked = join(root, 'profile-link')
    symlinkSync(root, linked)
    assert.throws(() => privateDir(linked), { code: 'PRIVATE_DIRECTORY_UNSAFE' })
    const broad = privateDir(join(root, 'broad'))
    chmodSync(broad, 0o755)
    assert.throws(() => privateDir(broad), { code: 'PRIVATE_DIRECTORY_UNSAFE' })
  } finally { rmSync(root, { recursive: true }) }
})

test('valid, expired and wrong project or account sessions have different outcomes', () => {
  const expected = createHash('sha256').update(id).digest('hex')
  const value = { iss: beta + '/auth/v1', sub: id, aud: 'authenticated', role: 'authenticated', exp: 5000 }
  const cookie = data => [{ name: 'media-vault-access-token', secure: true, httpOnly: true, path: '/', value: token(data) }]
  assert.equal(sessionState(cookie(value), expected, 4999).status, 'READY')
  assert.equal(sessionState(cookie(value), expected, 5000).status, 'MEDIA_VAULT_SIGN_IN_REQUIRED')
  assert.throws(() => sessionState(cookie({ ...value, iss: 'https://elsewhere.invalid/auth/v1' }), expected, 4000), { code: 'WRONG_QA_OR_BETA_SESSION' })
  assert.throws(() => sessionState(cookie(value), 'wrong', 4000), { code: 'WRONG_QA_OR_BETA_SESSION' })
  assert.equal(isLoginRequired(preview + '/login', 200), 'MEDIA_VAULT_SIGN_IN_REQUIRED')
  assert.equal(isLoginRequired(preview + '/login', 401), 'VERCEL_SIGN_IN_REQUIRED')
  assert.equal(isLoginRequired(preview + '/', 200), null)
})

test('browser request boundary permits local Books, valid login and guarded Next actions', () => {
  const route = (pathname, options = {}) => requestKind({ url: preview + pathname, method: 'GET', ...options })
  assert.equal(route('/discover'), 'ALLOW')
  assert.equal(route('/api/catalog-search', { method: 'POST', payload: { source: 'local-only', type: 'book' } }), 'ALLOW')
  assert.equal(route('/api/catalog-search', { method: 'POST', payload: { source: 'primary', type: 'movie' } }), 'BLOCK')
  assert.equal(route('/api/catalog-discover'), 'BLOCK')
  assert.equal(route('/auth/callback'), 'BLOCK')
  assert.equal(route('/login', { login: false, serverAction: true, method: 'POST' }), 'BLOCK')
  assert.equal(route('/login', { login: true, serverAction: true, method: 'POST' }), 'LOGIN')
  assert.equal(route('/discover', { serverAction: true, method: 'POST' }), 'MUTATION')
  assert.equal(route('/items', { serverAction: true, method: 'POST' }), 'BLOCK')
  assert.equal(requestKind({ url: beta + '/rest/v1/items', method: 'DELETE', login: false }), 'BLOCK')
  assert.equal(requestKind({ url: 'https://github.com/login', method: 'GET', login: false }), 'BLOCK')
  assert.equal(requestKind({ url: 'https://github.com/login', method: 'GET', login: true }), 'ALLOW')
})

test('fixture markers are deterministic and the exact scoped write can only be sent once', () => {
  const first = fixturesFor(makeScope(id), book.editions)
  const copy = fixturesFor(makeScope(id), book.editions)
  assert.deepEqual(first, copy)
  assert.notEqual(first[0].title, first[1].title)
  const f = first[0]
  const events = []
  const permit = oneSave(f, event => events.push(event))
  const item = { type: 'Book', title: f.title, notes: f.notes, status: f.status, rating: '8', progress: '17', imageUrl: '' }
  const raw = JSON.stringify([item, 'local:' + f.edition.id])
  assert.equal(permit('null'), false)
  assert.equal(permit(JSON.stringify([{ ...item, title: 'other' }, 'local:' + f.edition.id])), false)
  assert.equal(permit(JSON.stringify([item, 'local:' + ru.id])), false)
  assert.equal(permit(raw), true)
  assert.equal(permit(raw), false)
  assert.deepEqual(events, ['SEND_AUTHORIZED'])
})

test('reconciliation only reads, stops on conflicting identity, and flags unknown state', async () => {
  let count = 0
  assert.equal(await reconcile(async () => ++count === 2 ? 'confirmed' : undefined, [0, 0]), 'confirmed')
  assert.equal(count, 2)
  await assert.rejects(reconcile(async () => undefined, [0, 0]), { code: 'EXACT_STATE_UNCONFIRMED' })
  await assert.rejects(reconcile(async () => { throw new Error('wrong owner') }, [0,0]), /wrong owner/)
})

test('cleanup can only delete the exact QA-A book with guarded filters', async () => {
  const f = fixturesFor(makeScope(id), book.editions)[0]
  f.id = 'b31609da-0eca-4936-8f19-e71ae8cfe2d0'
  const key = token({ iss: 'supabase', ref: new URL(beta).hostname.split('.')[0], role: 'anon', exp: Date.now() / 1000 + 600 })
  const calls = []
  const api = bindApi(key, { subject: id, access: 'synthetic' }, async (url, options) => {
    calls.push([url, options.method])
    return Response.json([{ id: f.id }])
  })
  const row = { id: f.id, user_id: id, title: f.title, notes: f.notes, type: 'Book', image_url: null }
  assert.throws(() => api.remove(f, { ...row, notes: 'changed' }), { code: 'CLEANUP_TARGET_UNVERIFIED' })
  assert.throws(() => api.remove(f, { ...row, image_url: 'changed' }), { code: 'CLEANUP_TARGET_UNVERIFIED' })
  assert.equal(calls.length, 0)
  await api.remove(f, row)
  const [[url, method]] = calls
  assert.equal(method, 'DELETE')
  assert.equal(url.origin, beta)
  assert.equal(url.pathname, '/rest/v1/items')
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    id: 'eq.' + f.id, user_id: 'eq.' + id, title: 'eq.' + f.title, notes: 'eq.' + f.notes,
    type: 'eq.Book', image_url: 'is.null', select: 'id',
  })
})

test('catalog snapshot proves nine known identities and changes on metadata drift', async () => {
  const rows = works.flatMap(w => [
    { id: w.id, title: w.title, work_kind: 'work', parent_work_id: null },
    ...w.editions.map(e => ({ id: e.id, title: e.title, work_kind: 'edition', parent_work_id: w.id })),
  ]).sort((a, b) => a.id.localeCompare(b.id))
  const details = rows.map(row => ({ catalog_id: row.id, publisher: null }))
  const collections = {
    catalog_works: rows,
    catalog_book_details: details,
    catalog_aliases: Array.from({ length: 5 }, (_, i) => ({ id: i })),
    catalog_external_ids: Array.from({ length: 12 }, (_, i) => ({ id: i })),
  }
  const api = { catalog: async (table, filters) => {
    if (table === 'catalog_works') assert.deepEqual(filters, { media_type: 'eq.Book' })
    else assert.match(Object.values(filters)[0], /^in\.\(/)
    return collections[table]
  } }
  const before = await catalogSnapshot(api, works)
  assert.equal(before, await catalogSnapshot(api, works))
  details[0].publisher = 'Changed'
  assert.notEqual(before, await catalogSnapshot(api, works))
  rows.find(row => row.work_kind === 'edition').parent_work_id = null
  await assert.rejects(catalogSnapshot(api, works), { code: 'CATALOG_WORK_EDITION_MISMATCH' })
})

function searchBody(edition) {
  return {
    data: [{ type: 'Book', imageUrl: '', authors: book.authors, book: {
      workId: 'local:' + book.id, originalTitle: book.title,
      editions: [{ ...edition, id: 'local:' + edition.id, coverUrl: '' }],
    } }],
  }
}

test('EN/RU exact responses share the work and preserve their independent edition identities', () => {
  assert.equal(en.isbn13, '9780547928227')
  assert.equal(ru.isbn13, '9785170838912')
  editionData(searchBody(en), book, en)
  editionData(searchBody(ru), book, ru)
  assert.throws(() => editionData(searchBody(en), book, ru), { code: 'EDITION_IDENTITY_MISMATCH' })
  assert.throws(() => editionData(searchBody({ ...ru, publisher: 'Wrong' }), book, ru), { code: 'EDITION_RESPONSE_FIELD_MISMATCH_PUBLISHER' })
})

test('Chrome persists each profile independently and the Russian facts match by field', async () => {
  const chrome = await browserEngine()
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'mv-qa-browser-'))
  const dirs = [privateDir(join(root, 'media-vault-qa-a')), privateDir(join(root, 'media-vault-qa-b'))]
  const origin = 'https://synthetic-profile.invalid'
  const myCookie = value => ({ name: 'synthetic-session', value, url: origin, httpOnly: true, secure: true, expires: Date.now() / 1000 + 600 })
  const start = dir => chrome.launchPersistentContext(dir, chromeOptions({ offline: true, headless: true }))
  const withProfile = async (dir, fn) => {
    const context = await start(dir)
    try { await fn(context) } finally { await context.close() }
  }
  try {
    await withProfile(dirs[0], ctx => ctx.addCookies([myCookie('profile-a')]))
    await withProfile(dirs[1], async ctx => {
      assert.equal((await ctx.cookies(origin)).length, 0)
      await ctx.addCookies([myCookie('profile-b')])
    })
    for (const [index, value] of ['profile-a', 'profile-b'].entries()) {
      await withProfile(dirs[index], async ctx => {
        assert.equal((await ctx.cookies(origin))[0]?.value, value)
      })
      assert.equal(lstatSync(dirs[index]).mode & 0o777, 0o700)
    }
    await withProfile(dirs[0], async context => {
      const page = context.pages()[0]
      const fields = e => [
        ['ISBN-13', e.isbn13], ['Publisher', e.publisher], ['Publication date', e.publicationDate],
        ['Language', e.language], ['Format', e.format],
      ].map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + value + '<span class="sr-only"> · Local Catalog</span></dd></div>').join('')
      const source = readFileSync(new URL('../../components/catalog/CatalogDiscover.tsx', import.meta.url), 'utf8')
      const type = source.match(/type="([^"]+)" inputMode="search" enterKeyHint="search"/)?.[1]
      assert.equal(type, 'text')
      await page.setContent('<label for="isbn">Title, author or ISBN</label><input id="isbn" type="' + type +
        '" inputmode="search"><section id="en">' + fields(en) + '</section><section id="ru">' + fields(ru) + '</section>')
      const input = page.getByRole('textbox', { name: 'Title, author or ISBN', exact: true })
      assert.equal(await page.getByRole('searchbox', { name: 'Title, author or ISBN', exact: true }).count(), 0)
      await input.fill(ru.isbn13)
      assert.equal(await input.inputValue(), '9785170838912')
      await verifyBrowserFields(page.locator('#en'), en)
      await verifyBrowserFields(page.locator('#ru'), ru)
      await assert.rejects(verifyBrowserFields(page.locator('#ru'), { ...ru, publisher: 'Wrong' }),
        { code: 'EDITION_FIELD_MISMATCH_PUBLISHER' })

      // The exact preview origin is fulfilled locally. Browser offline mode and a
      // DNS rule prevent outbound access even if the mock fails to match.
      let publisherMismatch = false
      let failRequest = false
      const forwarded = []
      await context.route('**/*', async route => {
        const url = new URL(route.request().url())
        if (url.origin !== preview) return route.abort()
        if (url.pathname === '/api/catalog-search') {
          const request = route.request()
          const payload = request.postDataJSON()
          forwarded.push(payload.query)
          assert.equal(isbnSearchRequest(url, request.method(), payload, payload.query), true)
          if (failRequest) return route.abort('failed')
          return route.fulfill({ json: searchBody(book.editions.find(e => e.isbn13 === payload.query)) })
        }
        if (url.pathname !== '/discover') return route.abort()
        const dom = Object.fromEntries(book.editions.map(e => [e.isbn13,
          fields(publisherMismatch && e === ru ? { ...e, publisher: 'Wrong' } : e)]))
        const data = Object.fromEntries(book.editions.map(e => [e.isbn13, e.id]))
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>Discover</h1><label for="isbn">Title, author or ISBN</label>' +
          '<input id="isbn" type="text"><main></main><script>' +
          'const data = ' + JSON.stringify(data) + '; const fields = ' + JSON.stringify(dom) + ';' +
          'let timer; document.querySelector("input").oninput=function(){const q=this.value; clearTimeout(timer);' +
          'timer=setTimeout(async()=>{const dest=new URL(location.href); dest.searchParams.set("q",q);' +
          'history.replaceState(null,"",dest); if(q.length<2)return;' +
          'await fetch("/api/catalog-search",{method:"POST",headers:{"content-type":"application/json"},' +
          'body:JSON.stringify({query:q,type:"book",source:"local-only",mode:"full",page:1})}).catch(()=>null);' +
          'const main=document.querySelector("main"); main.innerHTML=\'<article data-cinema-candidate="true">' +
          '<span role="img" aria-label="Book cover placeholder">Book</span><p>J. R. R. Tolkien</p><button aria-label="Preview Hobbit">Open</button></article>\';' +
          'main.querySelector("button").onclick=()=>{const d=document.createElement("dialog");' +
          'd.innerHTML=\'<span role="img" aria-label="Book cover placeholder">Book</span><dl>\'+fields[q]+\'</dl>' +
          '<label for="edition">Choose edition</label><select id="edition"><option value="local:\'+data[q]+\'">Edition</option></select>\';' +
          'main.appendChild(d); d.showModal()};},45);};</script>' })
      })
      for (const edition of book.editions) {
        const stages = []
        await isbn({ page }, book, edition, async (name, action) => { stages.push(name); return action() })
        assert.deepEqual(stages, [
          'SEARCH_INPUT_READY', 'SEARCH_SUBMITTED', 'REQUEST_OBSERVED', 'RESPONSE_RECEIVED', 'RESPONSE_PARSED',
          'RESULT_RENDERED', 'WORK_IDENTIFICATION', 'EDITION_DETAILS', 'EDITION_SELECTION',
        ])
      }
      publisherMismatch = true
      let failedStage
      await assert.rejects(isbn({ page }, book, ru, async (name, action) => {
        try { return await action() } catch (error) { failedStage = name; throw error }
      }), { code: 'EDITION_FIELD_MISMATCH_PUBLISHER' })
      assert.equal(failedStage, 'EDITION_DETAILS')
      failRequest = true
      await assert.rejects(isbn({ page }, book, ru, async (name, action) => {
        try { return await action() } catch (error) { failedStage = name; throw error }
      }), { code: 'ISBN_REQUEST_TRANSPORT_FAILED' })
      assert.equal(failedStage, 'RESPONSE_RECEIVED')
      assert.deepEqual(forwarded, [en.isbn13, ru.isbn13, ru.isbn13, ru.isbn13])

      const [bookEn, bookRu] = fixturesFor(makeScope(id), book.editions)
      bookEn.id = 'b31609da-0eca-4936-8f19-e71ae8cfe2d0'
      bookRu.id = '8bdeb94d-ed92-4cc4-afcc-a150f1dede3a'
      const card = f => '<a href="/items/' + f.id + '?returnTo=%2F"><h3>' + f.title + '</h3></a>'
      await page.setContent('<main><h1>Library</h1><section><h2>Continue</h2>' + card(bookEn) +
        '</section><section><h2>Books</h2>' + card(bookEn) + card(bookRu) + '</section></main>')
      const title = page.locator('main').getByRole('heading', { name: bookEn.title, exact: true })
      await assert.rejects(title.waitFor({ state: 'visible', timeout: 1000 }), /strict mode violation/)
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 })
        assert.deepEqual(await sampleLibraryCard(page), { id: bookEn.id, title: bookEn.title })
        for (const f of [bookEn, bookRu]) {
          const link = libraryItemLink(page, f)
          await link.waitFor({ state: 'visible', timeout: 1000 })
          assert.equal((await link.getAttribute('href')).split('?')[0], '/items/' + f.id)
        }
      }
      await page.setContent('<main><h1>Library</h1><h3>No items match these filters.</h3></main>')
      assert.equal(await sampleLibraryCard(page), null)
    })
  } finally { rmSync(root, { recursive: true }) }
})
