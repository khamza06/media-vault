import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { chromium, expect } from '@playwright/test'
import { fixture } from './security-data-api-http-cases.mjs'

// Runs only inside the existing disposable PostgREST/Next.js smoke environment.
export async function runBrowserCases({ appOrigin, tokens, output, report }) {
  assert.match(appOrigin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const screenshots = join(output, 'screenshots')
  mkdirSync(screenshots, { recursive: true, mode: 0o700 })
  const browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true,
    args: ['--disable-sync', '--disable-background-networking', '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  const results = []
  const measurements = []
  const previewDiagnostics = []
  async function check(label, run) {
    try { await run(); results.push({ label, result: 'PASS' }) }
    catch (error) {
      const line = String(error.stack).match(/v13-local-browser-cases\.mjs:(\d+):\d+/)?.[1]
      const reason = /strict mode violation/i.test(String(error.message)) ? 'LOCATOR_AMBIGUOUS'
        : /timeout|timed out/i.test(String(error.message)) ? 'BOUNDED_TIMEOUT' : 'ASSERTION'
      results.push({ label, result: 'FAIL', reason, ...(line && { line: Number(line) }) })
    }
    report({ group: 'local browser', ...results.at(-1) })
  }
  try {
    for (const width of [1440, 390]) for (const locale of ['en', 'ru']) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
      await context.route('**/*', route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort())
      await context.addCookies(Object.entries({ 'media-vault-access-token': tokens.owner,
        'media-vault-refresh-token': 'synthetic-unused', 'media-vault-locale': locale })
        .map(([name, value]) => ({ url: appOrigin, name, value, httpOnly: true })))
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', () => errors.push('PAGE_ERROR'))
      page.on('response', response => { if (response.status() >= 500) errors.push('HTTP_5XX') })
      const name = `${width}-${locale}`
      const dimensions = async () => {
        const measured = await page.evaluate(() => ({ width: innerWidth, dpr: devicePixelRatio,
          clientWidth: document.documentElement.clientWidth,
          documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth,
          overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > document.documentElement.clientWidth + 1 }))
        measurements.push({ ...measured, path: new URL(page.url()).pathname, locale })
        assert.equal(measured.width, width)
        assert.equal(measured.overflow, false)
      }
      try {
        await check(`${name} Premiere Home / Vault Index / exact-ID return and filters`, async () => {
          assert.equal((await page.goto(appOrigin + '/')).status(), 200)
          await expect(page.locator('main.phase-one-page:visible')).toBeVisible()
          await page.screenshot({ path: join(screenshots, `home-${name}.png`), fullPage: true })
          await dimensions()
          await page.locator('a[href="/library"]:visible').first().click()
          await expect(page).toHaveURL(/\/library/)
          await expect(page.locator('main.phase-one-page:visible')).toBeVisible()
          const filtered = '/library?type=Manga&sort=title-asc&q=Synthetic'
          await page.goto(appOrigin + filtered)
          const card = page.locator(`main.phase-one-page a[href^="/items/${fixture.item}"]:visible`).first()
          await expect(card).toBeVisible()
          await dimensions()
          await page.screenshot({ path: join(screenshots, `library-${name}.png`), fullPage: true })
          await card.click()
          await expect(page).toHaveURL(new RegExp(`/items/${fixture.item}\\?`))
          await expect(page.getByRole('spinbutton', { name: locale === 'ru' ? 'Текущая глава' : 'Current Chapter' })).toBeVisible()
          if (locale === 'ru') {
            await expect(page.locator('main').getByText('Читаю', { exact: true }).first()).toBeVisible()
            await expect(page.locator('main').getByText('Манга', { exact: true }).first()).toBeVisible()
          }
          await dimensions()
          await page.screenshot({ path: join(screenshots, `item-${name}.png`), fullPage: true })
          const back = page.locator('main a[href^="/library?"]').first()
          await expect(back).toBeVisible()
          const saved = new URL(await back.getAttribute('href'), appOrigin)
          assert.equal(saved.searchParams.get('type'), 'Manga')
          assert.equal(saved.searchParams.get('sort'), 'title-asc')
          assert.equal(saved.searchParams.get('q'), 'Synthetic')
          await back.click()
          await expect(page.locator(`a[href^="/items/${fixture.item}"]`).first()).toBeVisible()
          await dimensions()
        })
        if (width === 1440 && locale === 'en') {
          await check('native server actions preserve independent chapter/volume and notes after reload', async () => {
            await page.goto(`${appOrigin}/items/${fixture.item}`)
            const chapter = page.getByRole('spinbutton', { name: 'Current Chapter' })
            const volume = page.getByRole('spinbutton', { name: 'Volumes read' })
            const save = async (field, value, enter) => {
              await field.fill(String(value))
              const response = page.waitForResponse(response => response.request().method() === 'POST' && response.request().headers()['next-action'])
              if (enter) await field.press('Enter')
              else await page.getByRole('button', { name: 'Save progress', exact: true }).click()
              assert.equal((await response).status(), 200)
              await page.reload()
            }
            await save(chapter, 12, false)
            await expect(chapter).toHaveValue('12')
            await save(volume, 2, true)
            await expect(chapter).toHaveValue('12')
            await expect(volume).toHaveValue('2')
            await save(chapter, 13, false)
            await expect(volume).toHaveValue('2')
            await save(volume, 3, true)
            await expect(chapter).toHaveValue('13')
            await expect(volume).toHaveValue('3')
            await expect(page.getByText('private edit marker', { exact: true })).toBeVisible()
          })
          await check('private JSON download previews without a restore write', async () => {
            const exported = await context.request.get(appOrigin + '/api/backup')
            assert.equal(exported.status(), 200)
            const body = await exported.body()
            const parsed = JSON.parse(body.toString())
            assert.equal(parsed.items.find(row => row.id === fixture.item).volume_progress, 3)
            await page.goto(appOrigin + '/backup')
            let writes = 0
            const onRequest = request => { if (request.method() === 'POST') writes += 1 }
            page.on('request', onRequest)
            try {
              // Use the real visible control. A direct setter can target the
              // streamed SSR input before React replaces/hydrates that node.
              const chooser = page.waitForEvent('filechooser')
              await page.getByText('Choose file', { exact: true }).click()
              await (await chooser).setFiles({ name: 'synthetic-vault.json', mimeType: 'application/json', buffer: body })
              await expect(page.getByText(/Backup parsed/).filter({ visible: true })).toBeVisible()
              assert.equal(writes, 0)
            } catch (error) {
              const text = await page.locator('main').last().innerText()
              previewDiagnostics.push({
                uploaded: await page.getByLabel('Media Vault backup file', { exact: true }).evaluate(input => input.files?.length === 1),
                selectedNameVisible: text.includes('synthetic-vault.json'),
                reading: text.includes('Reading backup...'),
                parsed: text.includes('Backup parsed'),
                formatError: /not valid JSON|format is not recognized|No valid Media Vault/.test(text),
                historyError: /Backup history|history timestamps|history progress|history references/.test(text),
                graphError: /Backup v2|Backup lists|List item references|list references/.test(text),
              })
              await page.screenshot({ path: join(screenshots, 'backup-preview-failure.png'), fullPage: true })
              throw error
            } finally { page.off('request', onRequest) }
          })
          await check('real JSON v3 restore retains volumes/history, preserves existing items and links to Library', async () => {
            const before = await (await context.request.get(appOrigin + '/api/backup')).json()
            const restoredId = '50000000-0000-4000-8000-000000000001'
            const eventId = '60000000-0000-4000-8000-000000000001'
            const original = before.items.find(row => row.id === fixture.item)
            const restored = { ...original, id: restoredId, title: 'Synthetic restored Manga',
              external_source: null, external_id: null, notes: 'Synthetic restored note' }
            delete restored.work_identity
            const payload = { ...before, items: [restored], lists: [], history: {
              source_user_id: fixture.owner, progress_events: [{ id: eventId,
                user_id: fixture.owner, item_id: restoredId, media_type: 'Manga',
                from_progress: 0, to_progress: 13, occurred_at: '2020-01-01T12:00:00.123456Z' }],
            } }
            const chooser = page.waitForEvent('filechooser')
            await page.getByText('Choose file', { exact: true }).click()
            await (await chooser).setFiles({ name: 'synthetic-restore.json', mimeType: 'application/json',
              buffer: Buffer.from(JSON.stringify(payload)) })
            await expect(page.getByText('Synthetic restored Manga', { exact: true }).first()).toBeVisible()
            await page.getByRole('button', { name: 'Restore selected items', exact: true }).click()
            await expect(page.getByText(/Restored 1 items\./).filter({ visible: true }).first()).toBeVisible({ timeout: 15000 })
            const after = await (await context.request.get(appOrigin + '/api/backup')).json()
            const row = after.items.find(row => row.id === restoredId)
            assert.equal(row.progress, 13)
            assert.equal(row.volume_progress, 3)
            assert.equal(row.notes, 'Synthetic restored note')
            assert.equal(after.items.length, before.items.length + 1)
            assert.deepEqual(after.items.filter(row => row.id !== restoredId), before.items)
            assert.deepEqual(after.lists, before.lists)
            const event = after.history.progress_events.find(row => row.id === eventId)
            assert.equal(event.item_id, restoredId)
            assert.equal(event.to_progress, 13)
            const stranger = await browser.newContext({ serviceWorkers: 'block' })
            try {
              await stranger.addCookies(Object.entries({ 'media-vault-access-token': tokens.other,
                'media-vault-refresh-token': 'synthetic-unused' })
                .map(([name, value]) => ({ url: appOrigin, name, value, httpOnly: true })))
              const denied = await stranger.request.get(`${appOrigin}/items/${restoredId}`, { maxRedirects: 0 })
              // Next.js streamed notFound() keeps HTTP 200 and adds noindex.
              // Assert the actual unavailable UI and absence of owner content.
              assert.ok([200, 404].includes(denied.status()))
              const html = await denied.text()
              assert.match(html, /not found/i)
              assert.match(html, /noindex/)
              assert.doesNotMatch(html, /Synthetic restored Manga|Synthetic restored note/)
            } finally { await stranger.close() }
            const library = page.getByRole('link', { name: 'Go to Library', exact: true })
            await expect(library).toHaveAttribute('href', '/library')
            await library.click()
            await expect(page).toHaveURL(new RegExp('/library$'))
            await expect(page.locator(`a[href^="/items/${restoredId}"]:visible`).first()).toBeVisible()
          })
        }
        await check(`${name} no critical browser/API errors`, async () => assert.deepEqual(errors, []))
      } finally { await context.close() }
    }
  } finally { await browser.close() }
  return { total: results.length, passed: results.filter(row => row.result === 'PASS').length,
    failed: results.filter(row => row.result === 'FAIL').length, results,
    widths: [1440, 390], locales: ['en', 'ru'], measurements, previewDiagnostics,
    auth: 'local fixture lookup; real PostgREST RLS', hostedRequests: 0 }
}
