'use client'

import type { BookEdition } from '../../lib/book-catalog-types'
import { useV13Copy } from '../useV13Copy'

export default function BookEditionFacts({ edition }: { edition: BookEdition }) {
  const copy = useV13Copy()
  const fields = [
    ['ISBN-13', edition.isbn13, edition.provenance.isbn],
    ['ISBN-10', edition.isbn10, edition.provenance.isbn],
    ['Publisher', edition.publisher, edition.provenance.publisher],
    ['Publication date', edition.publicationDate, edition.provenance.publicationDate],
    ['Language', edition.language, edition.provenance.language],
    ['Format', edition.format, edition.provenance.format],
    ['Page count', edition.pageCount, edition.provenance.pageCount],
  ] as const
  return <dl className="grid gap-3 text-sm sm:grid-cols-2">
    {fields.filter(([, value]) => value !== null).map(([label, value, provenance]) => (
      <div key={label} className="min-w-0">
        <dt className="text-xs text-slate-400">{copy(label)}</dt>
        <dd className="break-words">{value}{provenance ? <span className="sr-only"> · {copy('Local Catalog')}</span> : null}</dd>
      </div>
    ))}
  </dl>
}
