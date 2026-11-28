import { providerRequest as fetch, assertProviderAccess, providerAccessAllowed, ProviderPolicyError } from './provider-policy'
import 'server-only'

import type { CatalogProvider, CatalogSearchCandidate, CatalogSearchPage, CatalogSearchSource } from './catalog-types'
import { normalizeGenreList } from './genres'
import type { CatalogLanguage } from './metadata-language'
import type { QuickImportTypeHint } from './quick-import-parser'
import { plainProviderDescription, type ProviderDetails } from './provider-details'
import { discardInvalidProviderCache } from './provider-cache'
import { isMangaCatalogSearchType, mapCatalogSearchTypeToMediaType, type CatalogSearchType } from './search-safety'
import { normalizeMediaTitle } from './title-identification'
import { tmdbLanguage, type MetadataLanguage } from './metadata-language'
import { localizeTmdbText } from './tmdb-localization'
import { loadTmdbImageConfig, tmdbDiscoveryPath, tmdbImageUrl, tmdbJson, type TmdbDiscoveryCategory, type TmdbMediaType } from './tmdb'
export { getTmdbCollectionParts, getTmdbSeasonEpisodes } from './tmdb'

const ANILIST_ANIME_FORMATS = new Set([
  'MOVIE',
  'MUSIC',
  'ONA',
  'OVA',
  'SPECIAL',
  'TV',
  'TV_SHORT',
])

type CatalogSearchOptions = {
  metadataLanguage?: MetadataLanguage
  language?: string
  signal?: AbortSignal
  userKey?: string
  anilistId?: number
  malId?: number
  countryOfOrigin?: 'KR' | 'CN'
  page?: number
  pageSize?: number
  includeDetails?: boolean
  strict?: boolean
  onPageInfo?: (hasMore: boolean) => void
}

function getPageSize(options: CatalogSearchOptions) {
  return Math.max(1, Math.min(20, Math.floor(options.pageSize ?? 5)))
}

function rankSearchResults(candidates: CatalogSearchCandidate[], options: CatalogSearchOptions) {
  if (!options.onPageInfo) return rankCandidates(candidates)
  const unique = new Map(candidates.map((candidate) => [candidate.id, candidate]))
  return [...unique.values()].sort((a, b) => b.score - a.score)
}

export class CatalogSearchProviderError extends Error {
  provider: CatalogProvider
  status: number | null

  constructor(provider: CatalogProvider, message: string, status: number | null = null) {
    super(message)
    this.name = 'CatalogSearchProviderError'
    this.provider = provider
    this.status = status
  }
}

export function isCatalogSearchProviderError(
  error: unknown
): error is CatalogSearchProviderError {
  return error instanceof CatalogSearchProviderError
}

function sanitizeGenres(genres: string[]) {
  return normalizeGenreList(genres).join(', ')
}

function normalizeExternalRating(value: number | string | null | undefined) {
  const parsed = typeof value === 'number' ? value : value ? Number(value) : null

  if (parsed === null || Number.isNaN(parsed) || parsed <= 0) {
    return null
  }

  return Math.round(parsed * 10) / 10
}

function getTmdbLanguage(language?: string) {
  return language && ['en-US', 'ru-RU', 'ja-JP', 'ko-KR', 'zh-CN', 'zh-TW'].includes(language) ? language : 'en-US'
}

function getTmdbApiKey() {
  return process.env.TMDB_READ_ACCESS_TOKEN ?? ''
}

function getSafeImageUrl(imageUrl: string, isAdult?: boolean) {
  return isAdult ? '' : imageUrl
}

function getPreferredAniListTitle(
  title:
    | {
        english?: string | null
        native?: string | null
        romaji?: string | null
        userPreferred?: string | null
      }
    | null
    | undefined
) {
  if (!title) {
    return ''
  }

  return (
    title.english?.trim() ||
    title.romaji?.trim() ||
    title.userPreferred?.trim() ||
    title.native?.trim() ||
    ''
  )
}

function normalizeComparableText(value: string) {
  return normalizeMediaTitle(value)
}

function compactComparableText(value: string) {
  return normalizeComparableText(value).replace(/\s+/g, '')
}

function scoreCandidateTitle(title: string, searchTerms: string[]) {
  const normalizedTitle = normalizeComparableText(title)
  const compactTitle = compactComparableText(title)

  if (!normalizedTitle) {
    return 0
  }

  let bestScore = 0

  for (const rawSearchTerm of searchTerms) {
    const normalizedSearchTerm = normalizeComparableText(rawSearchTerm)
    const compactSearchTerm = compactComparableText(rawSearchTerm)

    if (!normalizedSearchTerm) {
      continue
    }

    if (
      normalizedTitle === normalizedSearchTerm ||
      compactTitle === compactSearchTerm ||
      compactTitle === compactSearchTerm.replace(/^\d+/, '')
    ) {
      return 1
    }

    if (normalizedTitle.includes(normalizedSearchTerm) || normalizedSearchTerm.includes(normalizedTitle)) {
      bestScore = Math.max(bestScore, 0.88)
      continue
    }

    const titleTokens = normalizedTitle.split(' ')
    const searchTokens = normalizedSearchTerm.split(' ')
    const sharedTokens = searchTokens.filter((token) => titleTokens.includes(token))
    const coverage = sharedTokens.length / Math.max(searchTokens.length, 1)

    if (coverage > 0) {
      bestScore = Math.max(bestScore, Math.min(0.82, 0.5 + coverage * 0.3))
    }

    if (compactTitle.startsWith(compactSearchTerm) || compactSearchTerm.startsWith(compactTitle)) {
      bestScore = Math.max(bestScore, 0.76)
    }
  }

  return bestScore
}

function getProviderPriority(provider: CatalogSearchCandidate['provider']) {
  switch (provider) {
    case 'Shikimori':
      return 5
    case 'TMDB':
      return 4
    case 'AniList':
      return 3
    case 'Jikan':
      return 2
    case 'Kitsu':
      return 1
    case 'OpenLibrary':
      return 1
    default:
      return 0
  }
}

function dedupeCandidates(candidates: CatalogSearchCandidate[]) {
  const seen = new Set<string>()
  const unique: CatalogSearchCandidate[] = []

  for (const candidate of candidates) {
    const key = candidate.id

    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    unique.push(candidate)
  }

  return unique
}

function rankCandidates(candidates: CatalogSearchCandidate[]) {
  return dedupeCandidates(candidates).sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score
    }

    return getProviderPriority(right.provider) - getProviderPriority(left.provider)
  })
}

function buildCandidate(
  candidate: Omit<CatalogSearchCandidate, 'score'>,
  searchTerms: string[]
): CatalogSearchCandidate {
  const baseScore = Math.max(...[candidate.title, ...(candidate.alternativeTitles ?? [])].map(title => scoreCandidateTitle(title, searchTerms)))
  const metadataBonus = Math.min(
    0.08,
    (candidate.imageUrl ? 0.02 : 0) +
      (candidate.genres ? 0.03 : 0) +
      (candidate.totalProgress ? 0.03 : 0)
  )

  return {
    ...candidate,
    imageUrl: getSafeImageUrl(candidate.imageUrl, candidate.isAdult),
    score: Math.min(1, baseScore + metadataBonus),
  }
}

