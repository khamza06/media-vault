import { providerAccessAllowed, ProviderPolicyError, type Provider } from './provider-policy'
import 'server-only'
import { searchLocalCatalog, LocalCatalogUnavailableError } from './local-catalog'
import { searchWikidataCatalog } from './wikidata-search'
import { wikidataQueryLanguage } from './wikidata-facts'
import type { CatalogSearchCandidate } from './catalog-types'
import { searchAniListCandidates, searchJikanCandidates, searchKitsuCandidates, searchOpenLibraryCandidates, searchShikimoriCandidates, searchTmdbCandidatesByType } from './catalog-search'
import type { CatalogLanguage } from './metadata-language'
import { getDefaultStatus, type MediaItemInput } from './media'
import type { MediaPageMetadata } from './media-page-metadata'
import { exactProviderReference, resolveExactProviderUrl } from './quick-import-exact'
import { validatePageUrl } from './safe-page-fetch'
import { identificationSearchTerms, rankIdentifiedCandidates } from './title-identification'
import { mapCatalogSearchTypeToMediaType, type CatalogSearchType } from './search-safety'

type Draft = Pick<MediaItemInput, 'externalRatingLabel' | 'externalRatingValue' | 'genres' | 'imageUrl' | 'notes' | 'status' | 'title' | 'totalProgress' | 'type'>
export type QuickImportPayload = { candidates: CatalogSearchCandidate[]; form: Draft; source: string; warning: string | null; warnings: string[]; requiresSelection: true; metadata: MediaPageMetadata }

function result(candidates: CatalogSearchCandidate[], metadata: MediaPageMetadata, source: string, warnings: string[], exact = false): QuickImportPayload {
  const type = metadata.type ?? ''
  return { candidates: rankIdentifiedCandidates(candidates, metadata, exact), form: { externalRatingLabel: '', externalRatingValue: '', genres: '', imageUrl: '', notes: '', status: type ? getDefaultStatus(type) : '', title: metadata.titles[0] ?? '', totalProgress: '', type }, source, warning: warnings[0] ?? null, warnings: [...new Set(warnings)], requiresSelection: true, metadata }
}

async function settledBeforeDeadline(operations: Array<Promise<CatalogSearchCandidate[]>>, signal: AbortSignal) {
  return Promise.all(operations.map(operation => new Promise<CatalogSearchCandidate[]>((resolve) => {
    const abort = () => resolve([])
    if (signal.aborted) { void operation.catch(() => {}); resolve([]); return }
    signal.addEventListener('abort', abort, { once: true })
    operation.then(value => resolve(value), () => resolve([])).finally(() => signal.removeEventListener('abort', abort))
  })))
}

