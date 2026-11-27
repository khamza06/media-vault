'use client'

import type { MediaItem } from '../lib/media'
import { formatLocalizedProgress } from '../lib/media-form-labels'
import { useLocale } from './LocaleProvider'

export default function ProgressIndicator({ item }: { item: MediaItem }) {
  const { t, locale } = useLocale()
  if (item.totalProgress === null || !Number.isFinite(item.totalProgress) || item.totalProgress <= 0) return null
  const progress = Math.max(0, Math.min(Number.isFinite(item.progress) ? item.progress : 0, item.totalProgress))
  return (
    <div role="progressbar" aria-label={t('card.progress', { title: item.title })} aria-valuemin={0}
      aria-valuemax={item.totalProgress} aria-valuenow={progress}
      aria-valuetext={formatLocalizedProgress(locale, { ...item, progress })}
      className="mt-2 h-1 overflow-hidden rounded-xl bg-slate-800">
      <div className="h-full rounded-xl bg-blue-400/80" style={{ width: `${progress / item.totalProgress * 100}%` }} />
    </div>
  )
}
