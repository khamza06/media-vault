import { mediaTypes, type MediaType } from './media'
export type IndependentWorkIdentity = { source: 'local' | 'wikidata'; id: string; mediaType: MediaType }
export function isAnimeMangaType(type: string) {
  return type === 'Anime' || type === 'Manga' || type === 'Manhwa' || type === 'Manhua'
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export function parseIndependentWork(value: unknown, type: string): IndependentWorkIdentity | null {
  if (typeof value !== 'string' || !mediaTypes.includes(type as MediaType)) return null
  const [source,id,...extra] = value.split(':')
  if (extra.length || !id || (source !== 'local' && source !== 'wikidata')) return null
  if (source === 'local' ? !uuid.test(id) : !/^Q[1-9]\d{0,14}$/.test(id)) return null
  return { source, id: source === 'local' ? id.toLowerCase() : id, mediaType: type as MediaType }
}
export function independentWorkKey(value: IndependentWorkIdentity) { return `${value.source}:${value.id}:${value.mediaType}` }
export function parseBackupWorkIdentity(value: unknown, type: string): IndependentWorkIdentity | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row=value as Record<string,unknown>
  if (row.mediaType !== type || typeof row.source !== 'string' || typeof row.id !== 'string') return null
  return parseIndependentWork(`${row.source}:${row.id}`,type)
}
