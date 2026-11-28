import type { CatalogSearchCandidate } from './catalog-types'
import { parseProviderMediaId } from './provider-ids'

export type LibraryPreference = {
  external_source?: string | null
  external_id?: string | null
  genres?: string[] | null
  status: string
  rating?: number | null
  favorite?: boolean | null
}

function genreKeys(genres: string[]) {
  return new Set(genres.map(genre => genre.normalize('NFKC').trim().toLowerCase()).filter(Boolean))
}

export function rankLibraryRecommendations(
  candidates: CatalogSearchCandidate[],
  library: LibraryPreference[],
  mediaType: 'movie' | 'tv',
) {
  const saved = new Set<number>()
  const genreWeights = new Map<string, number>()
  const publicGenres = new Map<number, string[]>()
  for (const candidate of candidates) {
    if (candidate.provider !== 'TMDB') continue
    const id = parseProviderMediaId(candidate.id, 'tmdb', mediaType)
    if (id !== null) publicGenres.set(id, candidate.genres.split(','))
  }

  for (const item of library) {
    const id = item.external_source === 'tmdb' ? parseProviderMediaId(item.external_id, 'tmdb', mediaType) : null
    if (id !== null) saved.add(id)
    if (item.status === 'Dropped' || item.status === 'Planning') continue
    const weight = item.favorite ? 3 : (item.rating ?? 0) >= 7 ? 2 : 1
    // Reuse genres already fetched in the public feed when the owner chose not to save any.
    const knownGenres = item.genres?.length ? item.genres : id !== null ? publicGenres.get(id) : undefined
    for (const genre of genreKeys(knownGenres ?? [])) {
      genreWeights.set(genre, (genreWeights.get(genre) ?? 0) + weight)
    }
  }

  return candidates
    .filter(candidate => {
      const id = parseProviderMediaId(candidate.id, 'tmdb', mediaType)
      return candidate.provider === 'TMDB' && id !== null && !saved.has(id)
    })
    .map(candidate => ({
      candidate,
      score: [...genreKeys(candidate.genres.split(','))]
        .reduce((score, genre) => score + (genreWeights.get(genre) ?? 0), 0),
    }))
    .sort((left, right) => right.score - left.score)
    .map(({ candidate }) => candidate)
}
