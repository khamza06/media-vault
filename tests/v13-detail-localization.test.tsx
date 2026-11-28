// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { cloneElement, isValidElement, type ReactNode } from 'react'
import type { MediaItem } from '../lib/media'

const fixture = vi.hoisted(() => ({ locale: 'en' as 'en' | 'ru', ownerItem: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('../lib/i18n-server', () => ({ getRequestLocale: async () => fixture.locale }))
vi.mock('../lib/data/items', () => ({ getItemById: async () => ({ error: null, data: {
  id: 'synthetic-manga', user_id: 'synthetic-owner', title: 'Synthetic title', type: 'Manga',
  status: 'Reading', progress: 12, volume_progress: 2, total_progress: 100, notes: 'Synthetic unchanged note',
  rating: 8, favorite: false, genres: [], created_at: '2020-01-01T00:00:00Z',
} }) }))
vi.mock('../lib/data/lists', () => ({ getCustomLists: async () => ({ lists: [], schemaReady: true }) }))
vi.mock('../lib/catalog-anime-identity', () => ({ getOwnedAnimeFormat: vi.fn() }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('Unexpected notFound') } }))
vi.mock('next/link', () => ({ default: ({ children }: { children: ReactNode }) => <span>{children}</span> }))
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('../components/CoverPlaceholder', () => ({ default: () => null }))
vi.mock('../components/DeleteItemButton', () => ({ default: () => null }))
vi.mock('../components/FavoriteToggleButton', () => ({ default: () => null }))
vi.mock('../components/ItemProviderPanel', () => ({ default: () => null }))
vi.mock('../components/lists/AddToListButton', () => ({ default: () => null }))
vi.mock('../components/ItemQuickEditPanel', () => ({ default: ({ item }: { item: MediaItem }) => { fixture.ownerItem(item); return null } }))

import Page, { generateMetadata } from '../app/items/[id]/page'
const props = () => ({ params: Promise.resolve({ id: 'synthetic-manga' }), searchParams: Promise.resolve({}) })
afterEach(() => { cleanup(); vi.clearAllMocks() })

// JSDOM is not an RSC renderer. Resolve nested async server components before
// handing their actual returned markup to React DOM; leave client mocks intact.
async function resolveServerChildren(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolveServerChildren))
  if (!isValidElement<{ children?: ReactNode }>(node)) return node
  if (typeof node.type === 'function' && node.type.constructor.name === 'AsyncFunction') {
    return resolveServerChildren(await (node.type as (props: unknown) => Promise<ReactNode>)(node.props))
  }
  return cloneElement(node, {}, await resolveServerChildren(node.props.children))
}

it.each([
  ['en', 'Reading', 'Manga'], ['ru', 'Читаю', 'Манга'],
] as const)('localizes %s badges and snapshot without changing owner values', async (locale, status, type) => {
  fixture.locale = locale
  render(await resolveServerChildren(await Page(props())))
  expect(screen.getAllByText(status, { exact: true })).toHaveLength(2)
  expect(screen.getAllByText(type, { exact: true })).toHaveLength(2)
  expect(fixture.ownerItem).toHaveBeenCalledWith(expect.objectContaining({ type: 'Manga', status: 'Reading', notes: 'Synthetic unchanged note', progress: 12, volumeProgress: 2 }))
})

it.each([['en', 'Reading', 'Manga'], ['ru', 'Читаю', 'Манга']] as const)('localizes %s metadata parameters', async (locale, status, type) => {
  fixture.locale = locale
  const metadata = await generateMetadata(props())
  expect(metadata.description).toContain(status)
  expect(metadata.description).toContain(type)
})
