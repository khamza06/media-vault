export type CatalogProvider = 'AniList' | 'Jikan' | 'Kitsu' | 'OpenLibrary' | 'Shikimori' | 'TMDB' | 'Local' | 'Wikidata'

export type CatalogSearchSource = 'primary' | 'tmdb' | 'jikan' | 'kitsu' | 'shikimori' | 'local' | 'local-only' | 'wikidata'

export type CatalogSearchPage = {
  discovery?: { mode: 'local-only' | 'local-fallback' | 'wikidata-only'; language: string; limited: boolean }
  data: CatalogSearchCandidate[]
  hasMore: boolean
  page: number
  provider: CatalogProvider
}

export type AnimeFormat = 'film' | 'series' | 'season'

export type CatalogSearchCandidate = {
  book?: import('./book-catalog-types').BookCatalogData
  bookEdition?: import('./book-catalog-types').BookEdition
  tmdb?: import('./tmdb').TmdbCatalogDetails
  artworkSource?: 'TMDB'
  /** Canonical movie/TV reference from a verified Local Catalog association. */
  verifiedTmdbId?: string
  /** Opposite independent identity from an active catalog_external_ids row. */
  verifiedWorkAlias?: string
  animeFormat?: AnimeFormat
  wikidataFacts?: import('./wikidata-facts').WikidataFacts
  /** Localized display only; canonical genres remain in `genres` for existing save/import rules. */
  displayGenres?: string[]
  alternativeTitles?: string[]
  authors?: string[]
  identification?: { confidence: 'exact' | 'high' | 'possible' | 'low'; score: number; signals: string[] }
  description: string
  externalRatingLabel?: string | null
  externalRatingValue?: number | null
  genres: string
  id: string
  imageUrl: string
  isAdult?: boolean
  provider: CatalogProvider
  score: number
  status: string
  subtitle: string | null
  title: string
  totalProgress: string
  type: string
  year: string | null
}
