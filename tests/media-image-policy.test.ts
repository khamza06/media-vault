import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAllowedMediaImageUrl } from '../lib/media-image-policy'

afterEach(() => vi.unstubAllEnvs())

describe('media image URL policy', () => {
  it('admits only canonical TMDB preview assets and denies Open Library', () => {
    expect(getAllowedMediaImageUrl('https://image.tmdb.org/t/p/w500/poster.jpg')).toBe('https://image.tmdb.org/t/p/w500/poster.jpg')
    expect(getAllowedMediaImageUrl('https://covers.openlibrary.org/b/id/123-L.jpg')).toBeNull()
    for (const url of [
      'http://image.tmdb.org/t/p/w500/a.jpg',
      'https://image.tmdb.org.evil.test/t/p/w500/a.jpg',
      'https://image.tmdb.org/other/a.jpg',
      'https://image.tmdb.org/t/p/w500/../w500/a.jpg',
      'https://image.tmdb.org/t/p/w500/a.jpg?x=1',
      'https://image.tmdb.org/t/p/w500/a.svg',
      'https://image.tmdb.org/t/p/w500/%2fa.jpg',
      'https://covers.openlibrary.org.evil.test/b/id/1.jpg',
      'https://covers.openlibrary.org/other/1.jpg',
      'https://anilist.co/image.jpg',
      'https://myanimelist.net/image.jpg',
      'https://shikimori.one/image.jpg',
      'https://kitsu.io/image.jpg',
    ]) expect(getAllowedMediaImageUrl(url)).toBeNull()
  })

  it('allows only public cover objects from the configured Supabase origin', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co')
    expect(getAllowedMediaImageUrl('https://project.supabase.co/storage/v1/object/public/media-covers/user/cover.webp'))
      .toBe('https://project.supabase.co/storage/v1/object/public/media-covers/user/cover.webp')
    for (const url of [
      'https://other.supabase.co/storage/v1/object/public/media-covers/user/cover.webp',
      'https://project.supabase.co/storage/v1/object/public/other/cover.webp',
      'https://project.supabase.co.evil.test/storage/v1/object/public/media-covers/cover.webp',
    ]) expect(getAllowedMediaImageUrl(url)).toBeNull()
  })

  it('matches a configured local HTTP Supabase origin including its port', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321')
    expect(getAllowedMediaImageUrl('http://127.0.0.1:54321/storage/v1/object/public/media-covers/cover.png'))
      .toBe('http://127.0.0.1:54321/storage/v1/object/public/media-covers/cover.png')
    expect(getAllowedMediaImageUrl('http://127.0.0.1:54322/storage/v1/object/public/media-covers/cover.png')).toBeNull()
  })

  it('allows same-origin paths and blob previews, while rejecting other remote URL forms', () => {
    expect(getAllowedMediaImageUrl('/images/placeholder.svg')).toBe('/images/placeholder.svg')
    expect(getAllowedMediaImageUrl('blob:http://localhost/preview-id')).toBe('blob:http://localhost/preview-id')
    for (const url of ['//image.tmdb.org/t/p/a.jpg', 'javascript:alert(1)', 'data:image/png,abc', 'not a URL']) {
      expect(getAllowedMediaImageUrl(url)).toBeNull()
    }
  })
})
