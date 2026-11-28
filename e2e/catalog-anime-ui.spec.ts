import { test, expect } from '@playwright/test'
import type { CatalogSearchCandidate } from '../lib/catalog-types'
import catalog from '../lib/verified-anime-manga.json'

test.skip(({ baseURL }) => baseURL !== 'http://127.0.0.1:4179', 'Use the isolated catalog Playwright configuration')

const film = catalog.works[0]
const filmTitles = [film.title, ...film.aliases.map(alias => alias.title)]

const candidate = (format?: 'film' | 'series' | 'season'): CatalogSearchCandidate => ({
  id: 'wikidata:Q12345', provider: 'Wikidata', title: 'Synthetic Anime', type: 'Anime',
  animeFormat: format, status: 'Planning', description: '', imageUrl: '', genres: '',
  totalProgress: '', score: 1, subtitle: null, year: null,
})

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://127.0.0.1:4179') throw new Error('External request blocked')
    if (url.pathname === '/api/catalog-search') {
      const body = route.request().postDataJSON()
      if (body.source === 'wikidata' && body.query === 'Unavailable') {
        return route.fulfill({ status: 503, json: { error: 'Wikidata is temporarily unavailable.' } })
      }
      const format = body.query === 'Series' ? 'series' : body.query === 'Season' ? 'season' : body.query === 'Unknown' ? undefined : 'film'
      const item: CatalogSearchCandidate = body.query === 'Synthetic Manga'
        ? { ...candidate(), title: body.query, type: 'Manga', status: 'Reading' }
        : filmTitles.includes(body.query)
        ? { ...candidate('film'), title: film.title, alternativeTitles: filmTitles.slice(1),
          ...(body.source === 'local-only'
            ? { provider: 'Local', id: `local:${film.id}`, verifiedWorkAlias: `wikidata:${film.qid}` }
            : { id: `wikidata:${film.qid}`, verifiedWorkAlias: `local:${film.id}` }) }
        : candidate(format)
      return route.fulfill({ json: { data: [item], provider: item.provider, page: 1, hasMore: false, discovery: { mode: 'wikidata-only', language: body.discoveryLanguage, limited: false } } })
    }
    if (url.pathname.startsWith('/api/')) throw new Error('Unexpected API access')
    return route.continue()
  })
})

for (const width of [1440, 390]) {
  test(`Anime format labels and Wikidata error recovery at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    for (const [query, label] of [['Film', 'Anime movie'], ['Series', 'Anime TV series'], ['Season', 'Anime season'], ['Unknown', 'Anime']] as const) {
      await page.goto(`/?q=${query}&type=anime&source=wikidata`)
      await expect(page.getByRole('combobox', { name: 'Media type', exact: true })).toHaveText('Anime')
      await page.getByRole('button', { name: 'Preview Synthetic Anime', exact: true }).click()
      const preview = page.getByRole('dialog')
      await expect(preview).toContainText(`Wikidata / ${label}`)
      if (query === 'Unknown') {
        await expect(preview).not.toContainText(/Anime (movie|TV series|season)/)
      }
      await expect(preview).toContainText('wikidata:Q12345')
      await preview.getByRole('button', { name: 'Close preview', exact: true }).click()
    }

    await page.goto('/?q=Unavailable&type=anime&source=wikidata')
    await expect(page.getByText('Wikidata is temporarily unavailable.')).toBeVisible()
    await page.getByRole('button', { name: 'Switch to local-only', exact: true }).click()
    await expect(page).toHaveURL(/q=Unavailable/)
    await expect(page).toHaveURL(/source=local-only/)
    await expect(page.getByText('Local suggestions update as you type.')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })

  test(`verified movie completion choice stays usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/?q=${encodeURIComponent(film.title)}&type=anime&source=local-only`)
    await page.getByRole('button', { name: `Preview ${film.title}`, exact: true }).click()
    await page.getByRole('button', { name: 'Add to vault', exact: true }).click()
    const form = page.getByRole('dialog')
    const watchedChoice = form.getByRole('checkbox', { name: 'Mark this verified anime movie watched (1 of 1)' })
    await expect(watchedChoice).toBeVisible()
    await watchedChoice.check()
    await expect(form.getByRole('combobox', { name: 'Status' })).toHaveText('Completed')
    await expect(form.getByRole('spinbutton', { name: 'Watched', exact:true })).toHaveValue('1')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })

  test(`independent Manga chapter and volume edits survive refresh at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/?q=Synthetic+Manga&type=manga&source=wikidata')
    await page.getByRole('button', { name: 'Preview Synthetic Manga', exact: true }).click()
    await page.getByRole('button', { name: 'Add to vault', exact: true }).click()
    const form = page.getByRole('dialog')
    await form.getByRole('spinbutton', { name: 'Current Chapter' }).fill('7')
    await form.getByRole('spinbutton', { name: 'Volumes read' }).fill('2')
    await form.getByRole('button', { name: 'Save Item', exact: true }).click()
    const saved = page.getByTestId('saved-item')
    await expect(saved).toHaveCount(1)
    const item = JSON.parse(await saved.innerText())
    expect(item).toMatchObject({ progress: '7', volumeProgress: '2' })

    await page.goto(`/items/${item.id}`)
    const chapters = page.getByRole('spinbutton', { name: 'Current Chapter' })
    const volumes = page.getByRole('spinbutton', { name: 'Volumes read' })
    await volumes.fill('3')
    await page.getByRole('button', { name: 'Save volumes' }).click()
    await expect(page.getByText('Volume progress updated.', { exact: true }).first()).toBeVisible()
    await expect(chapters).toHaveValue('7')
    await chapters.fill('8')
    await page.getByRole('button', { name: 'Save progress', exact: true }).click()
    await expect(page.getByText('Progress updated.', { exact: true }).first()).toBeVisible()
    await page.reload()
    await expect(chapters).toHaveValue('8')
    await expect(volumes).toHaveValue('3')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })

}

test('four verified title spellings resolve to one existing library entry', async ({ page }) => {
  await page.goto(`/?q=${encodeURIComponent(film.title)}&type=anime&source=local-only`)
  await page.getByRole('button', { name: `Preview ${film.title}`, exact: true }).click()
  await page.getByRole('button', { name: 'Add to vault', exact: true }).click()
  const form = page.getByRole('dialog')
  await form.getByRole('textbox', { name: /^Notes/ }).fill('Synthetic private annotation')
  await form.getByLabel('My Rating', { exact: true }).fill('8')
  await form.getByRole('button', { name: 'Save Item', exact: true }).click()
  const saved = page.getByTestId('saved-item')
  await expect(saved).toHaveCount(1)
  const item = JSON.parse(await saved.innerText())
  expect(item).toMatchObject({ notes: 'Synthetic private annotation', rating: '8', workIdentity: { id: film.id, source: 'local' } })

  for (const [i, title] of filmTitles.entries()) {
    const source = i === 0 ? 'local-only' : 'wikidata'
    await page.goto(`/?q=${encodeURIComponent(title)}&type=anime&source=${source}`)
    await expect(page.getByRole('link', { name: 'Open item', exact: true })).toHaveAttribute('href', `/items/${item.id}`)
    await expect(saved).toHaveCount(1)
    expect(JSON.parse(await saved.innerText())).toEqual(item)
  }
})
