'use client'
import type { ReactNode } from 'react'
import type { MetadataLanguage } from '../lib/metadata-language'
import { LocaleProvider, useLocale } from './LocaleProvider'

// Compatibility adapter: one persisted preference owner, without resetting UI locale.
export function MetadataPreferencesProvider({ children, metadataLanguage = 'en' }: { children: ReactNode; metadataLanguage?: MetadataLanguage }) { return <LocaleProvider locale="en" metadataLanguage={metadataLanguage}>{children}</LocaleProvider> }
export default MetadataPreferencesProvider
export function useMetadataPreferences() {
  const { metadataLanguage = 'en', setMetadataLanguage, isChangingLocale, localeError } = useLocale()
  return { metadataLanguage, setMetadataLanguage, isSaving: isChangingLocale, error: localeError }
}
