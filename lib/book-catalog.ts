import 'server-only'

import { getCurrentUser } from './auth/dal'
import type { BookEdition, BookFieldSource, BookProvenance } from './book-catalog-types'
import { isLocalBookCover } from './book-catalog-types'
import { normalizeBookIsbn } from './book-isbn'
import type { CatalogSearchCandidate, CatalogSearchPage } from './catalog-types'
import { LocalCatalogUnavailableError } from './local-catalog'
import { getDefaultStatus } from './media'
import type { MetadataLanguage } from './metadata-language'
import { createSupabaseServerClient } from './supabase/server'

type Alias = { id: string; title: string; language: string }
type BookRecord = {
  id: string; parentId: string | null; title: string; aliases: Alias[]; authors: string[]; description: string | null
  language: string | null; publisher: string | null; publicationDate: string | null
  format: string | null; pageCount: number | null; coverPath: string | null
  isbn: string | null; isbnSourceId: string | null
}
type BookRow = { work: BookRecord; editions: BookRecord[]; hasMoreEditions: boolean }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const isBookCatalogId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value)
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && value.trim().length > 0
const optionalText = (value: unknown, max: number): value is string | null => value === null || text(value, max)

function isBookRecord(value: unknown): value is BookRecord {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return isBookCatalogId(row.id) && (row.parentId === null || isBookCatalogId(row.parentId)) && text(row.title, 300) &&
    Array.isArray(row.authors) && row.authors.length <= 16 && row.authors.every(author => text(author, 200)) &&
    Array.isArray(row.aliases) && row.aliases.length <= 24 && row.aliases.every(alias =>
      alias && typeof alias === 'object' && isBookCatalogId(alias.id) && text(alias.title, 300) && text(alias.language, 40)) &&
    optionalText(row.description, 3000) && optionalText(row.language, 40) && optionalText(row.publisher, 200) &&
    optionalText(row.publicationDate, 10) && optionalText(row.format, 80) && optionalText(row.coverPath, 160) &&
    (row.pageCount === null || (Number.isInteger(row.pageCount) && Number(row.pageCount) >= 1 && Number(row.pageCount) <= 20000)) &&
    (row.isbn === null ? row.isbnSourceId === null : typeof row.isbn === 'string' &&
      normalizeBookIsbn(row.isbn) !== null && isBookCatalogId(row.isbnSourceId))
}

function isBookRow(value: unknown): value is BookRow {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  const work = row.work
  return isBookRecord(work) && Array.isArray(row.editions) && row.editions.length <= 21 &&
    work.parentId === null && row.editions.every(edition => isBookRecord(edition) && edition.parentId === work.id) && typeof row.hasMoreEditions === 'boolean'
}

function localizedTitle(row: BookRecord, language: MetadataLanguage) {
  if (language === 'original' || row.language?.split('-')[0] === language) return null
  return row.aliases.find(alias => alias.language === language) ??
    row.aliases.find(alias => alias.language.startsWith(language + '-')) ?? null
}

function editionCandidate(row: BookRecord): BookEdition {
  const identity = row.isbn ? normalizeBookIsbn(row.isbn) : null
  const source: BookFieldSource = { source: 'Local', catalogId: row.id }
  const coverUrl = row.coverPath && isLocalBookCover(row.coverPath) ? row.coverPath : ''
  const provenance: BookProvenance = { title: source }
  if (row.language) provenance.language = source
  if (row.publisher) provenance.publisher = source
  if (row.publicationDate) provenance.publicationDate = source
  if (row.format) provenance.format = source
  if (row.pageCount) provenance.pageCount = source
  if (coverUrl) provenance.cover = source
  if (identity && row.isbnSourceId) provenance.isbn = { source: 'Local', catalogId: row.isbnSourceId }
  return {
    id: `local:${row.id}`, title: row.title, isbn10: identity?.isbn10 ?? null, isbn13: identity?.isbn13 ?? null,
    publisher: row.publisher, publicationDate: row.publicationDate, language: row.language,
    format: row.format, pageCount: row.pageCount, coverUrl, provenance,
  }
}

