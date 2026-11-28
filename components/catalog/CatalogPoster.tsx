'use client'

import { useState } from 'react'
import type { CatalogSearchCandidate } from '../../lib/catalog-types'
import { getAllowedMediaImageUrl } from '../../lib/media-image-policy'
import CoverPlaceholder from '../CoverPlaceholder'
import { SafeMediaImg } from '../SafeMediaImage'
import { translateType } from '../../lib/i18n'
import { useLocale } from '../LocaleProvider'

export default function CatalogPoster({ item }: { item: Pick<CatalogSearchCandidate, 'imageUrl' | 'title' | 'type'> }) {
  const src = getAllowedMediaImageUrl(item.imageUrl)
  const { locale } = useLocale()
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (!src || src === failedSrc) {
    return <CoverPlaceholder title={item.title} type={translateType(locale, item.type)} />
  }

  return (
    <SafeMediaImg metadataUsage="provider-preview" src={src} alt="" loading="lazy"
      className="h-full w-full object-cover" onError={() => setFailedSrc(src)} />
  )
}
