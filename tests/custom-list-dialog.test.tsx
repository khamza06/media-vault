// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createListAction: vi.fn(),
  deleteListAction: vi.fn(),
  updateListAction: vi.fn(),
  updateListSharingAction: vi.fn(),
  addItemsToListAction: vi.fn(),
  removeItemFromListAction: vi.fn(),
  showToast: vi.fn(),
  refresh: vi.fn(),
}))
vi.mock('../app/actions/lists', () => mocks)
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }))

import { render } from './render-with-preferences'
import CustomListsManager from '../components/lists/CustomListsManager'

const list = { id: 'list', name: 'Favorites', description: 'Original description', isPublic: false, slug: null, itemCount: 0, createdAt: null, updatedAt: null }
let view: ReturnType<typeof render>

function editor() { return within(screen.getByRole('dialog', { name: 'Edit list' })) }

function openEditor() {
  const trigger = screen.getByRole('button', { name: 'Edit Favorites' })
  trigger.focus()
  fireEvent.click(trigger)
  return trigger
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({ 0: {} as DOMRect, length: 1, item: () => ({} as DOMRect), [Symbol.iterator]: function* () { yield {} as DOMRect } } as DOMRectList)
  view = render(<CustomListsManager lists={[list]} profile={null} sharingReady />)
  mocks.updateListAction.mockResolvedValue({ success: false, error: 'Try again' })
  mocks.createListAction.mockResolvedValue({ success: true })
  mocks.deleteListAction.mockResolvedValue({ success: true })
  mocks.updateListSharingAction.mockResolvedValue({ success: false })
  mocks.addItemsToListAction.mockResolvedValue({ success: true })
  mocks.removeItemFromListAction.mockResolvedValue({ success: true })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('custom list editor dialog focus and actions', () => {
  it('closes on Escape and restores focus to its opener', async () => {
    const trigger = openEditor()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Edit list' })))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Edit list' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('wraps Tab in both directions and skips disabled Save when the name is blank', async () => {
    openEditor()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Edit list' })))
    const content = screen.getByRole('dialog', { name: 'Edit list' })
    // This JSDOM selector engine groups mixed :disabled selectors instead of
    // returning document order. Match the browser's querySelectorAll semantics.
    const query = content.querySelectorAll.bind(content)
    vi.spyOn(content, 'querySelectorAll').mockImplementation(((selector: string) => {
      const nodes = [...query(selector)].sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
      return Object.assign(nodes, { item: (index: number) => nodes[index] ?? null })
    }) as unknown as typeof content.querySelectorAll)
    const dialog = editor()
    const name = dialog.getByRole('textbox', { name: 'Name' })
    const cancel = dialog.getByRole('button', { name: 'Cancel' })
    const save = dialog.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement
    fireEvent.change(name, { target: { value: '   ' } })
    expect(save.disabled).toBe(true)

    name.focus()
    const shiftTab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    window.dispatchEvent(shiftTab)
    expect(shiftTab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(cancel)
    fireEvent.keyDown(window, { key: 'Tab' })
    expect(document.activeElement).toBe(name)
    cancel.focus()
    fireEvent.keyDown(window, { key: 'Tab' })
    expect(document.activeElement).toBe(name)
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Edit list' })).toBeTruthy())
  })

  it('keeps typing focus through input changes and parent rerenders', async () => {
    openEditor()
    const name = editor().getByRole('textbox', { name: 'Name' })
    name.focus()
    fireEvent.change(name, { target: { value: 'Edited name' } })
    expect(document.activeElement).toBe(name)
    view.rerender(<CustomListsManager lists={[{ ...list, updatedAt: '2026-01-01' }]} profile={null} sharingReady />)
    expect(document.activeElement).toBe(name)
    expect((name as HTMLInputElement).value).toBe('Edited name')
  })

  it('ignores Escape and Cancel while save is pending, then keeps the draft after an error', async () => {
    let resolve: (result: { success: boolean; error: string }) => void = () => {}
    mocks.updateListAction.mockReturnValue(new Promise((done) => { resolve = done }))
    openEditor()
    const name = editor().getByRole('textbox', { name: 'Name' })
    fireEvent.change(name, { target: { value: 'Draft name' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect((screen.getByRole('button', { name: 'Saving...' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('dialog', { name: 'Edit list' })).toBeTruthy()
    resolve({ success: false, error: 'Try again' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' }).hasAttribute('disabled')).toBe(false))
    expect((editor().getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('Draft name')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
  })

  it('preserves successful save and ordinary cancel behavior', async () => {
    mocks.updateListAction.mockResolvedValue({ success: true })
    openEditor()
    fireEvent.change(editor().getByRole('textbox', { name: 'Name' }), { target: { value: 'Renamed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit list' })).toBeNull())
    expect(screen.getByText('Renamed')).toBeTruthy()
    expect(mocks.updateListAction).toHaveBeenCalledWith('list', { description: 'Original description', name: 'Renamed' })

    const renamedTrigger = screen.getByRole('button', { name: 'Edit Renamed' })
    renamedTrigger.focus()
    fireEvent.click(renamedTrigger)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Edit list' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(renamedTrigger))
    expect(mocks.updateListAction).toHaveBeenCalledTimes(1)
  })
})
