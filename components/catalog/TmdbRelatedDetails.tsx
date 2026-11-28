'use client'

import { useEffect, useRef, useState } from 'react'
import type { CatalogSearchCandidate } from '../../lib/catalog-types'
import type { MetadataLanguage } from '../../lib/metadata-language'
import { useMetadataPreferences } from '../MetadataPreferencesProvider'
import { SafeMediaImg } from '../SafeMediaImage'
import { useV13Copy } from '../useV13Copy'

type RelatedDetails =
  | { episodes: { id: number; name: string; episodeNumber: number; airDate: string | null; overview: string }[] }
  | { parts: { id: number; title: string; releaseDate: string | null; posterUrl: string }[] }

export default function TmdbRelatedDetails({ candidate, metadataLanguage: languageOverride }: {
  candidate: CatalogSearchCandidate
  metadataLanguage?: MetadataLanguage
}) {
  const copy = useV13Copy()
  const { metadataLanguage: preferredLanguage } = useMetadataPreferences()
  const metadataLanguage = languageOverride ?? preferredLanguage
  const [data, setData] = useState<RelatedDetails | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const request = useRef<AbortController | null>(null)
  const tmdb = candidate.tmdb
  useEffect(() => () => request.current?.abort(), [])

  async function load(kind: 'season' | 'collection', id: string, season?: number) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setFailed(false)
    setData(null)

    const params = new URLSearchParams({ kind, id, language: metadataLanguage })
    if (season !== undefined) params.set('season', String(season))
    try {
      const response = await fetch(`/api/catalog-related-details?${params}`, { signal: controller.signal, cache: 'no-store' })
      if (!response.ok) throw new Error(copy('Related details unavailable'))
      const result = await response.json() as { data: RelatedDetails }
      if (!controller.signal.aborted) setData(result.data)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  if (!tmdb?.seasons?.length && !tmdb?.collectionId) return null

  return (
    <section aria-label={copy('TMDB episodes and collection')} className="space-y-2">
      {tmdb.seasons?.length ? (
        <div className="flex flex-wrap gap-2">
          {tmdb.seasons.map(season => (
            <button key={season.seasonNumber} type="button" className="min-h-11 rounded-lg border border-slate-700 px-3 text-xs" onClick={() => void load('season', candidate.id, season.seasonNumber)}>
              {season.name || copy('Season {value0}', { value0: season.seasonNumber })} · {season.episodeCount} {copy('episodes')}
            </button>
          ))}
        </div>
      ) : null}
      {tmdb.collectionId ? (
        <button type="button" className="min-h-11 rounded-lg border border-slate-700 px-3 text-xs" onClick={() => void load('collection', String(tmdb.collectionId))}>
          {copy('View {value0}', { value0: tmdb.collection || copy('collection') })}
        </button>
      ) : null}
      {loading ? <p role="status" className="text-sm">{copy('Loading details…')}</p> : null}
      {failed ? <p role="alert" className="text-sm text-amber-200">{copy('TMDB details are unavailable.')}</p> : null}
      {data ? <ul aria-label={copy('episodes' in data ? 'Episodes' : 'Collection titles')} className="max-h-60 space-y-2 overflow-auto text-sm">
        {'episodes' in data ? data.episodes.map(episode => (
          <li key={episode.id} className="rounded-lg border border-slate-800 p-2">
            <div>{episode.episodeNumber}. {episode.name}{episode.airDate ? ` · ${episode.airDate}` : ''}</div>
            {episode.overview ? <p className="mt-1 line-clamp-3 text-slate-400">{episode.overview}</p> : null}
          </li>
        )) : data.parts.map(part => (
          <li key={part.id} className="flex items-center gap-2 rounded-lg border border-slate-800 p-2">
            {part.posterUrl ? <SafeMediaImg metadataUsage="provider-preview" src={part.posterUrl} alt="" loading="lazy" className="h-11 w-8 rounded object-cover" /> : null}
            <span>{part.title}{part.releaseDate ? ` · ${part.releaseDate.slice(0, 4)}` : ''}</span>
          </li>
        ))}
      </ul> : null}
    </section>
  )
}
