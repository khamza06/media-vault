// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const effects = vi.hoisted(() => ({ change: vi.fn(), refresh: vi.fn(), locale: 'en' as 'en' | 'ru' }))
vi.mock('../app/actions/items', () => ({ quickUpdateItemAction: effects.change }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: effects.refresh }) }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ showToast() {} }) }))
import ItemQuickEditPanel from '../components/ItemQuickEditPanel'
import MediaProgressBar from '../components/ui/MediaProgressBar'
import { toMediaItem } from '../lib/media'
import { t, type MessageKey } from '../lib/i18n'

vi.mock('../components/LocaleProvider', () => ({ useLocale: () => ({ locale: effects.locale, t: (key: MessageKey, vars?: Record<string, string | number>) => t(effects.locale, key, vars) }) }))
afterEach(cleanup)
beforeEach(() => { effects.locale = 'en'; effects.change.mockReset(); effects.refresh.mockReset(); effects.change.mockResolvedValue({ success:true }) })

describe('V1.3 volume progress UI', () => {
  it('announces chapter and volume progress accessibly without claiming a volume percentage', () => {
    const item = toMediaItem({ id: 'manga', title: 'Fixture manga', type: 'Manga', status: 'Reading', progress: 12, total_progress: 24, volume_progress: 3 })
    render(<MediaProgressBar item={item} />)
    const bar = screen.getByRole('progressbar', { name: 'Progress for Fixture manga' })
    expect(bar.getAttribute('aria-valuenow')).toBe('12')
    expect(bar.getAttribute('aria-valuetext')).toContain('vol. 3')
  })

  it('renders no percentage bar when the total is unknown', () => {
    const item = toMediaItem({ id: 'manga', title: 'Fixture manga', type: 'Manga', status: 'Reading', progress: 12, total_progress: null, volume_progress: 3 })
    const { container } = render(<MediaProgressBar item={item} />)
    expect(container.querySelector('[role="progressbar"]')).toBeNull()
  })
})

const manga = () => toMediaItem({ id:'synthetic-manga',title:'Synthetic Manga',type:'Manga',status:'Reading',progress:12,total_progress:100,volume_progress:2,notes:'synthetic unchanged marker' })
it('saves volume with Enter without dispatching chapter or notes updates', async () => {
  render(<ItemQuickEditPanel item={manga()} />)
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Volumes read' }), { target: { value:'3' } })
  fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Volumes read' }), { key:'Enter' })
  await waitFor(() => expect(effects.change).toHaveBeenCalledExactlyOnceWith('synthetic-manga', { volumeProgress:3 }))
  expect((screen.getByRole('spinbutton', { name:'Current Chapter' }) as HTMLInputElement).value).toBe('12')
  expect(screen.getByText('synthetic unchanged marker', {exact:true})).toBeTruthy()
})
it('rolls back a rejected volume step and retains the chapter counter', async () => {
  effects.change.mockResolvedValue({ success:false,error:'Synthetic rejection' })
  render(<ItemQuickEditPanel item={manga()} />)
  fireEvent.click(screen.getByRole('button', { name:'Increase volumes read' }))
  await waitFor(() => expect((screen.getByRole('spinbutton', { name:'Volumes read' }) as HTMLInputElement).value).toBe('2'))
  expect(effects.change).toHaveBeenCalledExactlyOnceWith('synthetic-manga', { volumeProgress:3 })
  expect((screen.getByRole('spinbutton', { name:'Current Chapter' }) as HTMLInputElement).value).toBe('12')
})
it.each(['Manga', 'Manhwa', 'Manhua'])('moves Planning %s to Reading after chapter progress is saved', async type => {
  const plannedManga = toMediaItem({ id:'planned-manga',title:'Planned manga',type,status:'Planning',progress:0,total_progress:100 })
  render(<ItemQuickEditPanel item={plannedManga} />)
  fireEvent.click(screen.getByRole('button', { name:'+1' }))
  await waitFor(() => expect(effects.change).toHaveBeenCalledExactlyOnceWith('planned-manga', { progress:1 }))
  await waitFor(() => expect(screen.getByRole('combobox', { name:'Status' }).textContent).toContain('Reading'))
})
it('uses one-unit completion only for the explicitly identified Anime film', async () => {
  const film = toMediaItem({id:'synthetic-film',title:'Synthetic film',type:'Anime',status:'Planning',progress:0,total_progress:1})
  render(<ItemQuickEditPanel item={film} animeFormat="film" />)
  fireEvent.click(screen.getByRole('button', { name:'Mark watched' }))
  await waitFor(() => expect(effects.change).toHaveBeenCalledExactlyOnceWith('synthetic-film', {status:'Completed',progress:1}))
})
it('announces localized chapter and volume counts in Russian', () => {
  effects.locale='ru'
  render(<MediaProgressBar item={manga()} />)
  expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('гл. 12 / 100 · т. 2')
})
