import assert from 'node:assert/strict'

export const fixture = {
  owner: '10000000-0000-4000-8000-000000000001',
  other: '10000000-0000-4000-8000-000000000002',
  item: '20000000-0000-4000-8000-000000000001',
  hidden: '20000000-0000-4000-8000-000000000002',
  list: '30000000-0000-4000-8000-000000000001',
  privateList: '30000000-0000-4000-8000-000000000002',
}
const publicKeys = 'id,user_id,title,type,status,progress,total_progress,last_progress_at,rating,image_url,started_at,completed_at,favorite,genres,external_rating_label,external_rating_value,external_source,external_id,created_at'.split(',')
const exposed = /synthetic private notes|synthetic hidden notes|private edit marker|Synthetic public title|Synthetic private title|Secret source/
const withoutScripts = html => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
const plain = html => withoutScripts(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

export async function runHttpCases({ apiOrigin, appOrigin, tokens, report, cookies }) {
  for (const address of [apiOrigin, appOrigin]) {
    assert.match(address, /^http:\/\/127\.0\.0\.1:\d+$/)
  }
  const cases = []
  const test = (group, label, run) => cases.push({ group, label, run })
  const { owner, item, hidden, list, privateList } = fixture
  const where = id => `id=eq.${id}`
  const publicPath = `public_items?${where(item)}`
  const ownerPath = `items?${where(item)}&select=id,user_id,notes,rating,volume_progress,progress,last_progress_at`
  let previous
  let edited
  let statuses = []

  async function request(origin, path, { headers = {}, method = 'GET', body } = {}) {
    const response = await fetch(origin + path, {
      headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(12_000), redirect: 'manual',
    })
    statuses.push(response.status)
    const data = await response.text()
    return { status: response.status, range: response.headers.get('content-range'), data }
  }
  async function data(path, { role, ...options } = {}) {
    const headers = { ...options.headers, ...(role ? { authorization: `Bearer ${tokens[role]}` } : {}) }
    const result = await request(apiOrigin, '/rest/v1/' + path, { ...options, headers })
    return { ...result, data: result.data ? JSON.parse(result.data) : null }
  }
  async function app(path, { role, ...options } = {}) {
    return request(appOrigin, path, { ...options, headers: { ...options.headers, ...(role ? { cookie: cookies(role) } : {}) } })
  }
  const rows = (response, statuses = [200]) => {
    assert.ok(statuses.includes(response.status), `HTTP ${response.status}`)
    assert.ok(Array.isArray(response.data), 'expected array response')
    return response.data
  }
  const okPage = response => {
    assert.equal(response.status, 200)
    return plain(response.data)
  }
  const publicRow = async role => {
    const [row] = rows(await data(publicPath, { role }))
    assert.ok(row)
    assert.deepEqual(Object.keys(row).sort(), [...publicKeys].sort())
    assert.equal(row.title, 'Saved Manga')
    assert.equal(row.rating, null)
    assert.equal(row.external_rating_value, null)
    assert.equal(row.image_url, null)
    assert.equal(row.total_progress, null)
    assert.equal(row.progress, 3)
  }

  test('anon', 'redacted public projection and exact response columns', () => publicRow())
  test('anon', 'PostgREST rejects an invalid bearer token', async () => {
    const result = await data(publicPath, { headers: { Authorization: 'Bearer invalid-fixture-token' } })
    assert.equal(result.status, 401)
  })
  test('anon', 'private base rows and items in a private profile are absent', async () => {
    assert.deepEqual(rows(await data(`items?${where(item)}&select=id`)), [])
    assert.deepEqual(rows(await data(`public_items?${where(hidden)}`)), [])
  })
  test('anon', 'private columns cannot be selected through the projection', async () => {
    for (const key of ['notes', 'volume_progress']) {
      const result = await data(`${publicPath}&select=${key}`)
      assert.equal(result.status, 400)
      assert.equal(result.data.code, '42703')
    }
  })
  test('anon', 'private helper schema is outside the Data API', async () => {
    const result = await data('items?select=id', { headers: { 'Accept-Profile': 'media_vault_public_projection' } })
    assert.equal(result.status, 406)
    assert.equal(result.data.code, 'PGRST106')
  })
  test('anon', 'writes through the view are denied', async () => {
    const result = await data(publicPath, { method: 'PATCH', body: { progress: 21 } })
    assert.ok([401, 403, 405].includes(result.status), `HTTP ${result.status}`)
  })
  test('anon', 'counted pages obey the 2-row cap, stable sort and public predicates', async () => {
    const ids = []
    for (const offset of [0, 2, 4]) {
      const result = await data(`public_items?user_id=eq.${owner}&select=id,type&order=created_at.desc,id.asc&limit=2&offset=${offset}`,
        { headers: { Prefer: 'count=exact' } })
      const page = rows(result, [200, 206])
      assert.equal(result.range, `${offset}-${Math.min(offset + 1, 4)}/5`)
      ids.push(...page.map(row => row.id))
    }
    assert.deepEqual(ids.map(id => id.at(-1)), ['1', '6', '3', '4', '5'])
    const filtered = await data(`public_items?user_id=eq.${owner}&type=in.(Manga,Manhwa)&status=eq.Planning&select=id&order=created_at.desc`,
      { headers: { Prefer: 'count=exact' } })
    assert.equal(filtered.range, '0-1/2')
    assert.deepEqual(rows(filtered).map(row => row.id.at(-1)), ['1', '6'])
  })

  test('owner', 'owner can read raw notes, rating, chapter and volume progress', async () => {
    ;[previous] = rows(await data(ownerPath, { role: 'owner' }))
    assert.equal(previous.user_id, owner)
    assert.equal(previous.notes, 'synthetic private notes')
    assert.equal(previous.rating, 8)
    assert.equal(previous.volume_progress, 5)
    assert.equal(previous.progress, 3)
  })
  test('owner', 'the owner sees the same redaction when using the public view', () => publicRow('owner'))

  test('cross-user', 'other authenticated user cannot read owner row or private membership', async () => {
    assert.deepEqual(rows(await data(ownerPath, { role: 'other' })), [])
    assert.deepEqual(rows(await data(`list_items?list_id=eq.${privateList}&select=id`, { role: 'other' })), [])
    await publicRow('other')
  })
  test('cross-user', 'foreign PATCH matches zero rows and preserves owner fields', async () => {
    const response = await data(`items?${where(item)}`, { role: 'other', method: 'PATCH',
      headers: { Prefer: 'return=representation' }, body: { notes: 'unexpected edit' } })
    assert.deepEqual(rows(response), [])
    assert.deepEqual(rows(await data(ownerPath, { role: 'owner' })), [previous])
  })

  test('profile and list', 'public membership contains three own items and excludes inconsistent link', async () => {
    const result = await data(`list_items?list_id=eq.${list}&select=item_id&order=id&limit=2`, { headers: { Prefer: 'count=exact' } })
    assert.equal(result.range, '0-1/3')
    assert.deepEqual(rows(result, [200, 206]).map(row => row.item_id.at(-1)), ['1', '5'])
    const next = rows(await data(`list_items?list_id=eq.${list}&select=item_id&order=id&offset=2`))
    assert.deepEqual(next.map(row => row.item_id.at(-1)), ['6'])
  })
  test('profile and list', 'real public profile ignores legacy rating filters and keeps all five cards', async () => {
    const result = await app('/u/smoke-owner?rating=9plus&sort=rating-desc')
    const html = okPage(result)
    for (const title of ['Saved Manga', 'Saved Anime', 'Saved Movie', 'Saved Book', 'Saved Manhwa']) assert.ok(html.includes(title))
    assert.match(html, /Showing 5 of 5 public items/)
    assert.doesNotMatch(result.data, exposed)
    assert.doesNotMatch(html, /Highest rating|Rating filter|\/10/)
  })
  test('profile and list', 'real shared list renders exactly its eligible records and masked cards', async () => {
    const result = await app('/u/smoke-owner/lists/shared')
    const html = okPage(result)
    assert.match(html, /Items in list 3/)
    for (const title of ['Saved Manga', 'Saved Book', 'Saved Manhwa']) assert.ok(html.includes(title))
    assert.doesNotMatch(html, /Saved Anime|Saved Movie|\/10/)
    assert.doesNotMatch(result.data, exposed)
  })
  test('profile and list', 'private profile and private list render approved unavailable states', async () => {
    // These existing pages return a generic 200 state instead of exposing an existence distinction.
    assert.match(okPage(await app('/u/smoke-other')), /Profile not found/)
    assert.match(okPage(await app('/u/smoke-owner/lists/private')), /Public list not found/)
    assert.match(okPage(await app(`/public/${owner}`)), /Visible items 5/)
  })

  test('shared page', 'legacy rating URL does not empty the public advanced search', async () => {
    for (const role of [undefined, 'other']) {
      const result = await app(`/share/${owner}?ratingMin=9&ratingMax=10&sort=rating&preset=masters`, { role })
      const html = okPage(result)
      assert.match(html, /Showing 5 of 5 items found/)
      assert.doesNotMatch(html, /Rating Range|Rating \(High-Low\)|\/10/)
      assert.doesNotMatch(result.data, exposed)
    }
  })
  test('shared page', 'public title order and type filter still work with stale rating params', async () => {
    const html = okPage(await app(`/share/${owner}?types=Manga&sortBy=title&ratingMin=10`))
    assert.match(html, /Showing 2 of 5 items found/)
    assert.match(html, /Saved Manga/)
    assert.match(html, /Saved Manhwa/)
    assert.doesNotMatch(html, /Saved Book/)
  })
  test('shared page', 'authenticated owner retains personal rating filter and sort', async () => {
    const html = okPage(await app('/share/me?ratingMin=8&ratingMax=8&sortBy=rating', { role: 'owner' }))
    assert.match(html, /Showing 1 of 5 items found/)
    assert.match(html, /Rating Range/)
    assert.match(html, /Synthetic public title/)
    assert.match(html, /8\s*\/10/)
  })

  test('owner', 'owner PATCH changes only the selected synthetic private fields', async () => {
    const response = await data(ownerPath, { role: 'owner', method: 'PATCH',
      headers: { Prefer: 'return=representation' }, body: { notes: 'private edit marker', rating: 9, volume_progress: 6 } })
    ;[edited] = rows(response)
    assert.deepEqual(edited, { ...previous, notes: 'private edit marker', rating: 9, volume_progress: 6 })
  })
  test('owner', 'application edit page and progress route use authenticated owner permissions', async () => {
    const html = okPage(await app(`/items/${item}/edit`, { role: 'owner' }))
    assert.match(html, /Synthetic public title/)
    assert.match(html, /Volume/)
    const body = { progress: edited.progress, lastProgressAt: edited.last_progress_at }
    assert.equal((await app(`/api/items/${item}/progress`, { method: 'POST', body })).status, 401)
    assert.equal((await app(`/api/items/${item}/progress`, { role: 'other', method: 'POST', body })).status, 404)
    const changed = await app(`/api/items/${item}/progress`, { role: 'owner', method: 'POST', body })
    assert.equal(changed.status, 200)
    assert.equal(JSON.parse(changed.data).data.progress, 4)
    const [read] = rows(await data(ownerPath, { role: 'owner' }))
    assert.equal(read.notes, edited.notes)
    assert.equal(read.rating, edited.rating)
    assert.equal(read.volume_progress, edited.volume_progress)
    assert.equal(read.progress, 4)
    const detail = await app(`/items/${item}`, { role: 'owner' })
    assert.equal(detail.status, 200)
    const bars = withoutScripts(detail.data).match(/<div\b[^>]*\brole="progressbar"[^>]*>/g) ?? []
    assert.ok(bars.some(bar => bar.includes('aria-valuenow="4"') && bar.includes('aria-valuetext="ch. 4 / 60 · vol. 6"')))
  })
  test('cross-user', 'after legitimate editing the public record and page still omit private fields', async () => {
    const [row] = rows(await data(publicPath, { role: 'other' }))
    assert.equal(row.rating, null)
    assert.ok(!('volume_progress' in row) && !('notes' in row))
    assert.equal(row.progress, 4)
    const result = await app('/u/smoke-owner?rating=rated', { role: 'other' })
    assert.match(okPage(result), /Showing 5 of 5 public items/)
    assert.doesNotMatch(result.data, exposed)
    assert.doesNotMatch(result.data, /vol\. 6/)
  })

  test('backup', 'inconsistent memberships fail closed; exact synthetic owner cleanup permits export', async () => {
    const broken = await app('/api/backup', { role: 'owner' })
    assert.equal(broken.status, 500)
    assert.match(JSON.parse(broken.data).error, /unavailable list items/)
    const removed = rows(await data(`list_items?id=eq.40000000-0000-4000-8000-000000000004&user_id=eq.${owner}`,
      { role: 'owner', method: 'DELETE', headers: { Prefer: 'return=representation' } }))
    assert.equal(removed.length, 1)
    assert.equal(removed[0].id, '40000000-0000-4000-8000-000000000004')
  })
  test('backup', 'private JSON export paginates all owner items, volumes, collections and history', async () => {
    assert.equal((await app('/api/backup')).status, 401)
    const exported = await app('/api/backup', { role: 'owner' })
    assert.equal(exported.status, 200)
    const backup = JSON.parse(exported.data)
    assert.equal(backup.version, 3)
    assert.equal(backup.items.length, 5)
    assert.equal(new Set(backup.items.map(row => row.id)).size, 5)
    assert.ok(backup.items.every(row => row.id !== hidden))
    const manga = backup.items.find(row => row.id === item)
    assert.equal(manga.volume_progress, 6)
    assert.equal(manga.progress, 4)
    assert.equal(manga.notes, 'private edit marker')
    assert.equal(backup.history.source_user_id, owner)
    assert.ok(backup.history.progress_events.every(row => row.user_id === owner))
    assert.ok(backup.lists.every(row => row.item_ids.every(id => backup.items.some(item => item.id === id))))
  })
  test('backup', 'owner CSV includes independent volumes and share JSON omits notes/history', async () => {
    const csv = await app('/api/backup?format=csv', { role: 'owner' })
    assert.equal(csv.status, 200)
    assert.ok(csv.data.split('\n')[0].includes('Volume Progress'))
    assert.ok(csv.data.includes('private edit marker'))
    const shared = await app('/api/backup?scope=share-export', { role: 'owner' })
    assert.equal(shared.status, 200)
    const payload = JSON.parse(shared.data)
    assert.ok(!('history' in payload))
    assert.ok(payload.items.every(row => row.notes === '' && !('work_identity' in row)))
    assert.doesNotMatch(shared.data, /private edit marker/)
  })

  let failed = 0
  for (const { group, label, run } of cases) {
    statuses = []
    try {
      await run()
      report({ group, label, result: 'PASS', statuses })
    } catch (error) {
      failed += 1
      // Report only assertion position to avoid printing private data or headers.
      const location = String(error.stack).match(/security-data-api-http-cases\.mjs:(\d+):\d+/)?.[1]
      report({ group, label, result: 'FAIL', statuses, ...(location && { line: Number(location) }) })
    }
  }
  return { total: cases.length, passed: cases.length - failed, failed }
}
