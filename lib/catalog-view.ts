import type { BookEdition } from './book-catalog-types'
import type { CatalogSearchCandidate } from './catalog-types'
import type { MediaItemInput } from './media'
import { parseProviderMediaId } from './provider-ids'
import { independentWorkKey, parseIndependentWork, type IndependentWorkIdentity } from './independent-work'

export type CatalogOwnedItem = {
  workIdentity?: IndependentWorkIdentity
  id: string
  title: string
  type: string
  externalSource: string | null
  externalId: string | null
}

function comparableTitle(title: string) {
  return title.normalize('NFKC').trim().toLocaleLowerCase('en-US').replace(/\s+/g, ' ')
}

export function catalogKindLabel(candidate: Pick<CatalogSearchCandidate, 'type' | 'animeFormat'>) {
  if (candidate.type !== 'Anime') return candidate.type
  switch (candidate.animeFormat) {
    case 'film': return 'Anime movie'
    case 'series': return 'Anime TV series'
    case 'season': return 'Anime season'
    default: return 'Anime'
  }
}

export function getOwnedCatalogItem(candidate: CatalogSearchCandidate, items: CatalogOwnedItem[]) {
  if (candidate.provider === 'Local' || candidate.provider === 'Wikidata') {
    const identity=parseIndependentWork(candidate.id,candidate.type)
    if (!identity) return null
    const ownWork = items.find(item => item.type === identity.mediaType && item.workIdentity &&
      independentWorkKey(item.workIdentity) === independentWorkKey(identity))
    if (ownWork) return ownWork
    const alias = parseIndependentWork(candidate.verifiedWorkAlias, candidate.type)
    if (alias && alias.source !== identity.source) {
      const ownedAlias = items.find(item => item.type === alias.mediaType && item.workIdentity &&
        independentWorkKey(item.workIdentity) === independentWorkKey(alias))
      if (ownedAlias) return ownedAlias
    }
    const reference = catalogTmdbIdentity(candidate)
    if (!reference) return null
    return items.find(item => item.type === identity.mediaType && item.externalSource?.toLowerCase() === 'tmdb' &&
      (item.externalId === reference || item.externalId === reference.split(':').at(-1))) ?? null
  }
  const sameTypeItems = items.filter((item) => item.type === candidate.type ||
      (['Manga', 'Manhwa', 'Manhua'].includes(item.type) && ['Manga', 'Manhwa', 'Manhua'].includes(candidate.type))
  )
  const sameProvider = (item: CatalogOwnedItem) => item.externalSource?.toLowerCase() === candidate.provider.toLowerCase()
  const candidateId = candidate.id.split(':').at(-1)
  const exactMatch = sameTypeItems.find((item) => sameProvider(item) && item.externalId &&
    (item.externalId === candidateId || item.externalId === candidate.id))
  if (exactMatch) return exactMatch
  if (candidate.provider === 'TMDB') return null

  return sameTypeItems.find((item) => {
    // A title is not a cross-provider ID bridge. Keep the legacy title fallback
    // only for manual records; a known identity needs a verified exact match.
    if (item.externalSource && item.externalId) return false
    return comparableTitle(item.title) === comparableTitle(candidate.title)
  }) ?? null
}

function catalogTmdbIdentity(candidate: CatalogSearchCandidate) {
  const mediaType = candidate.type === 'Movie' ? 'movie' : candidate.type === 'TV Series' ? 'tv' : null
  if (!mediaType || candidate.subtitle === 'season' || candidate.subtitle === 'edition') return null
  const reference = candidate.provider === 'TMDB' ? candidate.id
    : candidate.provider === 'Local' ? candidate.verifiedTmdbId : undefined
  if (!reference?.startsWith(`tmdb:${mediaType}:`)) return null
  const id = parseProviderMediaId(reference, 'tmdb', mediaType)
  return id === null ? null : `tmdb:${mediaType}:${id}`
}

export function mergeCatalogPages(current: CatalogSearchCandidate[], incoming: CatalogSearchCandidate[]) {
  const merged = new Map<string, CatalogSearchCandidate>()
  for (const item of [...current, ...incoming]) {
    const key = catalogTmdbIdentity(item) ?? item.id
    const previous = merged.get(key)
    if (!previous || previous.provider === item.provider) {
      merged.set(key, item)
      continue
    }
    const local = item.provider === 'Local' ? item : previous
    const tmdb = item.provider === 'TMDB' ? item : previous
    if (local.provider !== 'Local' || tmdb.provider !== 'TMDB') {
      merged.set(key, item)
      continue
    }
    merged.set(key, {
      ...local, year: local.year ?? tmdb.year, tmdb: local.tmdb ?? tmdb.tmdb,
      ...(!local.imageUrl && tmdb.imageUrl ? { imageUrl: tmdb.imageUrl, artworkSource: 'TMDB' as const } : {}),
    })
  }
  return [...merged.values()]
}

export function selectBookEdition(work: CatalogSearchCandidate, edition: BookEdition): CatalogSearchCandidate {
  return {
    ...work, book: undefined, bookEdition: edition, id: edition.id, title: edition.title,
    imageUrl: edition.coverUrl, year: edition.publicationDate?.slice(0, 4) ?? null,
    totalProgress: edition.pageCount === null ? '' : String(edition.pageCount),
  }
}

export function catalogCandidateToInput(candidate: CatalogSearchCandidate, notes = ''): MediaItemInput {
  const previewOnly = candidate.provider === 'TMDB' || Boolean(candidate.book || candidate.bookEdition)
  return {
    completedAt: '', externalRatingLabel: previewOnly ? '' : candidate.externalRatingLabel ?? '',
    externalRatingValue: !previewOnly && typeof candidate.externalRatingValue === 'number' ? String(candidate.externalRatingValue) : '',
    favorite: false, genres: previewOnly ? '' : candidate.genres, imageUrl: (previewOnly || candidate.artworkSource === 'TMDB') ? '' : candidate.imageUrl, notes,
    progress: '', rating: '', startedAt: '', status: candidate.status, title: candidate.title,
    totalProgress: candidate.type === 'Anime' && candidate.animeFormat === 'film' ? '1' : candidate.totalProgress, type: candidate.type,
  }
}
