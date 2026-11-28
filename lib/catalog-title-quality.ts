import type { CatalogSearchCandidate } from './catalog-types'

/** Normalize titles for comparison while retaining their original display form. */
export function normalizeCatalogTitle(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .trim()
    .replace(/\s+/gu, ' ')
}

/**
 * Rank title and alias matches without merging candidates. Ties retain source order.
 * Exact display-title matches outrank exact aliases, followed by title/alias prefixes.
 */
export function rankCatalogCandidates<T extends CatalogSearchCandidate>(
  candidates: readonly T[],
  query: string,
): T[] {
  const normalizedQuery = normalizeCatalogTitle(query)
  if (!normalizedQuery) return [...candidates]

  return candidates
    .map((candidate, index) => {
      const title = normalizeCatalogTitle(candidate.title)
      const aliases = (candidate.alternativeTitles ?? []).map(normalizeCatalogTitle).filter(Boolean)
      let rank = 4
      if (title === normalizedQuery) rank = 0
      else if (aliases.includes(normalizedQuery)) rank = 1
      else if (title.startsWith(normalizedQuery)) rank = 2
      else if (aliases.some((alias) => alias.startsWith(normalizedQuery))) rank = 3
      return { candidate, index, rank }
    })
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ candidate }) => candidate)
}
