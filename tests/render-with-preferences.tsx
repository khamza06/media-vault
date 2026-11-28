import { render as baseRender, type RenderOptions } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MetadataPreferencesProvider } from '../components/MetadataPreferencesProvider'

/** Render tests with the metadata preference context used by the app. */
export function render(node: ReactNode, options?: RenderOptions) {
  return baseRender(node, { wrapper: ({ children }) => <MetadataPreferencesProvider>{children}</MetadataPreferencesProvider>, ...options })
}