function resolveAniListType(
  mediaType: QuickImportTypeHint,
  country: string | null | undefined,
  format: string | null | undefined
) {
  if (mediaType === 'ANIME' || ANILIST_ANIME_FORMATS.has(format ?? '')) {
    return 'Anime'
  }

  if (format === 'NOVEL') {
    return 'Book'
  }

  if (country === 'KR') {
    return 'Manhwa'
  }

  if (country === 'CN') {
    return 'Manhua'
  }

  return 'Manga'
}

function getShikimoriImageUrl(image?: {
  original?: string | null
  preview?: string | null
  x160?: string | null
} | null) {
  const path = image?.original ?? image?.preview ?? image?.x160 ?? ''

  if (!path) {
    return ''
  }

  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path
  }

  return `https://shikimori.one${path}`
}

async function safeFetchJson<T>(input: string, init?: RequestInit, operation: import('./provider-policy').ProviderOperation = 'search') {
  try {
    const response = await fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(10000) }, operation)

    if (!response.ok) {
      return null as T | null
    }

    return (await response.json()) as T
  } catch (error) {
    if (error instanceof ProviderPolicyError) throw error
    return null as T | null
  }
}

function getProviderPayloadMessage(payload: unknown) {
  if (!payload || typeof payload !== 'object') {
    return null
  }

  const record = payload as {
    error?: unknown
    errors?: unknown
    message?: unknown
    status_message?: unknown
  }

  if (typeof record.status_message === 'string') {
    return record.status_message
  }

  if (typeof record.message === 'string') {
    return record.message
  }

  if (typeof record.error === 'string') {
    return record.error
  }

  if (Array.isArray(record.errors)) {
    const firstError = record.errors.find(
      (error): error is { message?: unknown } => Boolean(error) && typeof error === 'object'
    )

    if (typeof firstError?.message === 'string') {
      return firstError.message
    }
  }

  return null
}

function getProviderPayloadStatus(payload: unknown) {
  if (!payload || typeof payload !== 'object') {
    return null
  }

  const record = payload as {
    errors?: unknown
    status?: unknown
    status_code?: unknown
  }

  if (typeof record.status === 'number') {
    return record.status
  }

  if (typeof record.status_code === 'number') {
    return record.status_code
  }

  if (Array.isArray(record.errors)) {
    const firstError = record.errors.find(
      (error): error is { status?: unknown } => Boolean(error) && typeof error === 'object'
    )

    if (typeof firstError?.status === 'number') {
      return firstError.status
    }
  }

  return null
}

async function fetchProviderJson<T>(
  provider: CatalogProvider,
  input: string,
  init?: RequestInit
) {
  try {
    const response = await fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(10000) })
    const rawBody = await response.text()
    let payload: unknown = null

    if (rawBody) {
      try {
        payload = JSON.parse(rawBody)
      } catch {
        payload = null
      }
    }

    console.info('[catalog-search] provider response', {
      ok: response.ok,
      provider,
      status: response.status,
    })

    if (!response.ok) {
      const providerMessage = getProviderPayloadMessage(payload)
      const message = providerMessage
        ? `${provider} search failed: ${providerMessage}`
        : `${provider} search failed with status ${response.status}.`

      throw new CatalogSearchProviderError(provider, message, response.status)
    }

    if (!payload || typeof payload !== 'object') {
      throw new CatalogSearchProviderError(provider, `${provider} returned an invalid response. Please try again.`, response.status)
    }

    return payload as T
  } catch (error) {
    if (error instanceof ProviderPolicyError) throw error
    if (isCatalogSearchProviderError(error)) {
      throw error
    }

    console.warn('[catalog-search] provider request failed', {
      provider,
      status: null,
    })

    throw new CatalogSearchProviderError(
      provider,
      `${provider} search is temporarily unavailable.`,
      null
    )
  }
}

function fetchCatalogJson<T>(provider: CatalogProvider, input: string, init: RequestInit, options: CatalogSearchOptions) {
  const request = { ...init, ...(options.signal ? { signal: options.signal } : {}) }
  return options.strict ? fetchProviderJson<T>(provider, input, request).then((payload) => {
    throwProviderGraphQLError(provider, payload)
    return payload
  }) : safeFetchJson<T>(input, request)
}

function throwProviderGraphQLError(provider: CatalogProvider, payload: unknown) {
  const providerMessage = getProviderPayloadMessage(payload)

  if (!providerMessage) {
    return
  }

  throw new CatalogSearchProviderError(
    provider,
    `${provider} search failed: ${providerMessage}`,
    getProviderPayloadStatus(payload)
  )
}

function logProviderResult(provider: CatalogProvider, resultCount: number) {
  console.info('[catalog-search] provider result', {
    provider,
    resultCount,
  })
}

export async function searchShikimoriCandidates(
  searchTerms: string[],
  typeHint: QuickImportTypeHint,
  options: CatalogSearchOptions = {}
) {
  assertProviderAccess('shikimori', 'search')
  const endpoints =
    typeHint === 'ANIME'
      ? (['animes'] as const)
      : typeHint === 'MANGA'
        ? (['mangas'] as const)
        : (['animes', 'mangas'] as const)

  const results = await Promise.all(
    searchTerms.flatMap((searchTerm) =>
      endpoints.map(async (endpoint) => {
        const payload = await fetchCatalogJson<
          Array<{
            chapters?: number | null
            episodes?: number | null
            id: number
            image?: {
              original?: string | null
              preview?: string | null
              x160?: string | null
            } | null
            kind?: string | null
            name?: string | null
            poster?: {
              mainUrl?: string | null
              originalUrl?: string | null
            } | null
            russian?: string | null
              score?: number | string | null
          }>
        >(
          'Shikimori',
          `https://shikimori.one/api/${endpoint}?search=${encodeURIComponent(searchTerm)}&limit=${getPageSize(options)}&page=${options.page ?? 1}&censored=true`,
          {
            cache: 'no-store',
            headers: {
              Accept: 'application/json',
              'User-Agent': 'MediaVault/1.0',
            },
          },
          options
        )

        if (!payload) {
          return [] as CatalogSearchCandidate[]
        }

        options.onPageInfo?.(payload.length >= getPageSize(options))

        return payload
          .map((item) => {
            const title = item.name?.trim() || item.russian?.trim() || ''

            if (!title) {
              return null
            }

            const isAnime = endpoint === 'animes'
            const kind = item.kind?.toLowerCase() ?? ''
            const type = isAnime
              ? 'Anime'
              : kind.includes('manhwa')
                ? 'Manhwa'
                : kind.includes('manhua')
                  ? 'Manhua'
                  : 'Manga'
            const totalProgress = isAnime ? String(item.episodes ?? '') : String(item.chapters ?? '')
            const imageUrl =
              item.poster?.originalUrl ??
              item.poster?.mainUrl ??
              getShikimoriImageUrl(item.image)

            return buildCandidate(
              {
              description: '',
              externalRatingLabel: 'MyAnimeList',
              externalRatingValue: normalizeExternalRating(item.score),
              genres: '',
                id: `shikimori:${endpoint}:${item.id}`,
                alternativeTitles: [item.name, item.russian].filter((title): title is string => Boolean(title)),
                imageUrl,
                provider: 'Shikimori',
                status: isAnime ? 'Planning' : 'Reading',
                subtitle: item.kind ?? 'Shikimori',
                title,
                totalProgress: totalProgress === '0' ? '' : totalProgress,
                type,
                year: null,
              },
              searchTerms
            )
          })
          .filter((candidate): candidate is CatalogSearchCandidate => candidate !== null)
      })
    )
  )

  return rankSearchResults(results.flat(), options)
}

