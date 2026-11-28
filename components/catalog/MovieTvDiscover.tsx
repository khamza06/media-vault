'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { CatalogSearchCandidate, CatalogSearchPage } from '../../lib/catalog-types';
import { getOwnedCatalogItem, mergeCatalogPages, type CatalogOwnedItem } from '../../lib/catalog-view';
import type { AddToListOption } from '../lists/AddToListButton';
import AddToListButton from '../lists/AddToListButton';
import { useMetadataPreferences } from '../MetadataPreferencesProvider';
import CatalogPoster from './CatalogPoster';
import ActionFeedback from '../ui/ActionFeedback';
import AppSelect from '../ui/AppSelect';
import CatalogPreview from './CatalogPreview';
import { useV13Copy } from '../useV13Copy';

type Kind = 'movie' | 'tv';
type Feed = 'trending' | 'popular' | 'top_rated' | 'upcoming' | 'now_playing' | 'on_the_air' | 'genre' | 'similar' | 'recommendations' | 'for_you';
const feeds: { value: Feed; label: string }[] = [
  { value: 'trending', label: 'Trending' }, { value: 'popular', label: 'Popular' },
  { value: 'top_rated', label: 'Top rated' }, { value: 'upcoming', label: 'Upcoming' },
  { value: 'now_playing', label: 'Now playing' }, { value: 'on_the_air', label: 'On the air' },
  { value: 'genre', label: 'By genre' }, { value: 'similar', label: 'Similar titles' },
  { value: 'recommendations', label: 'Recommendations' }, { value: 'for_you', label: 'For you' },
];
const feedByKind: Record<Kind, Feed[]> = {
  movie: ['trending', 'popular', 'top_rated', 'upcoming', 'now_playing', 'genre', 'similar', 'recommendations', 'for_you'],
  tv: ['trending', 'popular', 'top_rated', 'on_the_air', 'genre', 'similar', 'recommendations', 'for_you'],
};
const genreOptions: Record<Kind, { value: string; label: string }[]> = {
  movie: [
    { value: '28', label: 'Action' }, { value: '12', label: 'Adventure' }, { value: '16', label: 'Animation' },
    { value: '35', label: 'Comedy' }, { value: '80', label: 'Crime' }, { value: '18', label: 'Drama' },
    { value: '14', label: 'Fantasy' }, { value: '27', label: 'Horror' }, { value: '9648', label: 'Mystery' },
    { value: '10749', label: 'Romance' }, { value: '878', label: 'Science fiction' }, { value: '53', label: 'Thriller' },
  ],
  tv: [
    { value: '10759', label: 'Action & adventure' }, { value: '16', label: 'Animation' }, { value: '35', label: 'Comedy' },
    { value: '80', label: 'Crime' }, { value: '99', label: 'Documentary' }, { value: '18', label: 'Drama' },
    { value: '10751', label: 'Family' }, { value: '10762', label: 'Kids' }, { value: '9648', label: 'Mystery' },
    { value: '10764', label: 'Reality' }, { value: '10765', label: 'Sci-fi & fantasy' }, { value: '10768', label: 'War & politics' },
  ],
};

function safePage(payload: unknown): CatalogSearchPage {
  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as CatalogSearchPage).data)) throw new Error('Discovery is temporarily unavailable. Try again.');
  return payload as CatalogSearchPage;
}

