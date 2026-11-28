'use client';
import type { CatalogSearchCandidate } from '../../lib/catalog-types';
import { getUiCopy as baseUiCopy } from '../../lib/ui-copy';
import { useV13Copy } from '../useV13Copy';
// Only render facts already present in the frozen search contract. An identity
// distinguishes candidates; it does not establish equivalence between sources.
export default function CandidateIdentity({ candidate }: {
    candidate: CatalogSearchCandidate;
}) {
    const getUiCopy = useV13Copy(baseUiCopy);
    const kinds = {
        work: getUiCopy('Work'),
        adaptation: getUiCopy('Adaptation'),
        season: getUiCopy('Season'),
        edition: getUiCopy('Edition'),
    };
    const kind = candidate.wikidataFacts?.workKind ?? (candidate.provider === 'Local' ? candidate.subtitle : null);
    const kindLabel = kind && Object.hasOwn(kinds, kind) ? kinds[kind as keyof typeof kinds] : null;
    const year = candidate.year?.trim() || candidate.wikidataFacts?.year?.trim();
    const alternatives = [...new Set([...(candidate.alternativeTitles ?? []), ...(candidate.wikidataFacts?.alternativeTitles ?? [])].map(title => title.trim()).filter(Boolean))];
    const authors = candidate.authors?.filter(author => author.trim()) ?? [];
    return <div className="cn-candidate-identity mt-2 min-w-0 space-y-2 text-xs leading-5 text-slate-400 [overflow-wrap:anywhere]">
    <p>{getUiCopy('Work kind')}: {kindLabel ?? getUiCopy('Not provided')} · {year || getUiCopy('catalog.unknownYear')}</p>
    <p>{getUiCopy('Alternative titles')}: {alternatives.length ? alternatives.join(' / ') : getUiCopy('Not provided')}</p>
    <p>{getUiCopy('Authors')}: {authors.length ? authors.join(', ') : getUiCopy('Not provided')}</p>
    <p>{getUiCopy('Source identity')}: {candidate.provider} · {candidate.id}</p>
  </div>;
}
