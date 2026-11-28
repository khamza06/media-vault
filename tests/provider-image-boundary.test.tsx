// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
const image = vi.hoisted(() => vi.fn())
vi.mock('next/image', () => ({ default: (props: unknown) => { image(props); return null } }))
import { SafeMediaImage, SafeMediaImg } from '../components/SafeMediaImage'

afterEach(() => { cleanup(); image.mockClear() })

describe('browser image boundary', () => {
  it.each(['https://image.tmdb.org/t/p/w500/cover.svg', 'https://covers.openlibrary.org/b/id/1-L.jpg', 'https://s4.anilist.co/file/cover.jpg', 'https://cdn.myanimelist.net/cover.jpg', 'https://shikimori.one/cover.jpg', 'https://media.kitsu.io/cover.jpg', 'https://unknown.example.org/cover.jpg'])('renders no browser or optimizer image for %s', src => {
    const { container } = render(<><SafeMediaImg metadataUsage="provider-preview" src={src} alt="Cover" /><SafeMediaImage metadataUsage="provider-preview" src={src} alt="Cover" width={20} height={30} /></>)
    expect(container.querySelector('img')).toBeNull()
    expect(image).not.toHaveBeenCalled()
  })

  it('renders the Inception fixture as a direct, referrer-free TMDB preview', () => {
    const src = 'https://image.tmdb.org/t/p/w342/inception-fixture.jpg'
    const { container } = render(<><SafeMediaImg metadataUsage="provider-preview" src={src} alt="Inception" /><SafeMediaImage metadataUsage="provider-preview" src={src} alt="Inception" width={20} height={30} /></>)
    expect(container.querySelector('img')?.getAttribute('src')).toBe(src)
    expect(container.querySelector('img')?.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(image.mock.calls[0][0]).toMatchObject({ src, unoptimized: true })
  })

  it.each(['https://image.tmdb.org/t/p/w500/legacy.jpg', 'https://covers.openlibrary.org/b/id/1-L.jpg', '/_next/image?url=https://image.tmdb.org/t/p/w500/legacy.jpg'])('hides legacy URL %s despite a transport-allowlisted origin', src => {
    const { container } = render(<><SafeMediaImg src={src} alt="Cover" /><SafeMediaImage src={src} alt="Cover" width={20} height={30} /></>)
    expect(container.querySelector('img')).toBeNull()
    expect(image).not.toHaveBeenCalled()
  })

  it('does not let srcset or overrideSrc bypass the allowed src', () => {
    const src = '/images/manual-placeholder.png'
    const denied = 'https://s4.anilist.co/cover.jpg'
    const { container } = render(<><SafeMediaImg metadataUsage="provider-preview" src={src} srcSet={`${denied} 2x`} alt="Cover" /><SafeMediaImage metadataUsage="provider-preview" src={src} overrideSrc={denied} width={20} height={30} alt="Cover" /></>)
    expect(container.querySelector('img')?.getAttribute('src')).toBe(src)
    expect(container.querySelector('img')?.hasAttribute('srcset')).toBe(false)
    expect(image.mock.calls[0][0]).toMatchObject({ src, overrideSrc: undefined })
  })
})