type TmdbGenre = { id: number; name: string }

async function getTmdbGenres(_token: string, mediaType: 'movie' | 'tv', language = 'en-US', userKey = 'anonymous') {
  const payload = await tmdbJson<{ genres?: TmdbGenre[] }>(`/3/genre/${mediaType}/list`, { language: language ? getTmdbLanguage(language) : undefined }, { userKey, operation: 'search' })

  if (!payload || !Array.isArray(payload.genres)) {
    discardInvalidProviderCache('tmdb', mediaType, 'genres', language)
    return new Map<number, string>()
  }

  return new Map((payload.genres ?? []).map((genre) => [genre.id, genre.name]))
}

async function getTmdbDetails(
  id: number,
  mediaType: 'movie' | 'tv',
  metadataLanguage: MetadataLanguage = 'en',
  signal?: AbortSignal,
  userKey = 'anonymous'
) {
  await loadTmdbImageConfig(userKey, signal)
  const details = await tmdbJson<{
    id?: number
    original_title?: string | null
    original_name?: string | null
    original_language?: string
    translations?: import('./tmdb-localization').TmdbText['translations']
    genres?: Array<{ id: number; name: string }>
    runtime?: number | null
    number_of_episodes?: number | null
    poster_path?: string | null
    release_date?: string | null
    first_air_date?: string | null
    vote_average?: number | null
    vote_count?: number | null
    backdrop_path?: string | null
    production_countries?: Array<{ name?: string }>
    spoken_languages?: Array<{ english_name?: string; name?: string }>
    production_companies?: Array<{ name?: string }>
    credits?: { cast?: Array<{ name?: string; character?: string }>; crew?: Array<{ name?: string; job?: string }> }
    videos?: { results?: Array<{ site?: string; key?: string; type?: string; official?: boolean }> }
    seasons?: Array<{ name?: string; season_number?: number; episode_count?: number }>
    belongs_to_collection?: { id?: number; name?: string } | null
    status?: string
    adult?: boolean | null
    title?: string | null
    name?: string | null
    overview?: string | null
  }>(`/3/${mediaType}/${id}`, { language: metadataLanguage === 'original' ? undefined : tmdbLanguage(metadataLanguage), append_to_response: 'translations,credits,videos' }, { signal, userKey, operation: 'details' })
  if (!details || (details.id !== undefined && details.id !== id)) return null
  return localizeTmdbText(details, metadataLanguage)
}

export async function getTmdbCandidateById(id: number, mediaType: 'movie' | 'tv', metadataLanguage: MetadataLanguage = 'en', signal?: AbortSignal, userKey = 'anonymous') {
  if (!Number.isSafeInteger(id) || id < 1) return null
  assertProviderAccess('tmdb', 'details')
  const apiKey = getTmdbApiKey()
  if (!apiKey) return null
  const details = await getTmdbDetails(id, mediaType, metadataLanguage, signal, userKey)
  const title = details?.title?.trim() || details?.name?.trim()
  if (!details || !title || details.adult) return null

  return buildCandidate({
    description: details.overview ?? '',
    externalRatingLabel: 'TMDB',
    externalRatingValue: normalizeExternalRating(details.vote_average),
    genres: sanitizeGenres((details.genres ?? []).map((genre) => genre.name)),
    displayGenres: (details.genres ?? []).map(genre => genre.name.trim()).filter(Boolean).slice(0, 30),
    id: `tmdb:${mediaType}:${id}`,
    imageUrl: tmdbImageUrl(details.poster_path),
    isAdult: false,
    provider: 'TMDB',
    status: 'Planning',
    subtitle: mediaType === 'tv' ? 'TV Series' : 'Movie',
    title,
    totalProgress: mediaType === 'movie' ? '1' : String(details.number_of_episodes ?? ''),
    type: mediaType === 'tv' ? 'TV Series' : 'Movie',
    year: (details.release_date ?? details.first_air_date)?.slice(0, 4) ?? null,
    tmdb: {
      mediaType, backdropUrl: tmdbImageUrl(details.backdrop_path, 'w780', 'backdrop') || undefined,
      voteCount: details.vote_count ?? undefined, runtimeMinutes: details.runtime ?? null,
      releaseDate: details.release_date ?? details.first_air_date ?? null,
      originalTitle: details.original_title ?? details.original_name ?? undefined, originalLanguage: details.original_language,
      countries: details.production_countries?.map(x => x.name ?? '').filter(Boolean), languages: details.spoken_languages?.map(x => x.english_name || x.name || '').filter(Boolean),
      studios: details.production_companies?.map(x => x.name ?? '').filter(Boolean),
      cast: details.credits?.cast?.slice(0, 12).map(x => x.name ?? '').filter(Boolean),
      crew: details.credits?.crew?.filter(x => ['Director','Creator','Writer'].includes(x.job ?? '')).slice(0, 12).map(x => `${x.name ?? ''}${x.job ? ` (${x.job})` : ''}`).filter(Boolean),
      trailerUrl: details.videos?.results?.find(x => x.site === 'YouTube' && x.type === 'Trailer' && x.official !== false && x.key)?.key ? `https://www.youtube.com/watch?v=${details.videos.results.find(x => x.site === 'YouTube' && x.type === 'Trailer' && x.official !== false)?.key}` : null,
      seasons: details.seasons?.slice(0, 100).map(x => ({ name: x.name ?? '', seasonNumber: x.season_number ?? 0, episodeCount: x.episode_count ?? 0 })),
      collection: details.belongs_to_collection?.name ?? null, collectionId: details.belongs_to_collection?.id ?? null,
      episodeCount: details.number_of_episodes ?? null, status: details.status ?? null,
    },
  }, [title])
}

export async function getTmdbProviderDetails(id: number, mediaType: 'movie' | 'tv', metadataLanguage: MetadataLanguage = 'en', signal?: AbortSignal, userKey = 'anonymous'): Promise<ProviderDetails | null> {
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) return null
  assertProviderAccess('tmdb', 'details')
  const apiKey = getTmdbApiKey()
  if (!apiKey) return null
  const details = await getTmdbDetails(id, mediaType, metadataLanguage, signal, userKey)
  if (!details || details.adult || !(details.title?.trim() || details.name?.trim())) {
    discardInvalidProviderCache('tmdb', mediaType, id, metadataLanguage)
    return null
  }
  return {
    provider: 'TMDB', url: `https://www.themoviedb.org/${mediaType}/${id}`,
    title: details.title?.trim() || details.name?.trim() || null,
    description: plainProviderDescription(details.overview ?? ''),
    genres: (details.genres ?? []).map(genre => genre.name.trim()).filter(Boolean).slice(0, 30),
    year: (details.release_date ?? details.first_air_date)?.slice(0, 4) || null,
    format: mediaType === 'movie' ? 'Movie' : 'TV Series',
    durationMinutes: typeof details.runtime === 'number' && details.runtime > 0 ? details.runtime : null,
  }
}

