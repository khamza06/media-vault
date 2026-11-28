import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const mock = vi.hoisted(() => ({ rpc: vi.fn(), getCurrentUser: vi.fn() }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ rpc: mock.rpc }) }))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: mock.getCurrentUser }))
import { isBookIsbnQuery, normalizeBookIsbn } from '../lib/book-isbn'
import { searchLocalBooks } from '../lib/book-catalog'
import { catalogCandidateToInput, getOwnedCatalogItem, selectBookEdition } from '../lib/catalog-view'

const workId = '8c702014-0a77-4409-9f92-077a3d793701'
const first = '8c702014-0a77-4409-9f92-077a3d793702'
const second = '8c702014-0a77-4409-9f92-077a3d793703'
const translation = '8c702014-0a77-4409-9f92-077a3d793704'
const identifier = '8c702014-0a77-4409-9f92-077a3d793705'
const work = {
  id: workId, parentId: null, title: 'Original', aliases: [{ id: translation, title: 'Оригинал', language: 'ru' }],
  authors: ['Test Author'], description: 'Curated synopsis', language: 'en',
  isbn: null, isbnSourceId: null, publisher: null, publicationDate: null, format: null, pageCount: null, coverPath: null,
}
const editionOne = {
  ...work, id: first, parentId: workId, title: 'Same title', isbn: '0306406152', isbnSourceId: identifier,
  aliases: [], authors: [], description: null, publisher: 'Example Press', publicationDate: '2000',
  format: 'Hardcover', pageCount: 310, coverPath: '/book-covers/test-first.webp',
}
const editionTwo = { ...editionOne, id: second, isbn: null, isbnSourceId: null, format: 'Paperback', pageCount: 234, coverPath: 'https://covers.openlibrary.org/b/olid/OL1M-M.jpg?default=false' }
const row = { work, editions: [editionOne, editionTwo], hasMoreEditions: false }
beforeEach(() => mock.rpc.mockReset())

describe('ISBN validation', () => {
  it.each([
    ['ISBN-10: 0-306-40615-2', '0306406152', '9780306406157'],
    ['0 8044 2957 x', '080442957X', '9780804429573'],
    ['ISBN ９７８‑０‑３０６‑４０６１５‑７', '0306406152', '9780306406157'],
    ['9791090636071', null, '9791090636071'],
  ])('normalizes %s', (raw, isbn10, isbn13) => expect(normalizeBookIsbn(raw)).toEqual({ isbn10, isbn13 }))
  it.each(['9780306406150', '0306406150', '1234567890128', 'ISBN: invalid', '0.306.40615.2'])
    ('rejects %s', raw => expect(normalizeBookIsbn(raw)).toBeNull())
  it('keeps numeric book titles searchable', () => {
    expect(isBookIsbnQuery('1984')).toBe(false)
    expect(isBookIsbnQuery('ISBN 9780306406150')).toBe(true)
  })
})

describe('curated book results', () => {
  it('keeps original and localized work titles with their own sources and two separate editions', async () => {
    mock.rpc.mockResolvedValue({ data: [row], error: null })
    const result = await searchLocalBooks('fixture', 'Test Author', 1, 20, 'ru')
    const [candidate] = result.data
    expect(candidate).toMatchObject({
      id: `local:${workId}`, title: 'Оригинал', authors: work.authors, description: work.description,
      book: { originalTitle: 'Original', provenance: { title: { catalogId: translation } } },
    })
    expect(candidate.book?.editions.map(edition => [edition.id, edition.format, edition.coverUrl])).toEqual([
      [`local:${first}`, 'Hardcover', '/book-covers/test-first.webp'], [`local:${second}`, 'Paperback', ''],
    ])
    const [en, original] = await Promise.all(['en', 'original'].map(language => searchLocalBooks('fixture', 'Original', 1, 20, language as 'en' | 'original')))
    expect(en.data[0].title).toBe('Original')
    expect(original.data[0].title).toBe('Original')
  })

  it('validates the edition from the ISBN request and keeps its identifier provenance', async () => {
    mock.rpc.mockResolvedValue({ data: [{ ...row, editions: [editionOne] }], error: null })
    const isbn = normalizeBookIsbn('9780306406157')
    const page = await searchLocalBooks('fixture', '9780306406157', 1, 20, 'en', isbn)
    expect(mock.rpc).toHaveBeenCalledWith('search_local_books', expect.objectContaining({ p_isbn13: '9780306406157', p_isbn10: '0306406152' }))
    expect(page.data[0].book?.editions[0].provenance.isbn).toEqual({ source: 'Local', catalogId: identifier })
    mock.rpc.mockResolvedValue({ data: [{ ...row, editions: [editionTwo] }], error: null })
    await expect(searchLocalBooks('fixture', '9780306406157', 1, 20, 'en', isbn)).rejects.toThrow('Local catalog search is unavailable')
  })

  it('tracks editions by exact identity and keeps a personal draft independent of provider text and images', async () => {
    mock.rpc.mockResolvedValue({ data: [row], error: null })
    const [candidate] = (await searchLocalBooks('fixture', 'Original', 1, 20, 'en')).data
    const [a, b] = candidate.book!.editions.map(edition => selectBookEdition(candidate, edition))
    const items = [{ id: 'saved', title: 'Same title', type: 'Book', externalSource: null, externalId: null,
      workIdentity: { source: 'local' as const, id: first, mediaType: 'Book' as const } }]
    expect(getOwnedCatalogItem(a, items)?.id).toBe('saved')
    expect(getOwnedCatalogItem(b, items)).toBeNull()
    expect(catalogCandidateToInput(a, 'My notes')).toMatchObject({
      type: 'Book', title: 'Same title', totalProgress: '310', notes: 'My notes', imageUrl: '', rating: '', progress: '',
    })
  })
})
