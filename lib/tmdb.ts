import 'server-only'
import { setTimeout as delay } from 'node:timers/promises'
import { providerRequest } from './provider-policy'
import type { MetadataLanguage } from './metadata-language'

export type TmdbMediaType = 'movie' | 'tv'
export type TmdbDiscoveryCategory = 'trending' | 'popular' | 'top_rated' | 'upcoming' | 'now_playing' | 'on_the_air' | 'genre' | 'similar' | 'recommendations'
export type TmdbCatalogDetails = {
  mediaType: TmdbMediaType; backdropUrl?: string; voteCount?: number; runtimeMinutes?: number | null
  releaseDate?: string | null; originalTitle?: string; originalLanguage?: string
  countries?: string[]; languages?: string[]; studios?: string[]; cast?: string[]; crew?: string[]
  trailerUrl?: string | null; seasons?: Array<{ name: string; seasonNumber: number; episodeCount: number }>
  collection?: string | null; collectionId?: number | null; episodeCount?: number | null; status?: string | null
}

const inFlight = new Map<string, Promise<unknown>>()
let imageBaseUrl = 'https://image.tmdb.org/t/p/'
let posterSizes = ['w300','w500','w780','original']
let backdropSizes = ['w300','w500','w780','original']
let imageConfigPromise: Promise<void> | null = null
let imageConfigUntil = 0
const userCalls = new Map<string, { start: number; count: number }>()
const recentCalls: number[] = []
let globalCooldownUntil = 0
const userWindowMs = 60_000
const processWindowMs = 1_000

function rateLimit(seconds: number) {
  return Object.assign(new Error('TMDB rate limit reached.'), {
    provider: 'TMDB', status: 429, retryAfter: String(Math.max(1, Math.ceil(seconds))),
  })
}

function admit(userKey: string) {
  const now = Date.now()
  if (globalCooldownUntil > now) throw rateLimit((globalCooldownUntil - now) / 1000)
  while (recentCalls.length && now - recentCalls[0] >= processWindowMs) recentCalls.shift()
  if (recentCalls.length >= 24) throw rateLimit(1)

  let user = userCalls.get(userKey)
  if (!user || now - user.start >= userWindowMs) user = { start: now, count: 0 }
  if (user.count >= 60) throw rateLimit((user.start + userWindowMs - now) / 1000)

  if (userCalls.size >= 5000 && !userCalls.has(userKey)) {
    for (const [key, value] of userCalls) if (now - value.start >= userWindowMs) userCalls.delete(key)
    if (userCalls.size >= 5000) throw rateLimit(1)
  }
  recentCalls.push(now)
  user.count++
  userCalls.set(userKey, user)
}

function waitForResponse<T>(response: Promise<T>, signal?: AbortSignal) {
  if (!signal) return response
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    response.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

function retrySeconds(header: string | null) {
  if (!header) return 0
  const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000)
  return Number.isFinite(seconds) ? Math.max(0, seconds) : 0
}

export async function tmdbJson<T>(path: string, params: Record<string, string | number | undefined>, options: { userKey?: string; signal?: AbortSignal; operation?: 'search' | 'details' | 'recommendations' | 'exact-lookup' } = {}): Promise<T> {
  options.signal?.throwIfAborted()
  if (!path.startsWith('/3/')) throw new Error('Invalid TMDB path.')
  const url = new URL(path, 'https://api.themoviedb.org')
  if (url.origin !== 'https://api.themoviedb.org') throw new Error('Invalid TMDB origin.')
  for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, String(value))
  url.searchParams.sort()
  const operation = options.operation ?? 'search'
  const key = `${operation}:${url.pathname}?${url.searchParams}`
  const existing = inFlight.get(key)
  if (existing) return waitForResponse(existing as Promise<T>, options.signal)

  const request = (async () => {
    // A caller can stop waiting without aborting the shared public request.
    const requestSignal = AbortSignal.timeout(20_000)
    for (let attempt = 0; attempt < 3; attempt++) {
      admit(options.userKey ?? 'anonymous')
      let response: Response
      try {
        response = await providerRequest(url, { signal: requestSignal }, operation)
      } catch (error) {
        if (requestSignal.aborted || !(error instanceof TypeError)) throw error
        if (attempt < 2) {
          await delay(150 * (attempt + 1), undefined, { signal: requestSignal })
          continue
        }
        throw Object.assign(new Error('TMDB request failed.'), { status: null })
      }
      if (response.ok) {
        if (!response.body) throw new Error('TMDB returned an empty response.')
        const reader = response.body.getReader()
        const chunks: Uint8Array[] = []
        let size = 0
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            size += value.byteLength
            if (size > 2_000_000) throw new Error('TMDB response exceeded the size limit.')
            chunks.push(value)
          }
        } finally {
          await reader.cancel().catch(() => {})
        }
        return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))) as T
      }

      await response.body?.cancel().catch(() => {})
      const rateLimited = response.status === 429
      const cooldown = retrySeconds(response.headers.get('retry-after'))
      const retryDelay = rateLimited ? Math.max(1, cooldown) : cooldown
      if (rateLimited) globalCooldownUntil = Math.max(globalCooldownUntil, Date.now() + retryDelay * 1000)
      // A provider 429 is an explicit cooldown, not an invitation to retry within this request.
      if (rateLimited) throw rateLimit(retryDelay)
      if (response.status >= 500 && attempt < 2 && retryDelay <= 2) {
        await delay(retryDelay ? retryDelay * 1000 : 150 * (attempt + 1), undefined, { signal: requestSignal })
        continue
      }
      throw Object.assign(new Error('TMDB request failed.'), { status: response.status })
    }
    throw new Error('TMDB request failed.')
  })().finally(() => inFlight.delete(key))
  inFlight.set(key, request)
  return waitForResponse(request, options.signal)
}

