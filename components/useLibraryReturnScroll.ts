'use client'

import { useLayoutEffect } from 'react'

let pending: { href: string; top: number } | null = null

export function rememberLibraryReturnScroll(href: string) {
  if (!/^\/(?:library(?:\?|$)|shelves\/[a-z-]+(?:\?|$))/.test(href)) return
  pending = { href, top: window.scrollY }
}

export function useLibraryReturnScroll(href: string) {
  useLayoutEffect(() => {
    const position = pending
    if (!position || position.href !== href) return
    // Wait for the route and the existing density preference to be painted.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (pending !== position) return
        window.scrollTo({ top: position.top, behavior: 'instant' })
        pending = null
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [href])
}
