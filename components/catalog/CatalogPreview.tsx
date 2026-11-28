'use client';
import { X } from 'lucide-react';
import Link from 'next/link';
import { useEffect,useRef,useState } from 'react';
import { dispatchOpenAddModal } from '../../lib/add-modal-events';
import type { CatalogSearchCandidate } from '../../lib/catalog-types';
import type { BookEdition } from '../../lib/book-catalog-types';
import { catalogKindLabel,getOwnedCatalogItem, selectBookEdition, type CatalogOwnedItem } from '../../lib/catalog-view';
import type { MetadataLanguage } from '../../lib/metadata-language';
import { isTmdbPreviewImage } from '../../lib/media-image-policy';
import { formatExternalRatingValue } from '../../lib/media';
import type { MessageKey } from '../../lib/ui-copy';
import { getUiCopy as baseUiCopy } from '../../lib/ui-copy';
import { useV13Copy } from '../useV13Copy';
import CatalogPoster from './CatalogPoster';
import { useMetadataPreferences } from '../MetadataPreferencesProvider';
import { SafeMediaImg } from '../SafeMediaImage';
import ActionFeedback from '../ui/ActionFeedback';
import CandidateIdentity from './CandidateIdentity';
import BookEditionPicker from './BookEditionPicker';
import TmdbRelatedDetails from './TmdbRelatedDetails';
export default function CatalogPreview({ candidate, ownedItem, ownedItems = [], onClose, onDiscoverRelated, metadataLanguage: metadataLanguageOverride }: {
    candidate: CatalogSearchCandidate;
    ownedItem: CatalogOwnedItem | null;
    ownedItems?: CatalogOwnedItem[];
    onClose: () => void;
    onDiscoverRelated?: (feed: 'similar' | 'recommendations', id: string) => void;
    metadataLanguage?: MetadataLanguage;
}) {
    const getUiCopy = useV13Copy(baseUiCopy);
    const dialogRef = useRef<HTMLDialogElement>(null);
    const { metadataLanguage: preferredLanguage } = useMetadataPreferences();
    const metadataLanguage = metadataLanguageOverride ?? preferredLanguage;
    const [details, setDetails] = useState(candidate);
    const [edition, setEdition] = useState<BookEdition | null>(() => candidate.book?.exactIsbn ? candidate.book.editions[0] ?? null : null);
    const chosen = edition ? selectBookEdition(details, edition) : details;
    const saved = edition ? getOwnedCatalogItem(chosen, ownedItems) : ownedItem;
    const needsEdition = Boolean(details.book?.editions.length && !edition);

    const [failedBackdrop, setFailedBackdrop] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(candidate.provider === 'TMDB');
    const [warning, setWarning] = useState<{
        text?: string;
        fallback: MessageKey;
    } | null>(null);
    useEffect(() => {
        const dialog = dialogRef.current;
        const opener = document.activeElement;
        dialog?.showModal();
        return () => {
            dialog?.close();
            // React can remove the node before this cleanup, so native dialog focus
            // restoration alone is insufficient for synchronous parent dismissal.
            if (opener instanceof HTMLElement && opener.isConnected)
                opener.focus({ preventScroll: true });
        };
    }, []);
    useEffect(() => {
        if (candidate.provider !== 'TMDB')
            return;
        const controller = new AbortController();
        let cancelled = false;
        async function loadDetails() {
            setIsLoading(true);
            setWarning(null);
            try {
                const response = await fetch('/api/catalog-details', {
                    method: 'POST', signal: controller.signal,
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id: candidate.id, metadataLanguage, type: candidate.type === 'Movie' ? 'movie' : 'series' }),
                });
                const payload = await response.json() as {
                    data?: CatalogSearchCandidate;
                    error?: string;
                };
                if (cancelled)
                    return;
                if (response.ok && payload.data)
                    setDetails({
                        ...payload.data, imageUrl: payload.data.imageUrl || candidate.imageUrl,
                    });
                else
                    setWarning({ text: payload.error, fallback: 'catalog.extraUnavailable' });
            }
            catch {
                if (!cancelled)
                    setWarning({ fallback: 'catalog.extraOffline' });
            }
            finally {
                if (!cancelled)
                    setIsLoading(false);
            }
        }
        void loadDetails();
        return () => { cancelled = true; controller.abort(); };
    }, [candidate, metadataLanguage]);
    const description = details.description.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').trim();
    const tmdb = details.tmdb;
    const backdrop = tmdb?.backdropUrl;
    const showBackdrop = backdrop && backdrop !== failedBackdrop && isTmdbPreviewImage(backdrop);
    return (<dialog ref={dialogRef} onCancel={(event) => {
            // Native close is queued. Clear the selection during Escape so an
            // immediate activation of the same candidate can open a fresh dialog.
            if (!event.defaultPrevented) {
                event.preventDefault();
                onClose();
            }
        }} onClose={() => {
            // Strict Mode can queue a cleanup close event after the dialog has reopened.
            if (!dialogRef.current?.open)
                onClose();
        }} aria-labelledby="catalog-preview-title" className="cn-preview fixed inset-0 m-auto max-h-[calc(100dvh_-_3rem_-_env(safe-area-inset-bottom))] w-[calc(100%_-_2rem)] max-w-2xl overflow-y-auto rounded-xl border border-slate-800 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-slate-950/80">

      <div className="cn-preview-bar sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-5 py-3">

        <p className="text-sm font-semibold text-slate-400">{getUiCopy('catalog.titlePreview')}</p>

        <button type="button" onClick={onClose} aria-label={getUiCopy('catalog.closePreview')} className="flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-slate-800 bg-slate-950 hover:border-blue-400 focus-visible:outline-2 focus-visible:outline-blue-400"><X className="h-5 w-5"/></button>

      </div>

      <div className="cn-preview-body space-y-5 p-5 sm:p-6">

        {details.provider === 'TMDB' && showBackdrop ? <div className="cn-preview-backdrop relative -mx-5 -mt-5 aspect-[16/7] overflow-hidden bg-slate-950 sm:-mx-6 sm:-mt-6"><SafeMediaImg metadataUsage="provider-preview" src={backdrop} alt="" loading="lazy" onError={() => setFailedBackdrop(backdrop)} className="h-full w-full object-cover"/><div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/20 to-transparent"/></div> : null}

        <div className="cn-preview-hero grid min-w-0 gap-5 sm:grid-cols-[9rem_minmax(0,1fr)]">

          <div className="mx-auto aspect-[2/3] w-28 overflow-hidden rounded-xl border border-slate-800 bg-slate-950 sm:w-full">

            <CatalogPoster item={chosen}/>

          </div>

          <div className="min-w-0">

            <p className="text-xs font-semibold uppercase tracking-widest text-blue-200">{details.provider} / {getUiCopy(catalogKindLabel(details))}</p>

            <h2 id="catalog-preview-title" className="mt-2 break-words text-2xl font-bold tracking-tight">{details.title}</h2>

            {details.provider === 'TMDB' && tmdb?.originalTitle && tmdb.originalTitle !== details.title ? <p className="mt-1 break-words text-sm text-slate-400">{getUiCopy('Original title: {value0}', { value0: tmdb.originalTitle })}</p> : null}

            {details.book ? <div className="mt-2 space-y-1 break-words text-sm text-slate-400">
              {details.authors?.length ? <p>{details.authors.join(', ')}</p> : null}
              {details.book.originalTitle !== details.title ? <p>{getUiCopy('Original title: {value0}', { value0: details.book.originalTitle })}</p> : null}
              {details.alternativeTitles?.length ? <p>{getUiCopy('Also known as: {value0}', { value0: details.alternativeTitles.join(' · ') })}</p> : null}
            </div> : null}

            <CandidateIdentity candidate={details}/>

            {details.externalRatingLabel && typeof details.externalRatingValue === 'number' ? (<p className="mt-3 text-sm font-semibold text-amber-200">{formatExternalRatingValue(details.externalRatingLabel, details.externalRatingValue)}</p>) : null}

            <div className="mt-4 flex flex-wrap gap-2">

              {(details.displayGenres ?? details.genres.split(',').map((genre) => genre.trim()).filter(Boolean)).map((genre) => (<span key={genre} className="rounded-xl border border-slate-800 bg-slate-950 px-2 py-1 text-xs text-slate-300">{genre}</span>))}

            </div>

          </div>

        </div>

        {details.provider === 'Wikidata' && details.wikidataFacts ? <details className="text-sm text-slate-300 [overflow-wrap:anywhere]">

          <summary>{getUiCopy('Structured source and work identity')}</summary>

          <p className="mt-2">{details.wikidataFacts.workKind} · {details.wikidataFacts.qid} · {getUiCopy('Revision')} {details.wikidataFacts.revision}</p>

          <p>{details.wikidataFacts.classification.join(', ')}</p>

          <ul>{details.wikidataFacts.relationships.map((relation, index) => <li key={index}>{relation.property}: {relation.qid}</li>)}</ul>

          <p>{getUiCopy('Relationships are evidence only; editions, seasons and adaptations remain separate candidates.')}</p>

        </details> : null}

        {isLoading ? <ActionFeedback tone="pending">{getUiCopy('catalog.loadingDetails')}</ActionFeedback> : null}

        {warning ? <p role="status" className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-sm text-amber-100">{warning.text ?? getUiCopy(warning.fallback)}</p> : null}

        {details.provider === 'TMDB' && tmdb ? <section aria-label={getUiCopy('TMDB metadata and provenance')} className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300"><h3 className="font-semibold text-slate-100">{getUiCopy('TMDB details')}</h3><dl className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-2"><div><dt className="text-xs text-slate-500">{getUiCopy('Original language')}</dt><dd>{tmdb.originalLanguage?.toUpperCase() || getUiCopy('Not listed')}</dd></div><div><dt className="text-xs text-slate-500">{getUiCopy('Release date')}</dt><dd>{tmdb.releaseDate || details.year || getUiCopy('Not listed')}</dd></div>{typeof tmdb.runtimeMinutes === 'number' ? <div><dt className="text-xs text-slate-500">{getUiCopy('Runtime')}</dt><dd>{tmdb.runtimeMinutes} {getUiCopy('min')}</dd></div> : null}{typeof tmdb.voteCount === 'number' ? <div><dt className="text-xs text-slate-500">{getUiCopy('TMDB votes')}</dt><dd>{tmdb.voteCount.toLocaleString()}</dd></div> : null}</dl><p className="mt-3 text-xs leading-5 text-slate-400">{getUiCopy('Movie and TV metadata supplied by TMDB.')} <a className="underline" href="https://www.themoviedb.org/faq/api" target="_blank" rel="noreferrer">{getUiCopy('TMDB API attribution details')}</a>.</p></section> : null}

        {details.provider === 'TMDB' ? <TmdbRelatedDetails key={details.id} candidate={details} metadataLanguage={metadataLanguage}/> : null}

        {details.provider === 'TMDB' && onDiscoverRelated ? <div className="grid gap-2 sm:grid-cols-2"><button type="button" onClick={() => onDiscoverRelated('similar', details.id)} className="min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-4 text-sm hover:border-blue-400">{getUiCopy('Explore similar titles')}</button><button type="button" onClick={() => onDiscoverRelated('recommendations', details.id)} className="min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-4 text-sm hover:border-blue-400">{getUiCopy('Get recommendations')}</button></div> : null}

        <p className="whitespace-pre-line break-words text-sm leading-7 text-slate-300">{description ? description.slice(0, 5000) : getUiCopy('catalog.noDescription')}</p>

        {details.book ? <BookEditionPicker book={details.book} selected={edition} onSelect={setEdition} language={metadataLanguage}/> : null}

        {saved && !needsEdition ? (<div className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-4">

            <p className="text-sm font-semibold text-emerald-100">{getUiCopy('catalog.alreadySaved')}</p>

            <Link href={`/items/${saved.id}`} className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-slate-700 bg-slate-950 px-4 text-sm">{getUiCopy('catalog.openItem')}</Link>

          </div>) : (<button type="button" disabled={isLoading || needsEdition} onClick={() => {
                dialogRef.current?.close();
                dispatchOpenAddModal({ candidate: chosen });
            }} className="cn-preview-action min-h-12 w-full rounded-xl bg-blue-500 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-600 disabled:cursor-wait disabled:opacity-60">{needsEdition ? getUiCopy('Choose an edition to continue') : details.book && !edition ? getUiCopy('Add work without edition') : getUiCopy('catalog.addToVault')}</button>)}

        <p className="text-xs leading-5 text-slate-400">{getUiCopy('catalog.reviewHint')}</p>

        {details.provider === 'Wikidata' ? <p className="text-xs leading-5 text-slate-400">{getUiCopy('Selecting this candidate creates a personal entry only. Shared catalog publication requires trusted curator approval.')}</p> : null}

      </div>

    </dialog>);
}