export async function resolveQuickImport(input: string, locale: CatalogLanguage, selectedType?: CatalogSearchType, metadataLanguage?: import('./metadata-language').MetadataLanguage): Promise<QuickImportPayload> {
  const signal = AbortSignal.timeout(18000)
  const warnings: string[] = []
  const metadata: MediaPageMetadata = { titles: [input], authors: [] }
  let source = 'title'
  const urlLike = /^(?:[a-z][a-z0-9+.-]*:\/\/|https?:|file:|data:|javascript:|gopher:|www\.)/i.test(input)
  if (urlLike) {
    const url = validatePageUrl(input)
    source = url.hostname
    const reference = exactProviderReference(url)
    if (reference && !providerAccessAllowed(reference.provider === 'imdb' ? 'tmdb' : reference.provider, 'exact-lookup')) {
      return result([], { titles: [], authors: [] }, source, ['provider-policy-disabled'])
    }
    if (reference) {
      try {
        const exact = (await settledBeforeDeadline([resolveExactProviderUrl(url, signal, metadataLanguage).then(rows => rows ?? [])], signal))[0]
        if (exact.length) return result(exact, { titles: [exact[0].title], authors: [], type: exact[0].type as MediaPageMetadata['type'] }, source, [], true)
      } catch { /* An unavailable exact ID is not substituted with an unrelated title. */ }
      return result([], { titles: [], authors: [] }, source, ['exact-unavailable'])
    }
    return result([], { titles: [], authors: [] }, source, ['provider-policy-disabled'])
  }
  if (selectedType) metadata.type = mapCatalogSearchTypeToMediaType(selectedType)
  // Local discovery is independent of provider policy; URLs above never reroute
  // around a denied provider. Empty local search retains existing permitted paths.
  try {
    const local = await searchLocalCatalog(input, selectedType, 1, 8)
    if (local.data.length) return result(local.data, metadata, 'local', [])
  } catch (error) {
    if (error instanceof LocalCatalogUnavailableError) throw error
    throw new LocalCatalogUnavailableError()
  }
  const discovery = await searchWikidataCatalog(input, selectedType, wikidataQueryLanguage(input,metadataLanguage === 'ru' ? 'ru' : locale, selectedType), 8)
  if (discovery.data.length) return result(discovery.data, metadata, 'wikidata', [])
  const terms = identificationSearchTerms(metadata.titles)
  if (!terms.length) return result([], metadata, source, [...warnings, 'no-match'])
  const hint = metadata.type === 'Anime' ? 'ANIME' : ['Manga', 'Manhwa', 'Manhua'].includes(metadata.type ?? '') ? 'MANGA' : null
  const language = /^(zh[-_]?(?:Hant|TW))/i.test(metadata.language ?? '') ? 'zh-TW' : /\p{Script=Cyrillic}/u.test(terms[0]) ? 'ru-RU' : /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(terms[0]) || /^ja/i.test(metadata.language ?? '') ? 'ja-JP' : /\p{Script=Hangul}/u.test(terms[0]) ? 'ko-KR' : /\p{Script=Han}/u.test(terms[0]) ? 'zh-CN' : 'en-US'
  const options = { language, metadataLanguage, pageSize: 8, includeDetails: false, strict: true, signal, onPageInfo: () => {}, ...(metadata.type === 'Manhwa' ? { countryOfOrigin: 'KR' as const } : metadata.type === 'Manhua' ? { countryOfOrigin: 'CN' as const } : {}) }
  const query = terms.slice(0, 1)
  const operations: Array<Promise<CatalogSearchCandidate[]>> = []
  const schedule = (target: Array<Promise<CatalogSearchCandidate[]>>, provider: Provider, run: () => Promise<CatalogSearchCandidate[]>) => {
    if (providerAccessAllowed(provider, 'search')) target.push(run())
    else warnings.push('provider-policy-disabled')
  }
  if (!metadata.type || hint) schedule(operations, 'anilist', () => searchAniListCandidates(query, hint, options))
  if (!metadata.type || metadata.type === 'Movie') schedule(operations, 'tmdb', () => searchTmdbCandidatesByType(query, 'movie', options))
  if (!metadata.type || metadata.type === 'TV Series') schedule(operations, 'tmdb', () => searchTmdbCandidatesByType(query, 'tv', options))
  if (!metadata.type || metadata.type === 'Book') schedule(operations, 'openlibrary', () => searchOpenLibraryCandidates(query, options))
  if ((!metadata.type || hint) && /\p{Script=Cyrillic}/u.test(query[0])) schedule(operations, 'shikimori', () => searchShikimoriCandidates(query, hint, options))
  const trackFailure = (operation: Promise<CatalogSearchCandidate[]>) => operation.catch(error => { warnings.push(error instanceof ProviderPolicyError ? 'provider-policy-disabled' : 'provider-unavailable'); throw error })
  let candidates = (await settledBeforeDeadline(operations.map(trackFailure), signal)).flat()
  const ranked = rankIdentifiedCandidates(candidates, metadata)
  if ((!ranked.length || ranked[0].score < 0.6) && !signal.aborted) {
    const alternate = terms[1] ? [terms[1]] : query
    const fallback: Array<Promise<CatalogSearchCandidate[]>> = []
    if (!metadata.type || hint) {
      schedule(fallback, 'shikimori', () => searchShikimoriCandidates(alternate, hint, options))
      schedule(fallback, 'jikan', () => searchJikanCandidates(alternate, hint, locale, options))
      schedule(fallback, 'kitsu', () => searchKitsuCandidates(alternate, hint, locale, options))
      if (terms[1]) schedule(fallback, 'anilist', () => searchAniListCandidates(alternate, hint, options))
    }
    if (terms[1] && metadata.type === 'Movie') schedule(fallback, 'tmdb', () => searchTmdbCandidatesByType(alternate, 'movie', options))
    if (terms[1] && metadata.type === 'TV Series') schedule(fallback, 'tmdb', () => searchTmdbCandidatesByType(alternate, 'tv', options))
    if (terms[1] && metadata.type === 'Book') schedule(fallback, 'openlibrary', () => searchOpenLibraryCandidates(alternate, options))
    candidates = [...candidates, ...(await settledBeforeDeadline(fallback.map(trackFailure), signal)).flat()]
  }
  if (!rankIdentifiedCandidates(candidates, metadata).length && !warnings.includes('provider-policy-disabled')) warnings.push('no-match')
  if (signal.aborted) warnings.push('provider-unavailable')
  return result(candidates, metadata, source, warnings)
}