export async function searchTmdbCandidatesByType(
  searchTerms: string[],
  mediaType: 'movie' | 'tv',
  options: CatalogSearchOptions = {}
) {
  assertProviderAccess('tmdb', 'search')
  await loadTmdbImageConfig(options.userKey, options.signal)
  const apiKey = getTmdbApiKey()

  if (!apiKey) {
    throw new CatalogSearchProviderError('TMDB', 'TMDB API key is not configured.', null)
  }

  const language = options.metadataLanguage ? tmdbLanguage(options.metadataLanguage) : getTmdbLanguage(options.language)
  const genreMap = await getTmdbGenres(apiKey, mediaType, language, options.userKey)
  const results = await Promise.all(
    searchTerms.map(async (searchTerm) => {
      const payload = await tmdbJson<{
        page?: number
        total_pages?: number
        results?: Array<{
          adult?: boolean | null
          first_air_date?: string | null
          genre_ids?: number[]
          id: number
          name?: string | null
          original_name?: string | null
          original_title?: string | null
          poster_path?: string | null
          release_date?: string | null
          title?: string | null
          vote_average?: number | null
          overview?: string | null
        }>
        status_message?: string
      }>(`/3/search/${mediaType}`, { language, include_adult: 'false', page: options.page ?? 1, query: searchTerm }, { signal: options.signal, userKey: options.userKey })

      options.onPageInfo?.((payload.page ?? options.page ?? 1) < (payload.total_pages ?? 1))

      // One page-level fallback, never a detail request for every result. Join by ID only.
      let englishById = new Map<number, NonNullable<typeof payload.results>[number]>()
      if (language !== 'en-US' && payload.results?.some(item => !item.overview?.trim())) {
        try {
          const fallback = await tmdbJson<{ results?: NonNullable<typeof payload.results> }>(`/3/search/${mediaType}`, { language: 'en-US', include_adult: 'false', page: options.page ?? 1, query: searchTerm }, { signal: options.signal, userKey: options.userKey })
          englishById = new Map((fallback.results ?? []).map(item => [item.id, item]))
        } catch { /* localized results remain usable without English synopsis fallback */ }
      }

      const candidates = await Promise.all(
        (payload.results ?? []).slice(0, getPageSize(options)).map(async (item) => {
          const title = (options.metadataLanguage === 'original' ? item.original_title?.trim() || item.original_name?.trim() : '') ||
            item.title?.trim() ||
            item.name?.trim() ||
            item.original_title?.trim() ||
            item.original_name?.trim() ||
            ''

          if (!title) {
            return null
          }

          const details = options.includeDetails === false ? null : await getTmdbDetails(item.id, mediaType, options.metadataLanguage ?? 'en', options.signal)
          const genres =
            details?.genres?.map((genre) => genre.name).filter(Boolean) ??
            (item.genre_ids ?? []).map((id) => genreMap.get(id) ?? '').filter(Boolean)
          const imagePath = details?.poster_path ?? item.poster_path ?? ''
          const rawYear =
            mediaType === 'tv'
              ? details?.first_air_date ?? item.first_air_date ?? null
              : details?.release_date ?? item.release_date ?? null

          return buildCandidate(
            {
              description: details?.overview?.trim() || item.overview?.trim() || englishById.get(item.id)?.overview?.trim() || '',
              alternativeTitles: [item.original_title, item.original_name].filter((title): title is string => Boolean(title)),
              externalRatingLabel: 'TMDB',
              externalRatingValue: normalizeExternalRating(
                details?.vote_average ?? item.vote_average ?? null
              ),
              genres: sanitizeGenres(genres),
              displayGenres: genres.map(genre => genre.trim()).filter(Boolean).slice(0, 30),
              id: `tmdb:${mediaType}:${item.id}`,
              imageUrl: tmdbImageUrl(imagePath),
              isAdult: item.adult ?? false,
              provider: 'TMDB',
              status: 'Planning',
              subtitle: mediaType === 'tv' ? 'TV Series' : 'Movie',
              title,
              totalProgress:
                mediaType === 'tv' && details?.number_of_episodes
                  ? String(details.number_of_episodes)
                  : '',
              type: mediaType === 'tv' ? 'TV Series' : 'Movie',
              year: rawYear?.slice(0, 4) ?? null,
            },
            searchTerms
          )
        })
      )

      const validCandidates = candidates.filter(
        (candidate): candidate is CatalogSearchCandidate => candidate !== null
      )

      logProviderResult('TMDB', validCandidates.length)
      return validCandidates
    })
  )

  return rankSearchResults(results.flat(), options)
}

/** Localized movie/TV search using the read-only bearer transport. */
export async function searchTmdbCatalog(query: string, type: 'movie' | 'series', page = 1, metadataLanguage: MetadataLanguage = 'en', signal?: AbortSignal, userKey = 'anonymous', year?: number): Promise<CatalogSearchPage> {
  await loadTmdbImageConfig(userKey, signal)
  const mediaType: TmdbMediaType = type === 'movie' ? 'movie' : 'tv'
  const language = tmdbLanguage(metadataLanguage)
  const providerLanguage = metadataLanguage === 'original' ? undefined : language
  const result = await tmdbJson<{ page?: number; total_pages?: number; results?: Array<{ id?: number; title?: string; name?: string; original_title?: string; original_name?: string; adult?: boolean; release_date?: string; first_air_date?: string; overview?: string; poster_path?: string; backdrop_path?: string; vote_average?: number; vote_count?: number; original_language?: string; genre_ids?: number[] }> }>(`/3/search/${mediaType}`, { query: query.trim(), page, language: providerLanguage, include_adult: 'false', ...(mediaType === 'movie' ? { year } : { first_air_date_year: year }) }, { signal, userKey })
  const genreMap = await getTmdbGenres(getTmdbApiKey(), mediaType, providerLanguage ?? '', userKey)
  const data = (result.results ?? []).flatMap(item => {
    const id = Number(item.id), title = String(item.title ?? item.name ?? '').trim()
    if (!Number.isSafeInteger(id) || id < 1 || !title || item.adult === true) return []
    const releaseYear = String(item.release_date ?? item.first_air_date ?? '').slice(0, 4) || null
    const displayTitle = metadataLanguage === 'original' ? String(item.original_title ?? item.original_name ?? title) : title
    const candidate = buildCandidate({
      id: `tmdb:${mediaType}:${id}`, title: displayTitle, alternativeTitles: [title, item.original_title, item.original_name].filter((x): x is string => typeof x === 'string' && !!x),
      description: typeof item.overview === 'string' ? item.overview : '', genres: sanitizeGenres((item.genre_ids ?? []).map(genreId => genreMap.get(genreId) ?? '').filter(Boolean)), imageUrl: tmdbImageUrl(item.poster_path),
      provider: 'TMDB', externalRatingLabel: 'TMDB', externalRatingValue: normalizeExternalRating(item.vote_average),
      status: 'Planning', subtitle: mediaType === 'tv' ? 'TV Series' : 'Movie', totalProgress: mediaType === 'movie' ? '1' : '', type: mediaType === 'tv' ? 'TV Series' : 'Movie', year: releaseYear,
      tmdb: { mediaType, voteCount: Number(item.vote_count) || undefined, releaseDate: String(item.release_date ?? item.first_air_date ?? '') || null, originalTitle: String(item.original_title ?? item.original_name ?? ''), originalLanguage: String(item.original_language ?? '') },
    }, [query])
    return candidate ? [candidate] : []
  }).filter(candidate => !year || candidate.year === String(year))
  return { data: rankCandidates(data), hasMore: page < (result.total_pages ?? 1), page, provider: 'TMDB' }
}