export default function MovieTvDiscover({ ownedItems, lists }: { ownedItems: CatalogOwnedItem[]; lists: AddToListOption[] }) {
  const copy = useV13Copy()
  const params = useSearchParams();
  const { metadataLanguage } = useMetadataPreferences();
  const [kind, setKind] = useState<Kind>(params.get('kind') === 'tv' || params.get('type') === 'tv' || params.get('type') === 'series' ? 'tv' : 'movie');
  const [feed, setFeed] = useState<Feed>((feeds.some(item => item.value === params.get('feed')) ? params.get('feed') : 'trending') as Feed);
  const [source, setSource] = useState<'primary' | 'local' | 'wikidata' | 'tmdb'>(['primary', 'local', 'wikidata', 'tmdb'].includes(params.get('source') ?? '') ? params.get('source') as 'primary' | 'local' | 'wikidata' | 'tmdb' : 'primary');
  const [languageOverride, setLanguageOverride] = useState<'en' | 'ru' | 'original' | null>(['en', 'ru', 'original'].includes(params.get('language') ?? '') ? params.get('language') as 'en' | 'ru' | 'original' : null);
  const language = languageOverride ?? metadataLanguage;
  const [year, setYear] = useState(params.get('year') ?? '');
  const [genre, setGenre] = useState(params.get('genre') ?? '');
  const [relatedId, setRelatedId] = useState(params.get('id') ?? '');
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [submittedQuery, setSubmittedQuery] = useState(params.get('submitted') ?? params.get('q') ?? '');
  const [pageNumber, setPageNumber] = useState(1);
  const [page, setPage] = useState<CatalogSearchPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<CatalogSearchCandidate | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  function updateUrl(values: Record<string, string | null>, push = false) {
    const url = new URL(window.location.href);
    Object.entries(values).forEach(([name, value]) => value ? url.searchParams.set(name, value) : url.searchParams.delete(name));
    window.history[push ? 'pushState' : 'replaceState'](null, '', `${url.pathname}${url.search}`);
  }

  useEffect(() => {
    const onPopState = () => {
      const next = new URL(window.location.href).searchParams;
      const nextKind: Kind = next.get('kind') === 'tv' || next.get('type') === 'tv' || next.get('type') === 'series' ? 'tv' : 'movie';
      const requestedFeed = feeds.find(item => item.value === next.get('feed'))?.value ?? 'trending';
      setKind(nextKind); setFeed(feedByKind[nextKind].includes(requestedFeed) ? requestedFeed : 'trending');
      setQuery(next.get('q') ?? ''); setSubmittedQuery(next.get('submitted') ?? next.get('q') ?? '');
      setSource(['primary', 'local', 'wikidata', 'tmdb'].includes(next.get('source') ?? '') ? next.get('source') as typeof source : 'primary');
      setLanguageOverride(['en', 'ru', 'original'].includes(next.get('language') ?? '') ? next.get('language') as typeof languageOverride : null);
      setYear(next.get('year') ?? ''); setGenre(next.get('genre') ?? ''); setRelatedId(next.get('id') ?? '');
      setPageNumber(1); setPage(null); setSelected(null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError('');
      const activeQuery = source === 'local' ? query.trim() : submittedQuery.trim();
      const searchMode = activeQuery.length > 0;
      if (query.trim() && !searchMode) { setLoading(false); return; }
      const needsGenre = feed === 'genre' && !genre;
      const needsRelatedTitle = (feed === 'similar' || feed === 'recommendations') && !relatedId;
      if (!searchMode && (needsGenre || needsRelatedTitle)) { setPage(null); setLoading(false); return; }
      const url = new URL('/api/catalog-discover', window.location.origin);
      url.searchParams.set('kind', kind);
      url.searchParams.set('feed', feed);
      url.searchParams.set('page', String(pageNumber));
      url.searchParams.set('language', language);
      if (year && feed === 'genre') url.searchParams.set('year', year);
      if (feed === 'genre' && genre) url.searchParams.set('genre', genre);
      if (['similar', 'recommendations'].includes(feed) && relatedId) url.searchParams.set('id', relatedId);
      try {
        const response = searchMode
          ? await fetch('/api/catalog-search', { method: 'POST', signal: controller.signal, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: activeQuery, type: kind === 'movie' ? 'movie' : 'series', mode: 'full', source: source === 'local' ? 'local-only' : source, page: pageNumber, ...(year ? { year: Number(year) } : {}), metadataLanguage: language }) })
          : await fetch(url, { method: 'GET', signal: controller.signal, cache: 'no-store' });
        const body = await response.json();
        if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : 'Discovery is temporarily unavailable. Try again.');
        const next = safePage(body);
        if (controller.signal.aborted) return;
        setPage(current => pageNumber > 1 && current ? { ...next, data: mergeCatalogPages(current.data, next.data) } : next);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Discovery is temporarily unavailable. Try again.');
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }, pageNumber === 1 ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [kind, feed, pageNumber, language, year, genre, relatedId, query, submittedQuery, source, retryCount]);

  function changeKind(value: Kind) { setKind(value); setFeed('trending'); setGenre(''); setRelatedId(''); setPageNumber(1); setPage(null); updateUrl({ type: value === 'tv' ? 'series' : 'movie', kind: null, feed: 'trending', genre: null, id: null }, true); }
  function changeFeed(value: Feed) { setFeed(value); setPageNumber(1); setPage(null); updateUrl({ feed: value, genre: null, id: null }, true); }
  const shownFeeds = feeds.filter(item => feedByKind[kind].includes(item.value));
  const candidates = page?.data ?? [];
  return <div className="cn-catalog-root space-y-6">
    <nav aria-label={copy("Catalog type")} className="flex flex-wrap gap-2"><Link href="/discover?type=movie" className="min-h-10 rounded-lg border border-blue-400/50 px-3 py-2 text-sm text-blue-100">{copy('Movies & TV')}</Link><Link href="/discover?type=anime" className="min-h-10 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300">{copy('Anime & manga')}</Link><Link href="/discover?type=book" className="min-h-10 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300">{copy('Books')}</Link></nav>
    <section aria-label={copy("Movie and TV discovery")} className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5">
      <div className="flex flex-wrap gap-2" role="group" aria-label={copy("Media type")}>
        {(['movie', 'tv'] as const).map(value => <button key={value} type="button" aria-pressed={kind === value} onClick={() => changeKind(value)} className={`min-h-11 rounded-xl border px-5 text-sm font-semibold ${kind === value ? 'border-blue-400 bg-blue-500/15 text-blue-100' : 'border-slate-700 text-slate-300'}`}>{value === 'movie' ? copy('Movies') : copy('TV shows')}</button>)}
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="min-w-0"><span className="mb-2 block text-sm font-semibold text-slate-300">{copy('Discover')}</span><AppSelect ariaLabel={copy("Discover feed")} value={feed} onValueChange={value => changeFeed(value as Feed)} options={shownFeeds.map(item => ({ ...item, label: item.value === 'for_you' ? copy('For you (personalized)') : copy(item.label) }))}/></label>
        <label className="min-w-0"><span className="mb-2 block text-sm font-semibold text-slate-300">{copy('Language')}</span><AppSelect ariaLabel={copy("Metadata language")} value={language} onValueChange={value => { setLanguageOverride(value as typeof language); setPageNumber(1); updateUrl({ language: value }); }} options={[{ value: 'en', label: copy('English') }, { value: 'ru', label: copy('Russian') }, { value: 'original', label: copy('Original metadata') }]}/></label>
        <label className="min-w-0"><span className="mb-2 block text-sm font-semibold text-slate-300">{copy('Year')} <span className="font-normal text-slate-500">{copy('(title search and genre feed)')}</span></span><input aria-label={copy("Release year")} inputMode="numeric" maxLength={4} value={year} onChange={event => { const value = event.target.value.replace(/\D/g, '').slice(0, 4); setYear(value); setPageNumber(1); setPage(null); updateUrl({ year: value || null }); }} placeholder={copy("Any year")} className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-slate-100"/></label>
        <form className="min-w-0" onSubmit={event => { event.preventDefault(); setSubmittedQuery(query.trim()); setPageNumber(1); setPage(null); updateUrl({ q: query.trim(), submitted: query.trim() || null }, true); }}><label className="mb-2 block text-sm font-semibold text-slate-300" htmlFor="movie-tv-search">{copy('Search title')}</label><div className="flex gap-2"><input id="movie-tv-search" aria-label={copy("Search titles")} value={query} onChange={event => { setQuery(event.target.value); setSubmittedQuery(''); setPageNumber(1); if (source === 'local') setPage(null); updateUrl({ q: event.target.value.trim(), submitted: null }); }} placeholder={copy("Search movies and TV")} className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-slate-100"/><button type="submit" disabled={!query.trim() || source === 'local'} className="min-h-11 rounded-xl bg-blue-500 px-4 text-sm font-semibold text-white disabled:opacity-50">{copy('Search')}</button></div><span className="mt-1 block text-xs text-slate-500">{copy('Local catalog searches as you type. TMDB and Wikidata searches start when you press Search.')}</span></form>
      </div>
      <details className="cn-catalog-options"><summary>{copy('Advanced sources & filters')}</summary><div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label><span className="mb-2 block text-sm text-slate-300">{copy('Catalog source')}</span><AppSelect ariaLabel={copy("Catalog source")} value={source} onValueChange={value => { setSource(value as typeof source); setSubmittedQuery(''); setPageNumber(1); setPage(null); updateUrl({ source: value, submitted: null }); }} options={[{ value: 'primary', label: copy('Unified search (Local + Wikidata + TMDB)') }, { value: 'local', label: copy('Local catalog only') }, { value: 'wikidata', label: copy('Wikidata') }, { value: 'tmdb', label: copy('TMDB') }]}/></label>
        {feed === 'genre' ? <label><span className="mb-2 block text-sm text-slate-300">{copy('Genre')}</span><AppSelect ariaLabel={copy("Genre")} value={genre || 'all'} onValueChange={value => { const selectedGenre = value === 'all' ? '' : value; setGenre(selectedGenre); setPageNumber(1); setPage(null); updateUrl({ genre: selectedGenre || null }); }} options={[{ value: 'all', label: copy('Choose a genre') }, ...genreOptions[kind].map(option => ({ ...option, label: copy(option.label) }))]}/></label> : null}
      </div></details>
      {source !== 'tmdb' && !query.trim() ? <p className="text-xs leading-5 text-slate-400">{copy('Enter a title above to search the selected catalog source. Feed browsing uses TMDB.')}</p> : null}
      {feed === 'for_you' ? <p className="text-xs leading-5 text-slate-400">{copy('Personalized movie and TV suggestions use your saved ratings and watch history. This feed is optional.')}</p> : null}
    </section>
    {loading && !page ? <ActionFeedback tone="pending">{copy('Loading titles…')}</ActionFeedback> : null}
    {error ? <ActionFeedback tone="error"><p>{error}</p><button type="button" onClick={() => setRetryCount(value => value + 1)} className="mt-3 min-h-11 rounded-xl border border-slate-700 px-4">{copy('Retry')}</button></ActionFeedback> : null}
    {!query.trim() && feed === 'genre' && !genre ? <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-center text-sm text-slate-400">{copy('Choose a genre to see titles.')}</p> : null}
    {!query.trim() && (feed === 'similar' || feed === 'recommendations') && !relatedId ? <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-center text-sm text-slate-400">{copy('Open a title preview and choose similar titles or recommendations.')}</p> : null}
    {page && candidates.length === 0 && !loading ? <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-center text-sm text-slate-400">{copy('No titles found. Try another feed or filter.')}</p> : null}
    {candidates.length > 0 ? <section aria-label={copy("Discovery results")} aria-busy={loading}><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">{candidates.map(item => { const owned = getOwnedCatalogItem(item, ownedItems); return <article key={item.id} className="min-w-0 rounded-xl border border-slate-800 bg-slate-900 p-2">
      <button type="button" onClick={() => setSelected(item)} aria-label={copy('Preview {value0}', { value0: item.title })} className="block w-full min-w-0 text-left hover:border-blue-400/50">
      <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-slate-950"><CatalogPoster item={item}/></div>
      <span className="mt-2 block line-clamp-2 min-h-10 text-sm font-semibold">{item.title}</span>{item.tmdb?.originalTitle && item.tmdb.originalTitle !== item.title ? <span className="mt-1 block line-clamp-1 text-xs text-slate-400">{item.tmdb.originalTitle}</span> : null}<span className="mt-1 block text-xs text-slate-400">{item.year ?? copy('Year unknown')} · {copy(item.type)}</span>
      </button>{owned ? <div className="mt-2 space-y-2"><Link href={`/items/${owned.id}`} className="block min-h-10 rounded-lg border border-slate-700 px-3 py-2 text-center text-sm text-blue-200">{copy('Open saved title')}</Link><AddToListButton itemId={owned.id} itemTitle={owned.title} lists={lists}/></div> : null}</article>; })}</div>{page?.hasMore ? <button type="button" disabled={loading} onClick={() => setPageNumber(value => value + 1)} className="mx-auto mt-6 flex min-h-12 rounded-xl border border-slate-700 px-6 py-3 disabled:opacity-50">{loading ? copy('Loading…') : copy('Show more')}</button> : null}</section> : null}
    {selected ? <CatalogPreview candidate={selected} ownedItem={getOwnedCatalogItem(selected, ownedItems)} metadataLanguage={language} onClose={() => setSelected(null)} onDiscoverRelated={(nextFeed, candidateId) => { const id = candidateId.split(':').at(-1) ?? ''; const relatedKind = selected.tmdb?.mediaType === 'tv' ? 'tv' : 'movie'; setKind(relatedKind); setFeed(nextFeed); setSource('tmdb'); setQuery(''); setSubmittedQuery(''); setRelatedId(id); setPageNumber(1); setPage(null); setSelected(null); updateUrl({ type: relatedKind === 'tv' ? 'series' : 'movie', feed: nextFeed, id, source: 'tmdb', q: null, submitted: null }, true); }}/> : null}
  </div>;
}