function toCandidate(row: BookRow, language: MetadataLanguage, isbn13: string | null): CatalogSearchCandidate {
  const work = row.work
  const id = `local:${work.id}`
  const translation = localizedTitle(work, language)
  const title = translation?.title ?? work.title
  const source: BookFieldSource = { source: 'Local', catalogId: work.id }
  const alternativeTitles = [...new Set([work.title, ...work.aliases.map(alias => alias.title)])].filter(alias => alias !== title)
  const editions = row.editions.map(editionCandidate)
  const provenance: BookProvenance = { title: translation ? { source: 'Local', catalogId: translation.id } : source }
  if (work.authors.length) provenance.authors = source
  if (work.description) provenance.description = source
  if (work.language) provenance.language = source
  if (alternativeTitles.length) provenance.alternativeTitles = source
  return {
    id, provider: 'Local', type: 'Book', title, alternativeTitles, authors: work.authors,
    description: work.description ?? '', genres: '', year: null, imageUrl: isbn13 ? editions[0]?.coverUrl ?? '' : '',
    subtitle: work.authors.join(', ') || null, totalProgress: '', score: 1, status: getDefaultStatus('Book'),
    book: { workId: id, originalTitle: work.title, editions, hasMoreEditions: row.hasMoreEditions, exactIsbn: isbn13, provenance },
  }
}

export async function searchLocalBooks(
  accessToken: string, query: string, page: number, pageSize: number, language: MetadataLanguage,
  isbn: ReturnType<typeof normalizeBookIsbn> = null, workId: string | null = null,
): Promise<CatalogSearchPage> {
  const { data, error } = await createSupabaseServerClient(accessToken).rpc('search_local_books', {
    p_query: query, p_isbn13: isbn?.isbn13 ?? null, p_isbn10: isbn?.isbn10 ?? null,
    p_limit: pageSize + 1, p_offset: (page - 1) * pageSize, p_work_id: workId,
  })
  if (error || !Array.isArray(data) || data.length > (workId ? 1 : pageSize + 1) || !data.every(isBookRow)) {
    throw new LocalCatalogUnavailableError()
  }
  if (isbn && (data.length > 1 || data.some(row => row.editions.length !== 1 ||
    normalizeBookIsbn(row.editions[0].isbn ?? '')?.isbn13 !== isbn.isbn13))) {
    throw new LocalCatalogUnavailableError()
  }
  if (workId && data.some(row => row.work.id !== workId.toLowerCase() || row.editions.length > pageSize + 1)) {
    throw new LocalCatalogUnavailableError()
  }
  const hasMore = page < 100 && (workId ? Boolean(data[0] && data[0].editions.length > pageSize) : data.length > pageSize)
  const rows = data.slice(0, pageSize).map(row => workId
    ? { ...row, editions: row.editions.slice(0, pageSize), hasMoreEditions: hasMore }
    : row)
  return { data: rows.map(row => toCandidate(row, language, isbn?.isbn13 ?? null)), hasMore, page, provider: 'Local' }
}


export async function getOwnedBookEdition(itemId: string): Promise<BookEdition | null> {
  const user = await getCurrentUser()
  if (!user || !isBookCatalogId(itemId)) return null
  const supabase = createSupabaseServerClient(user.accessToken)
  const link = await supabase.from('item_work_links').select('work_id').eq('item_id', itemId)
    .eq('user_id', user.id).eq('source', 'local').eq('media_type', 'Book').maybeSingle()
  if (link.error || !isBookCatalogId(link.data?.work_id)) return null
  const record = await supabase.rpc('catalog_book_record', { p_id: link.data.work_id, p_isbn13: null, p_isbn10: null })
  return !record.error && isBookRecord(record.data) && record.data.parentId && record.data.id === link.data.work_id
    ? editionCandidate(record.data) : null
}
