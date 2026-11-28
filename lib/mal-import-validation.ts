import type { MalImportCandidate } from '../app/actions/import'

// Older callers may omit optional text; keep their existing empty/default normalization.
type MalCandidateInput = Omit<MalImportCandidate, 'notes' | 'status'> & {
  notes?: string | null
  status?: string | null
}

export function isMalImportCandidate(value: unknown): value is MalCandidateInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  if (
    candidate.external_source !== 'myanimelist' ||
    (candidate.type !== 'anime' && candidate.type !== 'manga') ||
    typeof candidate.title !== 'string' || !candidate.title.trim()
  ) return false

  for (const field of ['status', 'notes', 'external_id', 'external_url']) {
    if (candidate[field] != null && typeof candidate[field] !== 'string') return false
  }
  for (const field of ['rating', 'progress']) {
    if (candidate[field] != null &&
      (typeof candidate[field] !== 'number' || !Number.isFinite(candidate[field]))) return false
  }
  return true
}
