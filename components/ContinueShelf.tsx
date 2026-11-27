'use client'

import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight, Play } from 'lucide-react'
import { useState } from 'react'

import { getContinueItems } from '../lib/continue-items'
import { translateType } from '../lib/i18n'
import type { MediaItem } from '../lib/media'
import { formatLocalizedProgress } from '../lib/media-form-labels'
import type { AddToListOption } from './lists/AddToListButton'
import ProgressIndicator from './ProgressIndicator'
import ShelfItemCard from './ShelfItemCard'
import { useLocale } from './LocaleProvider'

type ContinueShelfProps = {
  items: MediaItem[]
  listOptions: AddToListOption[]
  busyIds: Record<string, boolean>
  errorIds: Record<string, boolean>
  onIncrement: (item: MediaItem) => void
  returnTo: string
}

export default function ContinueShelf({
  items, listOptions, busyIds, errorIds, onIncrement, returnTo,
}: ContinueShelfProps) {
  const { t } = useLocale()
  const [featured, ...rest] = getContinueItems(items)
  if (!featured) return null

  return (
    <>
      <FeaturedEntry key={featured.imageUrl ?? featured.id} item={featured} returnTo={returnTo} />
      {rest.length > 0 && <section aria-labelledby="continue-heading">
        <div className="phase-one-section-heading">
          <h2 id="continue-heading">{t('library.inProgress')}</h2>
          <Link href="/library" className="phase-one-text-link">{t('nav.library')} <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
        </div>
        <div className="phase-one-continue-grid">
          {rest.slice(0, 4).map((item) => (
            <ShelfItemCard
              key={item.id}
              item={item}
              layout="landscape"
              listOptions={listOptions}
              onIncrement={onIncrement}
              progressBusy={Boolean(busyIds[item.id])}
              progressError={Boolean(errorIds[item.id])}
              returnTo={returnTo}
            />
          ))}
        </div>
      </section>}
    </>
  )
}

function FeaturedEntry({ item, returnTo }: { item: MediaItem; returnTo: string }) {
  const { locale, t } = useLocale()
  const [imageFailed, setImageFailed] = useState(false)

  return (
    <section className="phase-one-hero" aria-labelledby="featured-title">
      {item.imageUrl && !imageFailed ? (
        <div className="phase-one-hero-art">
          <Image
            src={item.imageUrl}
            alt=""
            fill
            sizes="(max-width: 767px) 100vw, 650px"
            className="object-cover object-[center_38%]"
            onError={() => setImageFailed(true)}
          />
        </div>
      ) : <Play aria-hidden="true" className="phase-one-hero-fallback" />}
      <div className="phase-one-hero-copy">
        <p className="phase-one-kicker">{t('library.continue')}</p>
        <h2 id="featured-title">{item.title}</h2>
        <p className="text-slate-300">{translateType(locale, item.type)}</p>
        <div className="mt-3 max-w-xs text-sm text-slate-300">
          <ProgressIndicator item={item} />
          <p className="mt-1">{formatLocalizedProgress(locale, item)}</p>
        </div>
        <Link href={{ pathname: `/items/${item.id}`, query: { returnTo } }} className="phase-one-primary mt-4">
          <ArrowRight aria-hidden="true" className="h-4 w-4" />
          {t('catalog.openItem')}
        </Link>
      </div>
    </section>
  )
}
