'use client';
import { ChevronDown, Search,X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect,useId,useRef,useState } from 'react';
import { dispatchOpenAddModal } from '../../lib/add-modal-events';
import { CatalogSearchError,fetchCatalogPage } from '../../lib/catalog-client';
import type { CatalogSearchCandidate,CatalogSearchPage,CatalogSearchSource } from '../../lib/catalog-types';
import { catalogKindLabel,getOwnedCatalogItem,mergeCatalogPages,type CatalogOwnedItem } from '../../lib/catalog-view';
import { mediaCardGridClassName } from '../../lib/media-card-grid';
import { primaryCatalogProvider,providerAccessAllowed } from '../../lib/provider-capabilities';
import { MIN_CATALOG_QUERY_LENGTH,catalogSearchTypes,isCatalogSearchType,isMangaCatalogSearchType,mapCatalogSearchTypeToMediaType } from '../../lib/search-safety';
import { displayError,formatText,getUiCopy as baseUiCopy } from '../../lib/ui-copy';
import { useV13Copy } from '../useV13Copy';
import { wikidataLanguages,wikidataQueryLanguage,type WikidataLanguage } from '../../lib/wikidata-facts';
import CatalogPoster from './CatalogPoster';
import AddToListButton,{ type AddToListOption } from '../lists/AddToListButton';
import { useMetadataPreferences } from '../MetadataPreferencesProvider';
import ActionFeedback from '../ui/ActionFeedback';
import AppSelect from '../ui/AppSelect';
import CandidateIdentity from './CandidateIdentity';
import CatalogPreview from './CatalogPreview';
import MovieTvDiscover from './MovieTvDiscover';
type CatalogDiscoverProps = {
    ownedItems: CatalogOwnedItem[];
    lists: AddToListOption[];
    loadPage?: typeof fetchCatalogPage;
};

export default function CatalogDiscover(props: CatalogDiscoverProps) {
    const params = useSearchParams();
    const type = params.get('type') ?? 'anime';
    if (['movie', 'tv', 'series'].includes(type)) return <MovieTvDiscover ownedItems={props.ownedItems} lists={props.lists}/>;
    return <LegacyCatalogDiscover {...props}/>;
}