export async function getTmdbDiscovery(category: TmdbDiscoveryCategory, mediaType: TmdbMediaType, options: import('./tmdb').TmdbDiscoveryOptions = {}): Promise<CatalogSearchPage> {
  await loadTmdbImageConfig(options.userKey, options.signal)
  const page = Math.max(1, Math.min(500, Math.trunc(options.page ?? 1)))
  const language = options.metadataLanguage === 'original' ? undefined : tmdbLanguage(options.metadataLanguage ?? 'en')
  const result = await tmdbJson<{ page?: number; total_pages?: number; results?: Array<{ id?: number; title?: string; name?: string; original_title?: string; original_name?: string; adult?: boolean; release_date?: string; first_air_date?: string; overview?: string; poster_path?: string; backdrop_path?: string; vote_average?: number; vote_count?: number; original_language?: string; genre_ids?: number[] }> }>(
    tmdbDiscoveryPath(category, mediaType, options.id),
    { page, language, include_adult: 'false', with_genres: category === 'genre' && Number.isSafeInteger(options.genreId) ? options.genreId : undefined,
      ...(category === 'genre' && options.year ? (mediaType === 'movie' ? { primary_release_year: options.year } : { first_air_date_year: options.year }) : {}) },
    { userKey: options.userKey, signal: options.signal, operation: category === 'similar' || category === 'recommendations' ? 'recommendations' : 'search' }
  )
  const genreMap = await getTmdbGenres(getTmdbApiKey(), mediaType, language ?? '', options.userKey)
  const data = (result.results ?? []).flatMap(item => {
    const id = Number(item.id), title = String(item.title ?? item.name ?? '').trim()
    if (!Number.isSafeInteger(id) || id < 1 || !title || item.adult === true) return []
    const date = String(item.release_date ?? item.first_air_date ?? '') || null
    const displayTitle = options.metadataLanguage === 'original' ? String(item.original_title ?? item.original_name ?? title) : title
    const year = date?.slice(0, 4) || null
    const candidate = buildCandidate({
      id: `tmdb:${mediaType}:${id}`, title: displayTitle,
      alternativeTitles: [title, item.original_title, item.original_name].filter((value): value is string => typeof value === 'string' && !!value.trim()),
      description: typeof item.overview === 'string' ? item.overview : '', genres: sanitizeGenres((item.genre_ids ?? []).map(genreId => genreMap.get(genreId) ?? '').filter(Boolean)),
      imageUrl: tmdbImageUrl(item.poster_path), provider: 'TMDB',
      externalRatingLabel: 'TMDB', externalRatingValue: normalizeExternalRating(item.vote_average), status: 'Planning',
      subtitle: mediaType === 'tv' ? 'TV Series' : 'Movie', totalProgress: mediaType === 'movie' ? '1' : '',
      type: mediaType === 'tv' ? 'TV Series' : 'Movie', year,
      tmdb: { mediaType, backdropUrl: tmdbImageUrl(item.backdrop_path, 'w780', 'backdrop') || undefined, voteCount: Number(item.vote_count) || undefined,
        releaseDate: date, originalTitle: String(item.original_title ?? item.original_name ?? ''), originalLanguage: String(item.original_language ?? '') },
    }, [title])
    return candidate ? [candidate] : []
  }).filter(candidate => !options.year || candidate.year === String(options.year))
  return { data, hasMore: page < (result.total_pages ?? 1), page, provider: 'TMDB' }
}

export async function findTmdbExternalId(externalId: string, signal?: AbortSignal, userKey = 'anonymous') {
  if (!/^tt\d{7,12}$/.test(externalId) || /^tt0+$/.test(externalId)) return null
  const result = await tmdbJson<{ movie_results?: Array<{ id: number }>; tv_results?: Array<{ id: number }> }>(`/3/find/${externalId}`, { external_source: 'imdb_id' }, { signal, userKey, operation: 'exact-lookup' })
  const movies = result.movie_results ?? [], tv = result.tv_results ?? []
  if (movies.length + tv.length !== 1) return null
  const id = movies[0]?.id ?? tv[0]?.id
  return Number.isSafeInteger(id) && id! > 0 ? { id: id!, mediaType: movies.length ? 'movie' as const : 'tv' as const } : null
}

export async function searchAniListCandidates(
  searchTerms: string[],
  typeHint: QuickImportTypeHint,
  options: CatalogSearchOptions = {}
) {
  assertProviderAccess('anilist', 'search')
  const results = await Promise.all(
    searchTerms.map(async (searchTerm) => {
      const payload = await fetchProviderJson<{
        data?: {
          Page?: {
            pageInfo?: { hasNextPage?: boolean }
            media?: Array<{
              description?: string | null
              synonyms?: string[] | null
              chapters?: number | null
              countryOfOrigin?: string | null
              coverImage?: {
                extraLarge?: string | null
                large?: string | null
              } | null
              episodes?: number | null
              format?: string | null
              genres?: string[] | null
              id: number
              idMal?: number | null
              isAdult?: boolean | null
              averageScore?: number | null
              startDate?: {
                year?: number | null
              } | null
              title?: {
                english?: string | null
                native?: string | null
                romaji?: string | null
                userPreferred?: string | null
              } | null
              volumes?: number | null
            }>
          }
        }
        errors?: Array<{ message?: string; status?: number }>
      }>('AniList', 'https://graphql.anilist.co', {
        method: 'POST',
        signal: options.signal,
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: `
            query QuickImportCandidates($search: String, $type: MediaType, $page: Int!, $perPage: Int!${options.countryOfOrigin ? ', $country: CountryCode!' : ''}${options.anilistId ? ', $id: Int!' : ''}${options.malId ? ', $malId: Int!' : ''}) {
              Page(page: $page, perPage: $perPage) {
                pageInfo { hasNextPage }
                media(search: $search, type: $type${options.anilistId ? ', id: $id' : ''}${options.malId ? ', idMal: $malId' : ''}${options.countryOfOrigin ? ', countryOfOrigin: $country, format_not: NOVEL' : ''}, isAdult: false, sort: SEARCH_MATCH) {
                  idMal
                  synonyms
                  description(asHtml: false)
                  chapters
                  countryOfOrigin
                  coverImage {
                    extraLarge
                    large
                  }
                  episodes
                  format
                  genres
                  id
                  isAdult
                  averageScore
                  startDate {
                    year
                  }
                  title {
                    english
                    native
                    romaji
                    userPreferred
                  }
                  volumes
                }
              }
            }
          `,
          variables: {
            ...(options.anilistId ? { id: options.anilistId } : options.malId ? { malId: options.malId } : { search: searchTerm }),
            type: typeHint,
            ...(options.countryOfOrigin ? { country: options.countryOfOrigin } : {}),
            page: options.page ?? 1,
            perPage: getPageSize(options),
          },
        }),
      })

      throwProviderGraphQLError('AniList', payload)
      options.onPageInfo?.(payload.data?.Page?.pageInfo?.hasNextPage ?? false)

      const candidates = (payload.data?.Page?.media ?? [])
        .map((media) => {
          if (options.anilistId && media.id !== options.anilistId) return null
          if (options.malId && media.idMal !== options.malId) return null
          const title = getPreferredAniListTitle(media.title)

          if (!title) {
            return null
          }

          const type = resolveAniListType(typeHint, media.countryOfOrigin, media.format)
          const totalProgress =
            type === 'Anime'
              ? String(media.episodes ?? '')
              : String(media.chapters ?? media.volumes ?? '')

          return buildCandidate(
            {
              description: media.description ?? '',
              alternativeTitles: [...Object.values(media.title ?? {}), ...(media.synonyms ?? [])].filter((title): title is string => Boolean(title)).slice(0, 24),
              externalRatingLabel: media.averageScore ? 'AniList' : null,
              externalRatingValue:
                typeof media.averageScore === 'number'
                  ? normalizeExternalRating(media.averageScore / 10)
                  : null,
              genres: sanitizeGenres(media.genres ?? []),
              id: `anilist:${media.id}`,
              imageUrl: media.coverImage?.extraLarge ?? media.coverImage?.large ?? '',
              isAdult: media.isAdult ?? false,
              provider: 'AniList',
              status: type === 'Anime' || type === 'Book' ? 'Planning' : 'Reading',
              subtitle: media.format ?? 'AniList',
              title,
              totalProgress: totalProgress === '0' ? '' : totalProgress,
              type,
              year: media.startDate?.year ? String(media.startDate.year) : null,
            },
            searchTerms
          )
        })
        .filter((candidate): candidate is CatalogSearchCandidate => candidate !== null)

      logProviderResult('AniList', candidates.length)
      return candidates
    })
  )

  return rankSearchResults(results.flat(), options)
}

