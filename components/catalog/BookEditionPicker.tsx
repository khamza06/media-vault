'use client'

import { useEffect, useRef, useState } from 'react'
import type { BookCatalogData, BookEdition } from '../../lib/book-catalog-types'
import { fetchCatalogPage } from '../../lib/catalog-client'
import type { MetadataLanguage } from '../../lib/metadata-language'
import BookEditionFacts from './BookEditionFacts'
import { useV13Copy } from '../useV13Copy'

export default function BookEditionPicker({ book, selected, onSelect, language }: {
  book: BookCatalogData
  selected: BookEdition | null
  onSelect: (edition: BookEdition) => void
  language: MetadataLanguage
}) {
  const copy = useV13Copy()
  const [list, setList] = useState(book.editions)
  const [page, setPage] = useState(0)
  const [hasMore, setHasMore] = useState(book.hasMoreEditions)
  const [exactOnly, setExactOnly] = useState(Boolean(book.exactIsbn))
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const requestRef = useRef<AbortController | null>(null)
  useEffect(() => () => requestRef.current?.abort(), [])
  async function loadMore() {
    if (requestRef.current) return
    const controller = new AbortController()
    requestRef.current = controller
    setLoading(true)
    setError('')
    const next = exactOnly ? 1 : page + 1
    try {
      const result = await fetchCatalogPage({
        type: 'book', source: 'local-only', query: '', page: next, metadataLanguage: language,
        bookWorkId: book.workId.slice('local:'.length),
      }, controller.signal)
      if (controller.signal.aborted) return
      const match = result.data[0]?.book
  if (!match || match.workId !== book.workId) throw new Error('Missing work')
      setList(current => [...new Map([...current, ...match.editions].map(edition => [edition.id, edition])).values()])
      setPage(next)
      setExactOnly(false)
      setHasMore(result.hasMore)
    } catch {
      if (!controller.signal.aborted) setError(copy('Could not load more editions. Your selection is still available.'))
    } finally {
      if (!controller.signal.aborted) {
        requestRef.current = null
        setLoading(false)
      }
    }
  }
  return <section aria-label={copy('Book editions')} className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
    <h3 className="text-sm font-semibold">{copy('Editions')}</h3>
    {list.length ? <select aria-label={copy('Choose an edition')} value={selected?.id ?? ''} onChange={event => {
      const found = list.find(edition => edition.id === event.target.value)
      if (found) onSelect(found)
    }} className="min-h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100">
      <option value="" disabled>{copy('Choose an edition')}</option>
      {list.map((edition, index) => <option key={edition.id} value={edition.id}>
        {[edition.title, edition.publicationDate, edition.publisher, edition.format, edition.language,
          edition.isbn13 ? 'ISBN ' + edition.isbn13 : `Edition ${index + 1}`].filter(Boolean).join(' · ')}
      </option>)}
    </select> : <p className="text-sm text-slate-400">{copy('No verified editions are available in the Local Catalog.')}</p>}
    {selected ? <BookEditionFacts edition={selected}/> : null}
    {error ? <p role="alert" className="text-sm text-amber-200">{error}</p> : null}
    {hasMore || exactOnly ? <button type="button" disabled={loading} onClick={() => void loadMore()}
      className="min-h-11 rounded-lg border border-slate-700 px-3 text-sm text-blue-200 disabled:opacity-60">
      {loading ? copy('Loading editions…') : exactOnly ? copy('Browse all editions') : copy('Show more editions')}
    </button> : null}
  </section>
}