function LegacyCatalogDiscover({ ownedItems, lists, loadPage = fetchCatalogPage }: CatalogDiscoverProps) {
    const getUiCopy = useV13Copy(baseUiCopy);
    const params = useSearchParams();
    const { metadataLanguage } = useMetadataPreferences();
    const urlQuery = params.get('q') ?? '';
    const typeParam = params.get('type');
    const type = isCatalogSearchType(typeParam) ? typeParam : 'anime';
    const sourceParam = params.get('source');
    const canChooseSources = type === 'anime' || isMangaCatalogSearchType(type);
    const source: CatalogSearchSource = sourceParam === 'local-only' || sourceParam === 'wikidata' || sourceParam === 'primary' || (canChooseSources && ['jikan', 'kitsu', 'shikimori'].includes(sourceParam ?? '')) ? sourceParam as CatalogSearchSource : 'local';
    const sourceAvailable = source === 'local' || source === 'local-only' || providerAccessAllowed(source === 'primary' ? primaryCatalogProvider(type) : source, 'search');
    const languageParam = params.get('language');
    const [query, setQuery] = useState(urlQuery);
    const searchRef = useRef<HTMLInputElement>(null);
    const searchId = useId();
    const [lastUrlQuery, setLastUrlQuery] = useState(urlQuery);
    const [cursor, setCursor] = useState({ key: '', page: 1 });
    const [response, setResponse] = useState<(CatalogSearchPage & {
        key: string;
    }) | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [retryDeadline, setRetryDeadline] = useState(0);
    const [clockNow, setClockNow] = useState(Date.now());
    const [selected, setSelected] = useState<CatalogSearchCandidate | null>(null);
    const trimmedQuery = query.trim();
    const discoveryLanguage: WikidataLanguage = (wikidataLanguages as readonly string[]).includes(languageParam ?? '') ? languageParam as WikidataLanguage : wikidataQueryLanguage(trimmedQuery, metadataLanguage === 'ru' ? 'ru' : 'en', type);
    const draftKey = JSON.stringify([trimmedQuery, type, source, metadataLanguage, discoveryLanguage]);
    // A shared/deep URL is an explicit search intent; editing never submits remotely.
    const [submittedKey, setSubmittedKey] = useState(urlQuery.trim().length >= MIN_CATALOG_QUERY_LENGTH ? draftKey : '');
    const dispatchSource = source === 'local' && submittedKey !== draftKey ? 'local-only' : source;
    const dispatchEnabled = source === 'local' || source === 'local-only' || submittedKey === draftKey;
    const key = JSON.stringify([draftKey, dispatchSource]);
    const cooldownRef = useRef(0);
    function submitSearch() {
        if ((isLoading && dispatchSource !== 'local-only') || trimmedQuery.length < MIN_CATALOG_QUERY_LENGTH || !sourceAvailable || Date.now() < cooldownRef.current || source === 'local-only') return;
        if (submittedKey === draftKey) { if (error) setRetry(value => value + 1); return; }
        setSubmittedKey(draftKey);
    }
    function retrySearch() {
        if (Date.now() < cooldownRef.current || isLoading) return;
        cooldownRef.current = 0;
        setRetryDeadline(0);
        if (submittedKey === draftKey || source === 'local-only') setRetry(value => value + 1);
        else setSubmittedKey(draftKey);
    }
    const [lastSearchKey, setLastSearchKey] = useState(key);
    const page = cursor.key === key ? cursor.page : 1;
    const visible = response?.key === key ? response : null;
    const retrySeconds = Math.max(0, Math.ceil((retryDeadline - clockNow) / 1000));
    useEffect(() => {
        if (!retryDeadline || retryDeadline <= Date.now())
            return;
        const timer = window.setInterval(() => {
            const now = Date.now();
            setClockNow(now);
            if (now >= retryDeadline)
                window.clearInterval(timer);
        }, 250);
        return () => window.clearInterval(timer);
    }, [retryDeadline]);
    // Returning to a previous query/source starts at page one, not an orphaned later page.
    if (lastSearchKey !== key) {
        setSelected(null);
        setLastSearchKey(key);
        setCursor({ key, page: 1 });
    }
    // External navigation/back updates the draft; our own trimmed URL writes keep typing intact.
    if (lastUrlQuery !== urlQuery) {
        setLastUrlQuery(urlQuery);
        if (query.trim() !== urlQuery)
            { setQuery(urlQuery); setSubmittedKey(''); }
    }
    function updateFilter(name: 'type' | 'source' | 'language', value: string) {
        setSubmittedKey('');
        const url = new URL(window.location.href);
        if ((name === 'source' && value === 'local'))
            url.searchParams.delete(name);
        else
            url.searchParams.set(name, value);
        if (name === 'type')
            url.searchParams.delete('source');
        if (trimmedQuery)
            url.searchParams.set('q', trimmedQuery);
        else
            url.searchParams.delete('q');
        window.history.pushState(null, '', `${url.pathname}${url.search}`);
    }
    useEffect(() => {
        const controller = new AbortController();
        if (!dispatchEnabled) { setIsLoading(false); setError(''); return; }
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            const url = new URL(window.location.href);
            if (trimmedQuery)
                url.searchParams.set('q', trimmedQuery);
            else
                url.searchParams.delete('q');
            window.history.replaceState(null, '', `${url.pathname}${url.search}`);
            if (trimmedQuery.length < MIN_CATALOG_QUERY_LENGTH) {
                setIsLoading(false);
                setError('');
                return;
            }
            if (!sourceAvailable) {
                setIsLoading(false);
                setError('This source is unavailable by policy. Choose Local catalog or Wikidata, or add a title manually.');
                return;
            }
            if (dispatchSource !== 'local-only' && Date.now() < cooldownRef.current) { setIsLoading(false); return; }
            setIsLoading(true);
            setError('');
            try {
                const payload = await loadPage({ query: trimmedQuery, type, source: dispatchSource, metadataLanguage, discoveryLanguage, page }, controller.signal);
                if (cancelled)
                    return;
                if (dispatchSource !== 'local-only' && Date.now() >= cooldownRef.current) setRetryDeadline(0);
                setResponse((current) => ({ ...payload, key, data: page > 1 && current?.key === key ? mergeCatalogPages(current.data, payload.data) : payload.data }));
            }
            catch (cause) {
                // A late stale response may still carry an authoritative cooldown.
                if (dispatchSource !== 'local-only' && cause instanceof CatalogSearchError && cause.retryAfter) {
                    cooldownRef.current = Math.max(cooldownRef.current, Date.now() + cause.retryAfter * 1000);
                    setClockNow(Date.now());
                    setRetryDeadline(cooldownRef.current);
                }
                if (!cancelled) setError(cause instanceof Error ? cause.message : "Search failed. Try again.");
            }
            finally {
                if (!cancelled)
                    setIsLoading(false);
            }
        }, page > 1 ? 0 : 400);
        return () => { cancelled = true; window.clearTimeout(timer); controller.abort(); };
    }, [key, loadPage, metadataLanguage, discoveryLanguage, page, retry, source, sourceAvailable, trimmedQuery, type, dispatchSource, dispatchEnabled]);
    const primaryLabel = canChooseSources ? 'AniList' : type === 'book' ? 'Open Library' : 'TMDB';
    return (<div className="cn-catalog-root space-y-6">

      <Link href="/discover?type=movie" className="inline-flex min-h-10 items-center rounded-lg border border-blue-400/50 px-3 text-sm text-blue-100">{getUiCopy('Movies & TV')}</Link>

      <form onSubmit={event => { event.preventDefault(); submitSearch(); }} aria-label={getUiCopy('Catalog search')} className="cn-catalog-search grid min-w-0 gap-4 rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_10rem_11rem]">

        <div className="min-w-0">

          <label htmlFor={searchId} className="mb-2 block text-sm font-semibold text-slate-300">{type === 'book' ? getUiCopy('Title, author or ISBN') : getUiCopy('catalog.searchTitles')}</label>

          <div className="flex min-h-12 items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 pl-4 pr-1 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-500/30">

            <Search className="h-4 w-4 shrink-0 text-slate-400"/>

            <input id={searchId} ref={searchRef} value={query} onChange={(event) => { setQuery(event.target.value); setSubmittedKey(''); }} type="text" inputMode="search" enterKeyHint="search" maxLength={200} autoComplete="off" autoCorrect="off" spellCheck={false} placeholder={type === 'book' ? getUiCopy('Title, author, ISBN-10 or ISBN-13') : getUiCopy('catalog.placeholder')} className="min-h-12 min-w-0 w-full bg-transparent text-base text-slate-100 outline-none placeholder:text-slate-500"/>

            {query ? <button type="button" aria-label={getUiCopy('catalog.clearSearch')} onClick={() => { setQuery(''); setSubmittedKey(''); searchRef.current?.focus(); }} className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-slate-300 hover:bg-slate-800 hover:text-white"><X aria-hidden="true" className="h-4 w-4"/></button> : null}

            <button type="submit" aria-label={getUiCopy('Search catalog')} disabled={(isLoading && dispatchSource !== 'local-only') || !sourceAvailable || trimmedQuery.length < MIN_CATALOG_QUERY_LENGTH || (source !== 'local-only' && retrySeconds > 0)} className="min-h-11 shrink-0 rounded-lg bg-blue-500 px-3 text-sm font-semibold text-white hover:bg-blue-600 disabled:opacity-50">{source !== 'local-only' && retrySeconds > 0 ? getUiCopy('Search in {value0}s', { value0: retrySeconds }) : getUiCopy('Search')}</button>
          </div>
          <p className="mt-2 text-xs text-slate-400">{getUiCopy(source === 'local-only' ? 'Local suggestions update as you type.' : source === 'local' ? 'Local suggestions update as you type. Press Search or Enter to search Wikidata.' : 'Press Search or Enter to search this source.')}</p>

        </div>

        <label className="min-w-0"><span className="mb-2 block text-sm font-semibold text-slate-300">{getUiCopy('catalog.mediaType')}</span>

          <AppSelect ariaLabel={getUiCopy('catalog.mediaType')} value={type} onValueChange={(value) => updateFilter('type', value)} options={catalogSearchTypes.map((value) => ({ value, label: getUiCopy(value === 'series' ? 'catalog.series' : mapCatalogSearchTypeToMediaType(value)) }))}/>

        </label>

        <label className="min-w-0"><span className="mb-2 block text-sm font-semibold text-slate-300">{getUiCopy('catalog.source')}</span>

          <AppSelect ariaLabel={getUiCopy('catalog.source')} value={source} onValueChange={(value) => updateFilter('source', value)} options={[{ value: 'local-only', label: getUiCopy('Local catalog only (all languages)') }, { value: 'local', label: getUiCopy('Local catalog first, then Wikidata') }, { value: 'wikidata', label: getUiCopy('Wikidata only') }, { value: 'primary', label: primaryLabel }, ...(canChooseSources ? [{ value: 'jikan', label: getUiCopy('MyAnimeList / Jikan') }, { value: 'kitsu', label: getUiCopy('Kitsu') }, { value: 'shikimori', label: getUiCopy('Shikimori') }] : [])].map(option => {
            const disabled = !['local', 'local-only'].includes(option.value) && !providerAccessAllowed(option.value === 'primary' ? primaryCatalogProvider(type) : option.value, 'search');
            return { ...option, disabled, label: disabled ? formatText('{provider} (unavailable)', { provider: option.label }) : option.label };
        })}/>

        </label>

        <details className="cn-catalog-options md:col-span-3"><summary>{getUiCopy('Search options & sources')} <ChevronDown size={14} aria-hidden="true"/></summary>        <p className="text-xs leading-5 text-slate-400 md:col-span-3">{getUiCopy('catalog.instructions')}</p>

        {source === 'local' || source === 'wikidata' ? <label className="max-w-xs md:col-span-3"><span className="mb-2 block text-sm text-slate-300">{getUiCopy('Wikidata search language: {value0}', { value0: getUiCopy(({ ru: 'Russian', en: 'English', ja: 'Japanese', ko: 'Korean', zh: 'Chinese' })[discoveryLanguage]) })}</span><AppSelect ariaLabel={getUiCopy('Wikidata search language: {value0}', { value0: discoveryLanguage })} value={discoveryLanguage} onValueChange={value => updateFilter('language', value)} options={wikidataLanguages.map(value => ({ value, label: getUiCopy(({ ru: 'Russian', en: 'English', ja: 'Japanese', ko: 'Korean', zh: 'Chinese' })[value]) }))}/></label> : null}</details>

      </form>



      {error ? <ActionFeedback tone="error"><p>{getUiCopy(displayError(error))}</p>{sourceAvailable ? <button type="button" disabled={retrySeconds > 0} onClick={retrySearch} className="mt-3 min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-4 disabled:opacity-50">{retrySeconds > 0 ? getUiCopy('Try again in {value0}s', { value0: retrySeconds }) : getUiCopy('Retry search')}</button> : null}{source !== 'local-only' ? <button type="button" onClick={() => updateFilter('source', 'local-only')} className="mt-3 ml-2 min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-4">{getUiCopy('Switch to local-only')}</button> : null}<button type="button" onClick={() => dispatchOpenAddModal()} className="mt-3 ml-2 min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-4">{getUiCopy('Add title manually')}</button></ActionFeedback> : null}

      {isLoading ? <ActionFeedback tone="pending">{getUiCopy('catalog.searching', { provider: source === 'local' || source === 'local-only' ? 'Local catalog' : source === 'primary' ? primaryLabel : source })}</ActionFeedback> : null}

      {trimmedQuery.length < MIN_CATALOG_QUERY_LENGTH ? (<section className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-center">

          <h2 className="text-xl font-semibold">{getUiCopy('catalog.emptyHeading')}</h2><p className="mt-2 text-sm leading-6 text-slate-400">{getUiCopy('catalog.shortQuery')}</p>

        </section>) : visible ? (<section aria-label={getUiCopy('catalog.results', { count: visible.data.length, provider: visible.provider })} aria-busy={isLoading}>

          <p role="status" className="mb-4 text-sm text-slate-400">{getUiCopy('catalog.results', { count: visible.data.length, provider: visible.provider })}{visible.page > 1 ? getUiCopy('catalog.pages', { count: visible.page }) : ''}</p>

          {visible.discovery?.mode === 'local-only' ? <p className="mb-4 text-xs leading-5 text-slate-400">{getUiCopy(type === 'book' ? 'Local Catalog searches titles, authors and verified edition ISBNs.' : 'Local catalog searches names and aliases in every language.')}</p> : null}

          {visible.discovery?.mode === 'local-fallback' && visible.provider === 'Local' ? <p className="mb-4 text-sm text-slate-400">{getUiCopy('Local matches may be incomplete. Try Wikidata for broader discovery.')}</p> : null}

          {visible.discovery?.limited ? <p className="mb-4 text-sm text-slate-400">{getUiCopy('Wikidata checks up to 8 title matches in the selected language. Only confirmed media types are shown; works and editions remain separate. Try an original title or another search language if results are incomplete.')}</p> : null}

          {visible.provider === 'Wikidata' && type === 'book' ? <p className="mb-4 text-sm text-slate-400">{getUiCopy('Book results include literary works. A work match does not confirm a particular edition.')}</p> : null}

          {visible.data.length === 0 ? <div className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-sm text-slate-400"><p>{getUiCopy(source === 'local-only' ? 'No local matches. Search Wikidata or add a title manually.' : 'No matches. Try another title, change the Wikidata language, or add a title manually.')}</p>{source === 'local-only' ? <button type="button" onClick={() => updateFilter('source', 'wikidata')} className="mt-3 mr-2 min-h-11 rounded-xl border border-slate-700 px-4">{getUiCopy('Search Wikidata')}</button> : null}<button type="button" onClick={() => dispatchOpenAddModal()} className="mt-3 min-h-11 rounded-xl border border-slate-700 px-4">{getUiCopy('Add title manually')}</button></div> : (<div className={mediaCardGridClassName}>

              {visible.data.map((item) => {
                    const owned = getOwnedCatalogItem(item, ownedItems);
                    return <article key={item.id} data-cinema-candidate="true" className="flex min-w-0 flex-col gap-2">

                  <button type="button" onClick={() => setSelected(item)} aria-label={getUiCopy('Preview {value0}', { value0: item.title })} className="flex min-w-0 flex-1 flex-col rounded-xl border border-slate-800 bg-slate-900 p-2 text-left transition hover:border-blue-400/50 focus-visible:outline-2 focus-visible:outline-blue-400">

                    <div className="aspect-[2/3] w-full overflow-hidden rounded-xl bg-slate-950"><CatalogPoster item={item}/></div>

                    <h2 className="mt-3 line-clamp-2 min-h-10 text-sm font-semibold leading-5 text-slate-100 [overflow-wrap:anywhere]">{item.title}</h2>

                    <p className="mt-2 text-xs text-slate-400">{getUiCopy(catalogKindLabel(item))}</p>

                    <CandidateIdentity candidate={item}/>

                    <p className="mt-2 text-xs font-medium text-blue-200">{getUiCopy(owned ? 'catalog.alreadySaved' : 'catalog.previewTitle')}</p>

                  </button>

                  {owned ? <><Link href={`/items/${owned.id}`} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-700 px-3 text-sm text-blue-200">{getUiCopy('catalog.openItem')}</Link><AddToListButton itemId={owned.id} itemTitle={owned.title} lists={lists}/></> : null}

                </article>;
                })}

            </div>)}

          {visible.hasMore ? <button type="button" disabled={isLoading} onClick={() => setCursor({ key, page: visible.page + 1 })} className="mx-auto mt-6 flex min-h-12 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 px-6 text-sm font-semibold text-slate-100 hover:border-blue-400 disabled:opacity-50">{getUiCopy(isLoading ? 'common.loading' : 'catalog.showMore')}</button> : null}

        </section>) : !isLoading && !error ? <p role="status" className="text-sm text-slate-400">{getUiCopy('catalog.preparing')}</p> : null}

      {selected ? <CatalogPreview key={selected.id} candidate={selected} ownedItem={getOwnedCatalogItem(selected, ownedItems)} ownedItems={ownedItems} onClose={() => setSelected(null)}/> : null}

    </div>);
}
