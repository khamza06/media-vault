'use client'

import { formatProgressValue, type MediaItem } from '../../lib/media'
import { useLocale } from '../LocaleProvider'

type ProgressItem = Pick<MediaItem, 'progress' | 'title' | 'totalProgress' | 'type'> & { volumeProgress?: number | null }

export default function MediaProgressBar({ item, className = 'mt-2' }: { item: ProgressItem; className?: string }) {
  const { locale, t } = useLocale()
  if (item.totalProgress === null || !Number.isFinite(item.totalProgress) || item.totalProgress <= 0) return null
  const progress = Math.max(0, Math.min(Number.isFinite(item.progress) ? item.progress : 0, item.totalProgress))
  return <div role="progressbar" aria-label={t('card.progress', { title: item.title })} aria-valuemin={0} aria-valuemax={item.totalProgress}
    aria-valuenow={progress} aria-valuetext={formatProgressValue({ ...item, progress }, locale)}
    className={`${className} h-1 overflow-hidden rounded-xl bg-slate-800`}>
    <div className="h-full rounded-xl bg-blue-400/80" style={{ width: `${progress / item.totalProgress * 100}%` }}/>
  </div>
}
