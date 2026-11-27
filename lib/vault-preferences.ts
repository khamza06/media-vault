import { parseSavedLibraryViews, type SavedLibraryView } from './saved-library-views'

export const vaultViewModes = ['comfortable', 'compact', 'table'] as const
export type VaultViewMode = (typeof vaultViewModes)[number]
export type VaultPreferences = { view: VaultViewMode; savedViews: SavedLibraryView[] }
type StoredVaultPreferences = Omit<VaultPreferences, 'view'> & { view?: VaultViewMode }

export function parseVaultViewMode(raw: string | null): VaultViewMode {
  return parseVaultPreferences(raw).view
}

export function parseVaultPreferences(raw: string | null): VaultPreferences {
  const { view, savedViews } = readVaultPreferences(raw)
  return { view: view ?? 'comfortable', savedViews }
}

export function readVaultPreferences(raw: string | null): StoredVaultPreferences {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null
    if (value && typeof value === 'object') {
      return {
        view: 'view' in value && vaultViewModes.includes(value.view as VaultViewMode) ? value.view as VaultViewMode : undefined,
        savedViews: 'savedViews' in value ? parseSavedLibraryViews(value.savedViews) : [],
      }
    }
  } catch {}
  return { savedViews: [] }
}

export function vaultPreferencesKey(userId: string) {
  return `media-vault-preferences:v1:${userId}`
}
