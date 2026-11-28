import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { getDiscoverRecommendations, getUpcomingEpisodes } from '../lib/home-signals'
import { toMediaItem } from '../lib/media'
const item = toMediaItem({ id: 'synthetic', title: 'Fixture', type: 'Anime', status: 'Watching', rating: 9 })
afterEach(() => vi.unstubAllGlobals())
describe('optional dashboard providers', () => {
  it('returns no recommendations or schedule entries without scheduling provider requests', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    await expect(getDiscoverRecommendations([item])).resolves.toEqual([])
    await expect(getUpcomingEpisodes([item])).resolves.toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
  })
})
