import { describe, expect, it } from 'vitest'
import { rankLibraryRecommendations } from '../lib/catalog-recommendations'
import type { CatalogSearchCandidate } from '../lib/catalog-types'

function movie(id: number, genres: string): CatalogSearchCandidate {
  return {
    id: `tmdb:movie:${id}`, genres, provider: 'TMDB', type: 'Movie', title: 'Fixture',
    description: '', imageUrl: '', year: null, subtitle: null, score: 0, status: 'Planning', totalProgress: '',
  }
}

describe('library recommendation ranking', () => {
  it('removes known saved works and ranks public results by local preferences', () => {
    const popular = [movie(1, 'Action'), movie(2, 'Drama'), movie(3, 'action, Action')]
    expect(rankLibraryRecommendations(popular, [
      { external_source: 'tmdb', external_id: '1', genres: ['ACTION'], status: 'Completed', favorite: true },
      { genres: ['Drama'], status: 'Dropped', rating: 10 },
      { genres: ['Drama'], status: 'Planning', favorite: true },
    ], 'movie').map(item => item.id)).toEqual(['tmdb:movie:3', 'tmdb:movie:2'])
    expect(popular.map(item => item.id)).toEqual(['tmdb:movie:1', 'tmdb:movie:2', 'tmdb:movie:3'])
  })

  it('uses the already-fetched public taxonomy for a liked work with no stored genres', () => {
    const popular = [movie(1, 'Action'), movie(2, 'Drama'), movie(3, 'Action')]
    expect(rankLibraryRecommendations(popular, [
      { external_source: 'tmdb', external_id: '1', status: 'Watching', rating: 8 },
    ], 'movie')).toEqual([popular[2], popular[1]])
  })

  it('falls back to feed order and rejects candidates from the wrong media namespace', () => {
    const popular = [movie(1, 'Drama'), { ...movie(2, 'Action'), id: 'tmdb:tv:2' }, movie(3, 'Action')]
    expect(rankLibraryRecommendations(popular, [], 'movie')).toEqual([popular[0], popular[2]])
  })
})