export async function searchJikanCandidates(
  searchTerms: string[],
  typeHint: QuickImportTypeHint,
  locale: 'en' | 'ru' = 'en',
  options: CatalogSearchOptions = {}
) {
  assertProviderAccess('jikan', 'search')
  const endpoints =
    typeHint === 'ANIME'
      ? (['anime'] as const)
      : typeHint === 'MANGA'
        ? (['manga'] as const)
        : (['anime', 'manga'] as const)

  const results = await Promise.all(
    searchTerms.flatMap((searchTerm) =>
      endpoints.map(async (endpoint) => {
        const payload = await fetchCatalogJson<{
          pagination?: { has_next_page?: boolean }
          data?: Array<{
            chapters?: number | null
            demographics?: Array<{ name?: string | null }>
            episodes?: number | null
            genres?: Array<{ name?: string | null }>
            images?: {
              jpg?: {
                image_url?: string | null
                large_image_url?: string | null
              } | null
              webp?: {
                image_url?: string | null
                large_image_url?: string | null
              } | null
            } | null
            mal_id: number
            score?: number | null
            synopsis?: string | null
            themes?: Array<{ name?: string | null }>
            title?: string | null
            title_english?: string | null
            title_japanese?: string | null
            title_synonyms?: string[] | null
            type?: string | null
            year?: number | null
          }>
        }>(
          'Jikan',
          `https://api.jikan.moe/v4/${endpoint}?q=${encodeURIComponent(searchTerm)}&limit=${getPageSize(options)}&page=${options.page ?? 1}&sfw=true`,
          {
            cache: 'no-store',
            headers: {
              Accept: 'application/json',
            },
          },
          options
        )

        if (!payload) {
          return [] as CatalogSearchCandidate[]
        }
        options.onPageInfo?.(payload.pagination?.has_next_page ?? false)

        return (payload.data ?? [])
          .map((item) => {
            const title =
              locale === 'ru'
                ? item.title?.trim() ||
                  item.title_english?.trim() ||
                  item.title_japanese?.trim() ||
                  item.title_synonyms?.find(Boolean)?.trim() ||
                  ''
                : item.title_english?.trim() ||
                  item.title?.trim() ||
                  item.title_japanese?.trim() ||
                  item.title_synonyms?.find(Boolean)?.trim() ||
                  ''

            if (!title) {
              return null
            }

            const isAnime = endpoint === 'anime'
            const totalProgress = isAnime ? String(item.episodes ?? '') : String(item.chapters ?? '')
            const genres = [
              ...(item.genres ?? []).map((genre) => genre.name ?? ''),
              ...(item.themes ?? []).map((theme) => theme.name ?? ''),
              ...(item.demographics ?? []).map((demo) => demo.name ?? ''),
            ].filter(Boolean)

            return buildCandidate(
              {
              description: item.synopsis ?? '',
              alternativeTitles: [item.title, item.title_english, item.title_japanese, ...(item.title_synonyms ?? [])].filter((title): title is string => Boolean(title)).slice(0, 24),
              externalRatingLabel: item.score ? 'MyAnimeList' : null,
              externalRatingValue: normalizeExternalRating(item.score),
              genres: sanitizeGenres(genres),
                id: `jikan:${endpoint}:${item.mal_id}`,
                imageUrl:
                  item.images?.webp?.large_image_url ??
                  item.images?.jpg?.large_image_url ??
                  item.images?.webp?.image_url ??
                  item.images?.jpg?.image_url ??
                  '',
                provider: 'Jikan',
                status: isAnime ? 'Planning' : 'Reading',
                subtitle: item.type ?? 'Jikan',
                title,
                totalProgress: totalProgress === '0' ? '' : totalProgress,
                type: isAnime ? 'Anime' : item.type?.toLowerCase() === 'manhwa' ? 'Manhwa' : item.type?.toLowerCase() === 'manhua' ? 'Manhua' : 'Manga',
                year: item.year ? String(item.year) : null,
              },
              searchTerms
            )
          })
          .filter((candidate): candidate is CatalogSearchCandidate => candidate !== null)
      })
    )
  )

  return rankSearchResults(results.flat(), options)
}

export async function searchKitsuCandidates(
  searchTerms: string[],
  typeHint: QuickImportTypeHint,
  locale: 'en' | 'ru' = 'en',
  options: CatalogSearchOptions = {}
) {
  assertProviderAccess('kitsu', 'search')
  const endpoints =
    typeHint === 'ANIME'
      ? (['anime'] as const)
      : typeHint === 'MANGA'
        ? (['manga'] as const)
        : (['anime', 'manga'] as const)

  const results = await Promise.all(
    searchTerms.flatMap((searchTerm) =>
      endpoints.map(async (endpoint) => {
        const payload = await fetchCatalogJson<{
          links?: { next?: string | null }
          data?: Array<{
            attributes?: {
              averageRating?: string | null
              abbreviatedTitles?: string[] | null
              canonicalTitle?: string | null
              chapterCount?: number | null
              episodeCount?: number | null
              posterImage?: {
                large?: string | null
                original?: string | null
                small?: string | null
              } | null
              startDate?: string | null
              subtype?: string | null
              nsfw?: boolean
              synopsis?: string | null
              titles?: Record<string, string | null> | null
            } | null
            id: string
          }>
        }>(
          'Kitsu',
          `https://kitsu.io/api/edge/${endpoint}?filter[text]=${encodeURIComponent(searchTerm)}&page[limit]=${getPageSize(options)}&page[offset]=${((options.page ?? 1) - 1) * getPageSize(options)}`,
          {
            cache: 'no-store',
            headers: {
              Accept: 'application/vnd.api+json',
            },
          },
          options
        )

        if (!payload) {
          return [] as CatalogSearchCandidate[]
        }
        options.onPageInfo?.(Boolean(payload.links?.next))

        return (payload.data ?? [])
          .map((item) => {
            const attributes = item.attributes
            const title =
              locale === 'ru'
                ? attributes?.canonicalTitle ??
                  attributes?.titles?.en_jp ??
                  attributes?.titles?.en ??
                  attributes?.abbreviatedTitles?.find(Boolean) ??
                  ''
                : attributes?.titles?.en ??
                  attributes?.titles?.en_jp ??
                  attributes?.canonicalTitle ??
                  attributes?.abbreviatedTitles?.find(Boolean) ??
                  ''

            if (!title) {
              return null
            }

            const isAnime = endpoint === 'anime'
            const subtype = attributes?.subtype?.toLowerCase() ?? ''
            const type = isAnime
              ? 'Anime'
              : subtype.includes('manhwa')
                ? 'Manhwa'
                : subtype.includes('manhua')
                  ? 'Manhua'
                  : 'Manga'
            const totalProgress = isAnime
              ? String(attributes?.episodeCount ?? '')
              : String(attributes?.chapterCount ?? '')

            return buildCandidate(
              {
                description: attributes?.synopsis ?? '',
                alternativeTitles: [...Object.values(attributes?.titles ?? {}), ...(attributes?.abbreviatedTitles ?? [])].filter((title): title is string => Boolean(title)).slice(0, 24),
                isAdult: attributes?.nsfw ?? false,
                genres: '',
                id: `kitsu:${endpoint}:${item.id}`,
                imageUrl:
                  attributes?.posterImage?.original ??
                  attributes?.posterImage?.large ??
                  attributes?.posterImage?.small ??
                  '',
                provider: 'Kitsu',
                status: isAnime ? 'Planning' : 'Reading',
                subtitle: attributes?.subtype ?? 'Kitsu',
                title,
                totalProgress: totalProgress === '0' ? '' : totalProgress,
                type,
                year: attributes?.startDate?.slice(0, 4) ?? null,
              },
              searchTerms
            )
          })
          .filter((candidate): candidate is CatalogSearchCandidate => candidate !== null)
      })
    )
  )

  return rankSearchResults(results.flat(), options)
}

