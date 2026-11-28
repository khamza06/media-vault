'use client';
import { useV13Copy } from './useV13Copy';
import Image from 'next/image';
export default function ProviderCredits() {
    const copy = useV13Copy();
    return (<footer aria-labelledby="provider-credits-heading" className="mx-auto mt-10 w-full max-w-7xl border-t border-white/10 px-4 py-6 text-xs leading-5 text-slate-400 sm:px-6 lg:px-8">

      <h2 id="provider-credits-heading" className="font-semibold text-slate-300">

        {copy("Credits")}

      </h2>

      <p className="mt-2">{copy("Open Library access is disabled pending rights and attribution review.")}</p>

      <p className="mt-2">

        <a className="underline decoration-slate-500 underline-offset-2 hover:text-white" href="https://www.themoviedb.org/faq/api" target="_blank" rel="noreferrer">{copy("This product uses the TMDB API but is not endorsed or certified by TMDB.")}</a>

      </p>

      <p className="mt-1"><a className="underline decoration-slate-500 underline-offset-2 hover:text-white" href="https://www.themoviedb.org/about/logos-attribution" target="_blank" rel="noreferrer">{copy("This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.")}</a></p>

      <p className="mt-1">

        {copy("Movie and TV data:")} <a className="inline-flex items-center align-middle" href="https://www.themoviedb.org" target="_blank" rel="noreferrer" aria-label={copy("The Movie Database (TMDB)")}><Image src="/tmdb-blue-short.svg" alt={'TMDB'} width={137} height={18} className="h-[18px] w-auto"/></a>.

        {' '}{copy('Book catalog:')} <a className="underline decoration-slate-500 underline-offset-2 hover:text-white" href="https://openlibrary.org" target="_blank" rel="noreferrer">{'Open Library'}</a>.

      </p>

      <p className="mt-2">{copy('Legacy metadata with unverified rights is hidden. Personal tracking is preserved.')}</p>

      <p className="mt-2"><a className="underline" href="https://www.wikidata.org/wiki/Wikidata:Licensing" target="_blank" rel="noreferrer">{copy('Structured discovery data: Wikidata (CC0). Curator review is required for shared catalog admission.')}</a></p>

    </footer>);
}
