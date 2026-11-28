'use client'

import { useEffect, useEffectEvent, type RefObject } from 'react'

// Shared lifecycle for existing modal layouts: contain keyboard focus, lock page
// scrolling, and return to the opener without resetting focus on form rerenders.
export function useModalFocus(
  contentRef: RefObject<HTMLElement | null>,
  isOpen: boolean,
  onClose: () => void,
) {
  const close = useEffectEvent(onClose)
  useEffect(() => {
    if (!isOpen) return
    const previousFocus = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const frame = window.requestAnimationFrame(() => contentRef.current?.focus())

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) close()
      if (event.key === 'Tab' && contentRef.current) {
        const focusable = [...contentRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')]
          .filter(element => element.getClientRects().length > 0)
        const first = focusable[0], last = focusable.at(-1)
        if (!first) { event.preventDefault(); contentRef.current.focus(); return }
        if (event.shiftKey && (document.activeElement === first || document.activeElement === contentRef.current)) {
          event.preventDefault(); last?.focus()
        } else if (!event.shiftKey && (document.activeElement === last || !contentRef.current.contains(document.activeElement))) {
          event.preventDefault(); first.focus()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.cancelAnimationFrame(frame)
      document.body.style.overflow = overflow
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [contentRef, isOpen])
}
