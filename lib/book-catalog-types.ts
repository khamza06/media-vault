export type BookFieldSource = { source: 'Local'; catalogId: string }
export type BookProvenance = Partial<Record<
  'title' | 'authors' | 'description' | 'alternativeTitles' | 'language' |
  'isbn' | 'publisher' | 'publicationDate' | 'format' | 'pageCount' | 'cover',
  BookFieldSource
>>

export type BookEdition = {
  id: string
  title: string
  isbn10: string | null
  isbn13: string | null
  publisher: string | null
  publicationDate: string | null
  language: string | null
  format: string | null
  pageCount: number | null
  coverUrl: string
  provenance: BookProvenance
}

export type BookCatalogData = {
  workId: string
  originalTitle: string
  editions: BookEdition[]
  hasMoreEditions: boolean
  exactIsbn: string | null
  provenance: BookProvenance
}

export function isLocalBookCover(value: string) {
  return /^\/book-covers\/[a-zA-Z0-9_-]+\.(?:avif|webp|png|jpe?g)$/.test(value)
}
