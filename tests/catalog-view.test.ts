import { describe, expect, it } from 'vitest'

import type { CatalogSearchCandidate } from '../lib/catalog-types'
import { catalogCandidateToInput, getOwnedCatalogItem, mergeCatalogPages } from '../lib/catalog-view'

const candidate: CatalogSearchCandidate = { id: 'anilist:20', provider: 'AniList', title: 'Fixture', type: 'Anime', status: 'Planning', genres: 'Action', imageUrl: '', description: 'Provider synopsis, not personal notes', externalRatingLabel: 'AniList', externalRatingValue: 8.3, score: 1, subtitle: null, totalProgress: '12', year: '2002' }

describe('catalog UI data', () => {
  it('does not conflate local editions or adaptations with same-title personal rows', () => {
    expect(getOwnedCatalogItem({ ...candidate, provider: 'Local' }, [{ id: 'owned', title: candidate.title, type: candidate.type, externalSource: null, externalId: null }])).toBeNull()
  })
  it('keeps provider synopsis separate from personal notes', () => {
    expect(catalogCandidateToInput(candidate).notes).toBe('')
    expect(catalogCandidateToInput(candidate, '  **Draft notes**\n').notes).toBe('  **Draft notes**\n')
    expect(catalogCandidateToInput(candidate).externalRatingValue).toBe('8.3')
  })
  it('keeps TMDB artwork, genre, rating and synopsis in preview while preserving private notes', () => {
    const tmdb = { ...candidate, provider: 'TMDB' as const, imageUrl: 'https://image.tmdb.org/t/p/w342/inception-fixture.jpg' }
    expect(catalogCandidateToInput(tmdb, 'My notes')).toMatchObject({
      title: tmdb.title, imageUrl: '', externalRatingLabel: '', externalRatingValue: '', genres: '', notes: 'My notes',
    })
  })
  it('does not copy a TMDB preview poster into the draft for a verified Local match', () => {
    expect(catalogCandidateToInput({
      ...candidate, provider: 'Local', artworkSource: 'TMDB',
      imageUrl: 'https://image.tmdb.org/t/p/w342/inception-fixture.jpg',
    }).imageUrl).toBe('')
  })
  it('does not merge different works solely because their titles match', () => {
    const remake = { ...candidate, id: 'anilist:99', year: '2020' }
    expect(mergeCatalogPages([candidate], [candidate, remake])).toHaveLength(2)
  })
  it('merges a verified Local work and the matching TMDB film regardless of page order', () => {
    const local = { ...candidate, type: 'Movie', provider: 'Local' as const, id: 'local:00000000-0000-4000-8000-000000000001', verifiedTmdbId: 'tmdb:movie:27205' }
    const movie = { ...local, provider: 'TMDB' as const, id: 'tmdb:movie:27205', imageUrl: 'https://image.tmdb.org/t/p/w500/inception.jpg' }
    const remake = { ...movie, id: 'tmdb:movie:25' }
    const expected = { id: local.id, provider: 'Local', imageUrl: movie.imageUrl, artworkSource: 'TMDB' }
    for (const [first, second] of [[local, movie], [movie, local]]) {
      expect(mergeCatalogPages([first], [second, remake])).toMatchObject([expected, { id: remake.id }])
    }
    const owned = [{ id: 'owned', title: 'Inception', type: 'Movie', externalSource: 'tmdb', externalId: '27205' }]
    expect(getOwnedCatalogItem(local, owned)?.id).toBe('owned')
  })
  it('keeps seasons, editions and different media namespaces separate', () => {
    const series = { ...candidate, type: 'TV Series', provider: 'TMDB' as const, id: 'tmdb:tv:42' }
    const season = { ...series, provider: 'Local' as const, id: 'local:00000000-0000-4000-8000-000000000001', subtitle: 'season', verifiedTmdbId: series.id }
    const edition = { ...season, id: 'local:00000000-0000-4000-8000-000000000002', subtitle: 'edition' }
    const movie = { ...series, id: 'tmdb:movie:42', type: 'Movie' }
    expect(mergeCatalogPages([series], [season, edition, movie])).toEqual([series, season, edition, movie])
  })
  it('does not attribute a manual same-title item to a TMDB remake', () => {
    const movie = { ...candidate, type: 'Movie', provider: 'TMDB' as const, id: 'tmdb:movie:27205' }
    expect(getOwnedCatalogItem(movie, [{ id: 'manual', type: 'Movie', title: movie.title, externalSource: null, externalId: null }])).toBeNull()
  })
  it('does not mutate either page while merging duplicate IDs', () => {
    const first = [candidate]
    const next = [{ ...candidate, id: 'anilist:21' }]
    expect(mergeCatalogPages(first, next)).toHaveLength(2)
    expect(first).toHaveLength(1)
    expect(next).toHaveLength(1)
  })
  it('finds a renamed owned item by provider ID', () => {
    expect(getOwnedCatalogItem(candidate, [{ id: 'owned', title: 'Renamed title', type: 'Anime', externalSource: 'anilist', externalId: '20' }])?.id).toBe('owned')
  })
  it('does not mark a same-title remake with a different known provider ID as owned', () => {
    expect(getOwnedCatalogItem(candidate, [{ id: 'remake', title: candidate.title, type: 'Anime', externalSource: 'anilist', externalId: '99' }])).toBeNull()
  })
  it('prefers an exact provider ID over an earlier manual title match', () => {
    const manual = { id: 'manual', title: candidate.title, type: 'Anime', externalSource: null, externalId: null }
    const exact = { ...manual, id: 'exact', title: 'Renamed', externalSource: 'anilist', externalId: candidate.id }
    expect(getOwnedCatalogItem(candidate, [manual, exact])?.id).toBe('exact')
  })
  it('keeps manga-family title checks compatible while not mixing anime and manga', () => {
    const owned = [{ id: 'owned', title: ' Fixture ', type: 'Manhwa', externalSource: null, externalId: null }]
    expect(getOwnedCatalogItem({ ...candidate, type: 'Manga' }, owned)?.id).toBe('owned')
    expect(getOwnedCatalogItem(candidate, owned)).toBeNull()
  })
})