export async function searchUniversalCatalog(
  searchTerms: string[],
  typeHint: QuickImportTypeHint,
  _locale: CatalogLanguage,
  metadataLanguage: MetadataLanguage = 'en'
) {
  void _locale
  if (typeHint) assertProviderAccess('anilist', 'search')
  const [tmdbMovies, tmdbSeries, aniList] = await Promise.all([
    searchTmdbCandidatesByType(searchTerms, 'movie', { metadataLanguage }),
    searchTmdbCandidatesByType(searchTerms, 'tv', { metadataLanguage }),
    ...(providerAccessAllowed('anilist', 'search') ? [searchAniListCandidates(searchTerms, typeHint)] : [Promise.resolve([])]),
  ])

  const tmdb = rankCandidates([...tmdbMovies, ...tmdbSeries])
  const ordered = typeHint === 'ANIME' || typeHint === 'MANGA' ? [...aniList, ...tmdb] : [...tmdb, ...aniList]

  return rankCandidates(ordered).slice(0, 8)
}

export async function searchOpenLibraryCandidates(searchTerms: string[], options: CatalogSearchOptions = {}) {
  assertProviderAccess('openlibrary', 'search')
  const results = await Promise.all(
    searchTerms.map(async (searchTerm) => {
      const payload = await fetchCatalogJson<{
        numFound?: number
        start?: number
        docs?: Array<{
          cover_i?: number | null
          first_publish_year?: number | null
          key?: string | null
          title?: string | null
          author_name?: string[]
          alternative_title?: string[]
        }>
      }>(
        'OpenLibrary',
        `https://openlibrary.org/search.json?title=${encodeURIComponent(searchTerm)}&limit=${getPageSize(options)}&page=${options.page ?? 1}`,
        {
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
          },
        },
        options
      )

      if (!payload) {
        return [] as CatalogSearchCandidate[]
      }
      options.onPageInfo?.((payload.start ?? ((options.page ?? 1) - 1) * getPageSize(options)) + (payload.docs?.length ?? 0) < (payload.numFound ?? 0))

      return (payload.docs ?? [])
        .map((item) => {
          const title = item.title?.trim() ?? ''

          if (!title) {
            return null
          }

          return buildCandidate(
            {
              description: '',
              externalRatingLabel: null,
              externalRatingValue: null,
              genres: '',
              id: `openlibrary:${item.key ?? title}`,
              authors: item.author_name?.slice(0, 8),
              alternativeTitles: item.alternative_title?.slice(0, 16),
              imageUrl: item.cover_i
                ? `https://covers.openlibrary.org/b/id/${item.cover_i}-L.jpg`
                : '',
              provider: 'OpenLibrary',
              status: 'Planning',
              subtitle: 'Book',
              title,
              totalProgress: '',
              type: 'Book',
              year: item.first_publish_year ? String(item.first_publish_year) : null,
            },
            searchTerms
          )
        })
        .filter((candidate): candidate is CatalogSearchCandidate => candidate !== null)
    })
  )

  return rankSearchResults(results.flat(), options)
}

export async function searchCatalogPage(query: string, type: CatalogSearchType, locale: CatalogLanguage, source: CatalogSearchSource = 'primary', page = 1, metadataLanguage: MetadataLanguage = 'en', year?: number, userKey?: string, signal?: AbortSignal): Promise<CatalogSearchPage> {
  if (source === 'primary' && (type === 'movie' || type === 'series')) {
    const [localResult, tmdbResult] = await Promise.allSettled([
      import('./local-catalog').then(({ searchLocalCatalog }) => searchLocalCatalog(query, type, page, 20)),
      searchTmdbCatalog(query, type, page, metadataLanguage, signal, userKey, year),
    ])
    const local: CatalogSearchPage = localResult.status === 'fulfilled' ? localResult.value : { data: [], hasMore: false, page, provider: 'Local' }
    const tmdb: CatalogSearchPage | null = tmdbResult.status === 'fulfilled' ? tmdbResult.value : null
    const localData = local.data
    const verifiedIds = localData.length
      ? await import('./catalog-tmdb-identity').then(({ verifiedLocalTmdbIds }) => verifiedLocalTmdbIds(localData, type === 'movie' ? 'movie' : 'tv'))
      : new Map<number, string>()
    const tmdbRows = tmdb?.data ?? []
    const localReferences = new Map<string, number[]>()
    for (const [id, localId] of verifiedIds) {
      localReferences.set(localId, [...(localReferences.get(localId) ?? []), id])
    }

    const hiddenTmdbIds = new Set<number>()
    const data = localData.flatMap(candidate => {
      const references = localReferences.get(candidate.id) ?? []
      const match = tmdbRows.find(result => references.includes(Number(result.id.split(':').at(-1))))
      if (year && candidate.year !== String(year) && match?.year !== String(year)) return []

      const mediaType = type === 'movie' ? 'movie' : 'tv'
      const verifiedTmdbId = match?.id ?? (references.length === 1 ? `tmdb:${mediaType}:${references[0]}` : undefined)
      if (!match) return [{ ...candidate, verifiedTmdbId }]
      hiddenTmdbIds.add(Number(match.id.split(':').at(-1)))
      return [{
        ...candidate, verifiedTmdbId, year: candidate.year ?? match.year,
        ...(match.imageUrl ? { imageUrl: match.imageUrl, artworkSource: 'TMDB' as const } : {}),
        tmdb: match.tmdb,
      }]
    })
    const unmatched = (tmdb?.data ?? []).filter(candidate => !hiddenTmdbIds.has(Number(candidate.id.split(':').at(-1))))
    const deduped = [...new Map([...data, ...unmatched].map(candidate => [candidate.id, candidate])).values()]
    const hasMore = local.hasMore || Boolean(tmdb?.hasMore)
    if (!deduped.length && page === 1 && !signal?.aborted) {
      try {
        const { searchWikidataCatalog } = await import('./wikidata-search')
        const { wikidataQueryLanguage } = await import('./wikidata-facts')
        const fallback = await searchWikidataCatalog(query, type, wikidataQueryLanguage(query, metadataLanguage === 'ru' ? 'ru' : locale), 20, { signal })
        return { ...fallback, hasMore, data: fallback.data.filter(candidate => !year || candidate.year === String(year)) }
      } catch (fallbackError) {
        if (tmdbResult.status === 'rejected') throw tmdbResult.reason
        if (localResult.status === 'rejected') throw fallbackError
      }
    }
    if (!deduped.length && localResult.status === 'rejected' && tmdbResult.status === 'rejected') throw tmdbResult.reason
    return { data: deduped, hasMore, page, provider: unmatched.length ? 'TMDB' : local.provider }
  }
  if (source === 'tmdb' && (type === 'movie' || type === 'series')) return searchTmdbCatalog(query, type, page, metadataLanguage, signal, userKey, year)
  if (source === 'local') {
    const { searchCatalogDiscovery } = await import('./catalog-discovery')
    return searchCatalogDiscovery(query, type, page,20,metadataLanguage==='ru'?'ru':locale)
  }
  if (source === 'wikidata') {
    const { searchWikidataCatalog } = await import('./wikidata-search')
    if (page!==1) throw new Error('Wikidata discovery is limited to one page.')
    return searchWikidataCatalog(query,type,metadataLanguage==='ru'?'ru':locale)
  }
  let hasMore = false
  const options: CatalogSearchOptions = { metadataLanguage, countryOfOrigin: getCatalogCountry(type), page, pageSize: 20, includeDetails: false, strict: true, onPageInfo: (next) => { hasMore = next } }
  const terms = [query]
  const hint = type === 'anime' ? 'ANIME' : 'MANGA'
  let provider: CatalogProvider
  let data: CatalogSearchCandidate[]
  if ((type === 'anime' || isMangaCatalogSearchType(type)) && source !== 'primary') {
    if (source === 'jikan') {
      provider = 'Jikan'
      data = await searchJikanCandidates(terms, hint, locale, options)
    } else if (source === 'kitsu') {
      provider = 'Kitsu'
      data = await searchKitsuCandidates(terms, hint, locale, options)
    } else {
      provider = 'Shikimori'
      data = await searchShikimoriCandidates(terms, hint, options)
    }
  } else if (type === 'anime' || isMangaCatalogSearchType(type)) {
    provider = 'AniList'
    data = await searchAniListCandidates(terms, hint, options)
  } else if (type === 'movie' || type === 'series') {
    provider = 'TMDB'
    data = await searchTmdbCandidatesByType(terms, type === 'movie' ? 'movie' : 'tv', options)
  } else {
    provider = 'OpenLibrary'
    data = await searchOpenLibraryCandidates(terms, options)
  }
  return { data: filterSelectedSubtype(data, type).filter((candidate) => !candidate.isAdult), hasMore, page, provider }
}

