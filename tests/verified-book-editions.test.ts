import { describe, expect, it, vi } from 'vitest'
import fixture from './fixtures/verified-book-editions.json'

vi.mock('server-only', () => ({}))
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ rpc }) }))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: vi.fn() }))

import { searchLocalBooks } from '../lib/book-catalog'
import { normalizeBookIsbn } from '../lib/book-isbn'
import { getOwnedCatalogItem, selectBookEdition } from '../lib/catalog-view'

const editions = fixture.works.flatMap(work => work.editions)

function row(work: typeof fixture.works[number], visibleEditions = work.editions) {
  const empty = {
    description: null, publisher: null, publicationDate: null, format: null,
    pageCount: null, coverPath: null, isbn: null, isbnSourceId: null,
  }
  return {
    work: { ...empty, id: work.id, parentId: null, title: work.title, aliases: work.aliases, language: work.language, authors: work.authors },
    editions: visibleEditions.map(edition => ({
      ...empty, id: edition.id, parentId: work.id, title: edition.title, language: edition.language, authors: [], aliases: [],
      publisher: edition.publisher, publicationDate: edition.publicationDate, format: edition.format,
      pageCount: edition.pageCount, isbn: edition.isbn13, isbnSourceId: edition.isbnId,
    })),
    hasMoreEditions: false,
  }
}

describe('Verified book edition fixtures', () => {
  it('contains two uniquely identified editions per work and no authorized cover asset', () => {
    expect(fixture.works).toHaveLength(3)
    for (const work of fixture.works) expect(work.editions).toHaveLength(2)
    for (const key of ['id', 'isbnId', 'isbn13', 'isbn10'] as const) {
      expect(new Set(editions.map(edition => edition[key])).size).toBe(6)
    }
    for (const edition of editions) {
      expect(edition.sources.length).toBeGreaterThanOrEqual(2)
      expect(edition.cover).toMatchObject({ reusePermission: 'UNVERIFIED', fixturePath: null })
      for (const link of [...edition.sources, edition.cover.evidenceUrl]) expect(new URL(link).protocol).toBe('https:')
    }
  })

  it.each(editions)('accepts equivalent ISBN-10 and ISBN-13 for $publisher $isbn13', async edition => {
    const work = fixture.works.find(candidate => candidate.editions.includes(edition))!
    const isbn = { isbn10: edition.isbn10, isbn13: edition.isbn13 }
    // ISBN forms are verified independently when the manifest is authored.
    expect(normalizeBookIsbn(isbn.isbn13)).toEqual(isbn)
    expect(normalizeBookIsbn(isbn.isbn10)).toEqual(isbn)
    expect(normalizeBookIsbn(isbn.isbn13.slice(0, 12) + ((Number(isbn.isbn13[12]) + 1) % 10))).toBeNull()
    rpc.mockResolvedValue({ data: [row(work, [edition])], error: null })
    const found = await searchLocalBooks('fake-owner-session', isbn.isbn10, 1, 20, 'en', normalizeBookIsbn(isbn.isbn10))
    expect(rpc).toHaveBeenLastCalledWith('search_local_books', expect.objectContaining({ p_isbn10: isbn.isbn10, p_isbn13: isbn.isbn13 }))
    expect(found.data[0]).toMatchObject({
      id: `local:${work.id}`, imageUrl: '',
      book: { exactIsbn: isbn.isbn13, editions: [{ id: `local:${edition.id}`, publisher: edition.publisher, coverUrl: '', ...isbn }] },
    })
  })

  it.each(fixture.works)('maps the localized work label and keeps both edition identities for $key', async work => {
    rpc.mockResolvedValue({ data: [row(work)], error: null })
    const russian = work.aliases.find(alias => alias.language === 'ru')!
    const [en, ru] = await Promise.all([
      searchLocalBooks('fake-owner-session', work.authors[0], 1, 20, 'en'),
      searchLocalBooks('fake-owner-session', russian.title, 1, 20, 'ru'),
    ])
    expect(en.data[0].title).toBe(work.title)
    expect(ru.data[0].title).toBe(russian.title)
    expect(ru.data[0].book?.provenance.title?.catalogId).toBe(russian.id)
    const [first, other] = ru.data[0].book!.editions.map(edition => selectBookEdition(ru.data[0], edition))
    const owned = [{
      id: 'existing-item', title: first.title, type: 'Book', externalSource: null, externalId: null,
      workIdentity: { source: 'local' as const, id: work.editions[0].id, mediaType: 'Book' as const },
    }]
    expect(getOwnedCatalogItem(first, owned)?.id).toBe('existing-item')
    expect(getOwnedCatalogItem(other, owned)).toBeNull()
  })
})
