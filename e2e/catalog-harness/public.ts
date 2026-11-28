import { projectMetadataRecord } from '../../lib/metadata-rights'
import type { MediaItemRecord } from '../../lib/media'

export async function getRequestMetadataLanguage() {
  return new URLSearchParams(location.search).get('metadataLanguage') === 'ru' ? 'ru' as const : 'en' as const
}
export async function getPublicItemsByUserId() {
  const row: MediaItemRecord = {
    id: '44000000-0000-4000-8000-000000000001', user_id: '44000000-0000-4000-8000-000000000002',
    title: 'PRIVATE fixture title', type: 'Book', status: 'Reading', progress: 3,
    notes: 'PRIVATE fixture note', image_url: 'https://example.invalid/PRIVATE.png',
    genres: ['PRIVATE genre'], external_rating_label: 'PRIVATE rating', external_rating_value: 8,
  }
  return { data: new URLSearchParams(location.search).has('empty') ? [] : [projectMetadataRecord(row, 'public')], error: null }
}

export async function getRequestLocale() { return 'en' as const }