export function tmdbImageUrl(path: unknown, size = 'w780', kind: 'poster' | 'backdrop' = 'poster') {
  if (typeof path !== 'string' || !/^\/[A-Za-z0-9._/-]+$/.test(path) || path.includes('..')) return ''
  if (!['w300','w500','w780','original'].includes(size)) return ''
  const available = kind === 'backdrop' ? backdropSizes : posterSizes
  let selected = size
  if (!available.includes(size)) {
    const target = size === 'original' ? Number.POSITIVE_INFINITY : Number(size.slice(1))
    const numeric = available.filter(value => value.startsWith('w')).sort((a,b) => Number(a.slice(1)) - Number(b.slice(1)))
    selected = numeric.find(value => Number(value.slice(1)) >= target) ?? numeric.at(-1) ?? available[0] ?? 'original'
  }
  return `${imageBaseUrl}${selected}${path}`
}

export async function loadTmdbImageConfig(userKey = 'anonymous', signal?: AbortSignal) {
  if (Date.now() < imageConfigUntil) return
  if (!imageConfigPromise) imageConfigPromise = tmdbJson<{ images?: { secure_base_url?: string; poster_sizes?: string[]; backdrop_sizes?: string[] } }>('/3/configuration', {}, { userKey, signal, operation: 'details' }).then(config => {
    const base = config.images?.secure_base_url
    if (base === 'https://image.tmdb.org/t/p/') imageBaseUrl = base
    posterSizes = config.images?.poster_sizes?.filter(s => /^w\d+$/.test(s) || s === 'original').slice(0, 20) || posterSizes
    backdropSizes = config.images?.backdrop_sizes?.filter(s => /^w\d+$/.test(s) || s === 'original').slice(0, 20) || backdropSizes
    imageConfigUntil = Date.now() + 60 * 60 * 1000
  }).catch(() => { imageConfigUntil = Date.now() + 60_000 }).finally(() => { imageConfigPromise = null })
  return imageConfigPromise
}

export async function getTmdbSeasonEpisodes(id: number, season: number, language: MetadataLanguage = 'en', signal?: AbortSignal, userKey = 'anonymous') {
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(season) || season < 0 || season > 100) return null
  const payload = await tmdbJson<{ id?: number; season_number?: number; episodes?: Array<{ id?: number; episode_number?: number; name?: string; air_date?: string | null; overview?: string; still_path?: string | null }> }>(`/3/tv/${id}/season/${season}`, { language: language === 'ru' ? 'ru-RU' : 'en-US' }, { signal, userKey, operation: 'details' })
  if (payload.season_number !== undefined && payload.season_number !== season) return null
  await loadTmdbImageConfig(userKey, signal)
  return { id, seasonNumber: payload.season_number ?? season, episodes: (payload.episodes ?? []).slice(0, 100).flatMap(row => Number.isSafeInteger(row.id) && row.id! > 0 && Number.isSafeInteger(row.episode_number) ? [{ id: row.id!, episodeNumber: row.episode_number!, name: String(row.name ?? '').slice(0, 300), airDate: row.air_date ?? null, overview: String(row.overview ?? '').slice(0, 2000), stillUrl: tmdbImageUrl(row.still_path, 'w500', 'backdrop') }] : []) }
}

export async function getTmdbCollectionParts(id: number, language: MetadataLanguage = 'en', signal?: AbortSignal, userKey = 'anonymous') {
  if (!Number.isSafeInteger(id) || id < 1) return null
  const payload = await tmdbJson<{ id?: number; name?: string; parts?: Array<{ id?: number; title?: string; release_date?: string | null; poster_path?: string | null }> }>(`/3/collection/${id}`, { language: language === 'ru' ? 'ru-RU' : 'en-US' }, { signal, userKey, operation: 'details' })
  if (payload.id !== undefined && payload.id !== id) return null
  await loadTmdbImageConfig(userKey, signal)
  return { id, name: String(payload.name ?? '').slice(0, 300), parts: (payload.parts ?? []).slice(0, 100).flatMap(row => Number.isSafeInteger(row.id) && row.id! > 0 ? [{ id: row.id!, mediaType: 'movie' as const, title: String(row.title ?? '').slice(0, 300), releaseDate: row.release_date ?? null, posterUrl: tmdbImageUrl(row.poster_path) }] : []) }
}

export function tmdbDiscoveryPath(category: TmdbDiscoveryCategory, mediaType: TmdbMediaType, id?: number) {
  if (category === 'trending') return `/3/trending/${mediaType}/week`
  if (category === 'genre') return `/3/discover/${mediaType}`
  if (category === 'similar' || category === 'recommendations') {
    if (!Number.isSafeInteger(id) || (id ?? 0) < 1) throw new Error('A verified TMDB ID is required.')
    return `/3/${mediaType}/${id}/${category}`
  }
  if (category === 'upcoming' || category === 'now_playing') {
    if (mediaType !== 'movie') throw new Error('This discovery category is movie-only.')
    return `/3/movie/${category}`
  }
  if (category === 'on_the_air') {
    if (mediaType !== 'tv') throw new Error('This discovery category is TV-only.')
    return '/3/tv/on_the_air'
  }
  return `/3/${mediaType}/${category}`
}

export type TmdbDiscoveryOptions = { page?: number; metadataLanguage?: MetadataLanguage; genreId?: number; id?: number; year?: number; signal?: AbortSignal; userKey?: string }