function getCatalogCountry(type: CatalogSearchType) {
  return type === 'manhwa' ? 'KR' : type === 'manhua' ? 'CN' : undefined
}

function filterSelectedSubtype(candidates: CatalogSearchCandidate[], selectedType: CatalogSearchType) {
  if (selectedType !== 'manhwa' && selectedType !== 'manhua') return candidates
  const type = mapCatalogSearchTypeToMediaType(selectedType)
  return candidates.filter(candidate => candidate.type === type)
}

function lockCandidateType(candidates: CatalogSearchCandidate[], selectedType: CatalogSearchType) {
  // A subtype is established by provider metadata, never by relabelling unrelated works.
  if (selectedType === 'manhwa' || selectedType === 'manhua') return filterSelectedSubtype(candidates, selectedType)
  const lockedType = mapCatalogSearchTypeToMediaType(selectedType)

  return candidates.map((candidate) => ({
    ...candidate,
    type: lockedType,
  }))
}

async function runCatalogProvider(
  provider: CatalogProvider,
  operation: () => Promise<CatalogSearchCandidate[]>,
  providerErrors?: CatalogSearchProviderError[]
) {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof ProviderPolicyError) throw error
    if (isCatalogSearchProviderError(error)) {
      providerErrors?.push(error)
      console.warn('[catalog-search] provider failed', {
        message: error.message,
        provider: error.provider,
        status: error.status,
      })

      return [] as CatalogSearchCandidate[]
    }

    console.warn('[catalog-search] provider failed', {
      message: error instanceof Error ? error.message : 'Unknown provider error.',
      provider,
      status: null,
    })

    return [] as CatalogSearchCandidate[]
  }
}

async function searchAnimeMangaWithFallbacks(
  searchTerms: string[],
  typeHint: Exclude<QuickImportTypeHint, null>,
  selectedType: CatalogSearchType,
  locale: CatalogLanguage
) {
  assertProviderAccess('anilist', 'search')
  const providerErrors: CatalogSearchProviderError[] = []
  const aniList = await runCatalogProvider('AniList', () =>
    searchAniListCandidates(searchTerms, typeHint, { countryOfOrigin: getCatalogCountry(selectedType) }),
    providerErrors
  )

  const primaryCandidates = filterSelectedSubtype(aniList, selectedType)
  if (primaryCandidates.length > 0) {
    return lockCandidateType(primaryCandidates.slice(0, 8), selectedType)
  }

  const [jikan, kitsu, shikimori] = await Promise.all([
    providerAccessAllowed('jikan', 'search') ? runCatalogProvider('Jikan', () => searchJikanCandidates(searchTerms, typeHint, locale)) : Promise.resolve([]),
    providerAccessAllowed('kitsu', 'search') ? runCatalogProvider('Kitsu', () => searchKitsuCandidates(searchTerms, typeHint, locale)) : Promise.resolve([]),
    providerAccessAllowed('shikimori', 'search') ? runCatalogProvider('Shikimori', () => searchShikimoriCandidates(searchTerms, typeHint)) : Promise.resolve([]),
  ])
  const fallbackCandidates = rankCandidates(filterSelectedSubtype([...jikan, ...kitsu, ...shikimori], selectedType)).slice(0, 8)

  if (fallbackCandidates.length === 0 && providerErrors.length > 0) {
    const [firstError] = providerErrors
    throw new CatalogSearchProviderError(
      firstError.provider,
      `${firstError.message} Fallback providers returned no matches.`,
      firstError.status
    )
  }

  return lockCandidateType(fallbackCandidates, selectedType)
}

export async function searchCatalogByMediaType(
  searchTerms: string[],
  selectedType: CatalogSearchType,
  locale: CatalogLanguage,
  metadataLanguage: MetadataLanguage = 'en',
  userKey = 'anonymous',
  signal?: AbortSignal
) {
  if (selectedType === 'anime') {
    return searchAnimeMangaWithFallbacks(searchTerms, 'ANIME', selectedType, locale)
  }

  if (isMangaCatalogSearchType(selectedType)) {
    return searchAnimeMangaWithFallbacks(searchTerms, 'MANGA', selectedType, locale)
  }

  if (selectedType === 'movie') {
    const movies = await searchTmdbCandidatesByType(searchTerms, 'movie', { metadataLanguage, userKey, signal })
    return lockCandidateType(movies.slice(0, 8), selectedType)
  }

  if (selectedType === 'series') {
    const series = await searchTmdbCandidatesByType(searchTerms, 'tv', { metadataLanguage, userKey, signal })
    return lockCandidateType(series.slice(0, 8), selectedType)
  }

  const books = await searchOpenLibraryCandidates(searchTerms)
  return lockCandidateType(books.slice(0, 8), selectedType)
}
