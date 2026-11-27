'use client'

import Link from 'next/link'
import { BookOpen, Clapperboard, Library, MonitorPlay, Sparkles, Tv } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

import { useProgressUpdates } from './useProgressUpdates'
import { useBulkDeleteRequest } from './useBulkDeleteRequest'
import { dispatchOpenAddModal } from '../lib/add-modal-events'
import type { DiscoverRecommendation } from '../lib/home-signals'
import {
  defaultLibraryFilters,
  filterAndSortMediaItems,
  getLibraryFiltersFromSearchParams,
  hasActiveLibraryFilters,
  hasSourceMetadata,
  type LibraryFilters,
  writeLibraryFiltersToSearchParams,
} from '../lib/library-filters'
import type { MediaItem } from '../lib/media'
import { shelfDefinitions } from '../lib/shelves'
import { getMediaCardGridClassName } from '../lib/media-card-grid'
import { applyBulkItemChange } from '../lib/bulk-item-changes'
import { getShelfDisplay } from '../lib/library-display'
import { useLocale } from './LocaleProvider'
import BulkItemActions from './BulkItemActions'
import { BulkDeleteConfirmDialog, BulkSelectionToolbar } from './BulkSelectionControls'
import ContinueShelf from './ContinueShelf'
import DiscoverRecommendationCard from './DiscoverRecommendationCard'
import RecommendationCarousel from './RecommendationCarousel'
import LibraryFilterControls from './LibraryFilterControls'
import SetupChecklist, { type SetupChecklistState } from './onboarding/SetupChecklist'
import type { AddToListOption } from './lists/AddToListButton'
import ShelfItemCard from './ShelfItemCard'
import LibraryTools from './LibraryTools'
import RecentProgressActivity from './RecentProgressActivity'
import { useLibraryReturnScroll } from './useLibraryReturnScroll'
import { useVaultPreferences } from './VaultPreferencesProvider'

const shelfIcons = {
  anime: Tv,
  'manga-family': Library,
  movies: Clapperboard,
  series: MonitorPlay,
  books: BookOpen,
} as const

const DISMISSED_DISCOVER_RECOMMENDATIONS_KEY = 'media-vault-dismissed-ai-discover'

export default function HomeShelvesView({
  screen = 'library',
  items,
  listOptions,
  onboardingState,
  recommendations,
}: {
  screen?: 'home' | 'library'
  items: MediaItem[]
  listOptions: AddToListOption[]
  onboardingState: SetupChecklistState
  recommendations: DiscoverRecommendation[]
}) {
  const { locale, t } = useLocale()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { libraryView: displayView } = useVaultPreferences()
  const isHome = screen === 'home'
  const [liveItems, setLiveItems] = useState(items)
  const { busyIds, errorIds, handleIncrement } = useProgressUpdates(setLiveItems)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false)
  const { isDeleting: isBulkDeleting, error: bulkDeleteError, setError: setBulkDeleteError, deleteSelected } = useBulkDeleteRequest({
    onDeleted(ids) {
      setLiveItems((current) => current.filter((item) => !ids.has(item.id)))
      setSelectedIds((current) => new Set([...current].filter((id) => !ids.has(id))))
    },
    onComplete() { setSelectionMode(false); setIsBulkDeleteOpen(false) },
  })
  const [dismissedRecommendations, setDismissedRecommendations] = useState<Set<string>>(
    () => new Set()
  )
  const filters = useMemo(() => getLibraryFiltersFromSearchParams(searchParams), [searchParams])
  const selectionFilterKey = JSON.stringify(filters)
  const currentQuery = searchParams.toString()
  const currentReturnTo = currentQuery ? `${pathname}?${currentQuery}` : pathname
  useLibraryReturnScroll(currentReturnTo)

  useEffect(() => {
    setLiveItems(items)
  }, [items])

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(DISMISSED_DISCOVER_RECOMMENDATIONS_KEY)
      const parsed = stored ? (JSON.parse(stored) as unknown) : []

      if (Array.isArray(parsed)) {
        setDismissedRecommendations(
          new Set(parsed.filter((value): value is string => typeof value === 'string'))
        )
      }
    } catch {
      setDismissedRecommendations(new Set())
    }
  }, [])

  const showSourceFilter = useMemo(() => hasSourceMetadata(liveItems), [liveItems])

  const updateFilterUrl = useCallback(
    (nextFilters: LibraryFilters) => {
      const params = writeLibraryFiltersToSearchParams(
        new URLSearchParams(searchParams.toString()),
        nextFilters,
        { includeSource: showSourceFilter }
      )
      const query = params.toString()

      // Every filter applies to the already-loaded owner collection.
      window.history.replaceState(null, '', query ? `${pathname}?${query}` : pathname)
    },
    [pathname, searchParams, showSourceFilter]
  )

  useEffect(() => {
    if (!showSourceFilter && filters.source !== 'all') {
      updateFilterUrl({ ...filters, source: 'all' })
    }
  }, [filters, showSourceFilter, updateFilterUrl])

  useEffect(() => {
    if (selectionMode) {
      setSelectedIds(new Set())
    }
  }, [selectionFilterKey, selectionMode, displayView])

  const filteredItems = useMemo(
    () => filterAndSortMediaItems(liveItems, filters, { enableSourceFilter: showSourceFilter }),
    [filters, liveItems, showSourceFilter]
  )

  const totalCount = liveItems.length
  const visibleCount = filteredItems.length

  const completedUniverse = useMemo(() => {
    const groups = [
      { label: 'manga-family', match: (item: MediaItem) => ['Manga', 'Manhwa', 'Manhua'].includes(item.type) },
      { label: 'anime', match: (item: MediaItem) => item.type === 'Anime' },
      { label: 'movies', match: (item: MediaItem) => item.type === 'Movie' },
      { label: 'series', match: (item: MediaItem) => item.type === 'TV Series' },
      { label: 'books', match: (item: MediaItem) => item.type === 'Book' },
    ] as const

    return groups.map((group) => {
      const groupItems = filteredItems.filter(group.match)
      const completed = groupItems.filter(isCompletedItem).length
      const total = groupItems.length
      const completionRate = total > 0 ? Math.round((completed / total) * 100) : null

      return { completed, completionRate, label: group.label, total }
    })
  }, [filteredItems])

  const sortedShelves = useMemo(() => {
    return shelfDefinitions
      .map((shelf) => {
        const shelfItems = filteredItems
          .filter((item) => shelf.types.some((type) => type === item.type))

        const shelfUpdatedAt = shelfItems.reduce((latest, item) => Math.max(latest, Date.parse(item.lastProgressAt ?? item.lastActivityAt ?? item.createdAt ?? '') || 0), 0)

        return {
          ...shelf,
          totalCount: shelfItems.length,
          updatedAt: shelfUpdatedAt,
        }
      })
      .sort((left, right) => right.updatedAt - left.updatedAt)
  }, [filteredItems])

  const ownedRecommendationItems = useMemo(() => {
    const byTitleAndType = new Map<string, MediaItem>()
    const byExternalId = new Map<string, MediaItem>()

    for (const item of liveItems) {
      byTitleAndType.set(getRecommendationTitleTypeKey(item.title, item.type), item)

      if (item.externalSource && item.externalId) {
        byExternalId.set(`${item.externalSource.toLowerCase()}::${item.externalId}`, item)
      }
    }

    return { byExternalId, byTitleAndType }
  }, [liveItems])
  const visibleRecommendations = useMemo(
    () =>
      recommendations.filter(
        (recommendation) => !dismissedRecommendations.has(getRecommendationKey(recommendation))
      ),
    [dismissedRecommendations, recommendations]
  )

  function toggleSelection(item: MediaItem) {
    setSelectedIds((current) => {
      const next = new Set(current)

      if (next.has(item.id)) {
        next.delete(item.id)
      } else {
        next.add(item.id)
      }

      return next
    })
  }

  function cancelSelectionMode() {
    setBulkDeleteError(null)
    setIsBulkDeleteOpen(false)
    setSelectionMode(false)
    setSelectedIds(new Set())
  }

  function dismissRecommendation(recommendation: DiscoverRecommendation) {
    const key = getRecommendationKey(recommendation)

    setDismissedRecommendations((current) => {
      const next = new Set(current)
      next.add(key)

      try {
        window.localStorage.setItem(
          DISMISSED_DISCOVER_RECOMMENDATIONS_KEY,
          JSON.stringify([...next])
        )
      } catch {}

      return next
    })
  }

  function getOwnedRecommendationItem(recommendation: DiscoverRecommendation) {
    const [, externalId] = recommendation.id.split(':')
    const externalMatch = externalId
      ? ownedRecommendationItems.byExternalId.get(`anilist::${externalId}`)
      : null

    if (externalMatch) {
      return externalMatch
    }

    return (
      ownedRecommendationItems.byTitleAndType.get(
        getRecommendationTitleTypeKey(recommendation.title, recommendation.type)
      ) ?? null
    )
  }

  function confirmBulkDelete() { void deleteSelected([...selectedIds]) }

  const selectionToolbar = (
    <BulkSelectionToolbar
          isDeleting={isBulkDeleting || Object.keys(busyIds).length > 0}
          isSelectionMode={selectionMode}
          onCancelSelection={cancelSelectionMode}
          onClearSelection={() => setSelectedIds(new Set())}
          onRequestDelete={() => {
            setBulkDeleteError(null)
            setIsBulkDeleteOpen(true)
          }}
          onSelectAllVisible={() => setSelectedIds(new Set(filteredItems.map((item) => item.id)))}
          onStartSelection={() => {
            setBulkDeleteError(null)
            setSelectionMode(true)
          }}
          selectedCount={selectedIds.size}
          visibleCount={visibleCount}
    />
  )

  const shelfLinks = sortedShelves.map((shelf) => {
    const Icon = shelfIcons[shelf.key]
    return <Link key={shelf.key} href={getShelfHref(shelf.slug, currentQuery)}>
      <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
      <span>{getShelfDisplay(locale, shelf.key).label}</span>
      <span className="ml-auto text-sm text-slate-400">{shelf.totalCount}</span>
    </Link>
  })

  return (
    <div className={isHome ? 'min-w-0' : 'phase-one-index'}>
      {!isHome && <nav className="phase-one-index-nav" aria-labelledby="index-shelves">
        <h2 id="index-shelves">{t('library.shelves')}</h2>
        <div className="phase-one-shelf-links">{shelfLinks}</div>
      </nav>}
      <div className={isHome ? 'min-w-0 space-y-8' : 'min-w-0 space-y-4'}>
        {isHome && totalCount > 0 ? <ContinueShelf
          items={filteredItems} listOptions={listOptions} busyIds={busyIds} errorIds={errorIds}
          onIncrement={handleIncrement} returnTo={currentReturnTo}
        /> : null}

        {isHome ? (
          <section aria-labelledby="phase-one-shelves" className="min-w-0">
            <div className="phase-one-section-heading">
              <h2 id="phase-one-shelves">{t('library.shelves')}</h2>
              <Link href="/library" className="phase-one-text-link">{t('nav.library')} <span aria-hidden="true">→</span></Link>
            </div>
            {totalCount > 0 ? <div className="phase-one-shelf-links">
              {shelfLinks}
            </div> : <section className="phase-one-empty">
              <p>{t('library.noItemsYet')}</p>
              <button type="button" onClick={() => dispatchOpenAddModal()} className="phase-one-primary">{t('common.addNew')}</button>
            </section>}
          </section>
        ) : <section className="min-w-0 space-y-4">
          <LibraryFilterControls
            actions={!selectionMode ? selectionToolbar : null}
            filters={filters}
            onChange={updateFilterUrl}
            showSourceFilter={showSourceFilter}
            indexLayout
            totalCount={totalCount}
            visibleCount={visibleCount}
          />

          {selectionMode ? selectionToolbar : null}
          {selectionMode ? <BulkItemActions items={liveItems.filter((item) => selectedIds.has(item.id))}
            lists={listOptions} onDone={cancelSelectionMode}
            onUpdated={(change, ids) => setLiveItems((current) => applyBulkItemChange(current, change, ids))} /> : null}
          <LibraryTools indexLayout filters={filters} items={filteredItems} returnTo={currentReturnTo} selectionActive={selectionMode} />
        </section>}

        {!isHome && (totalCount === 0 ? (
          <SetupChecklist state={onboardingState} variant="empty" />
        ) : visibleCount === 0 ? (
          <section className="glass-panel-soft flex min-h-[260px] flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-white/10 px-6 text-center">
            <Sparkles className="h-8 w-8 text-slate-500" />
            <div>
              <h3 className="text-xl font-semibold text-white">{t('library.noMatches')}</h3>
              <p className="mt-2 max-w-md text-sm text-slate-400">
                {t('library.tryFilters')}
              </p>
            </div>
            {hasActiveLibraryFilters(filters) ? (
              <button
                type="button"
                onClick={() => updateFilterUrl(defaultLibraryFilters)}
                className="min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-100 transition hover:border-blue-400/40"
              >
                {t('library.clearFilters')}
              </button>
            ) : null}
          </section>
        ) : (
          <>
            {totalCount < 3 ? (
              <SetupChecklist state={onboardingState} variant="compact" />
            ) : null}
            <section aria-label={t('library.itemsRegion')} className={displayView === 'table' ? 'phase-one-index-rows' : getMediaCardGridClassName(displayView)}>
                {filteredItems.map((item) => (
                  <ShelfItemCard key={item.id} item={item} layout={displayView === 'table' ? 'row' : 'grid'}
                    density={displayView === 'compact' ? 'compact' : 'comfortable'} listOptions={listOptions}
                    onIncrement={handleIncrement} progressBusy={Boolean(busyIds[item.id])} progressError={Boolean(errorIds[item.id])}
                    isSelected={selectedIds.has(item.id)} isSelectionMode={selectionMode}
                    onToggleSelection={toggleSelection} returnTo={currentReturnTo} />
                ))}
            </section>
          </>
        ))}

        {isHome && <RecentProgressActivity />}

        {!isHome && <details className="min-w-0 rounded-xl border border-slate-800 bg-slate-900 p-4">
          <summary className="cursor-pointer rounded-xl text-sm font-semibold text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-400">
            {t('library.completionByType')}
          </summary>
          <p className="mt-3 text-sm text-slate-400">{t('library.completionHint')}</p>
          <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
            {completedUniverse.map((group) => (
              <article key={group.label} className="min-w-0 rounded-xl border border-slate-800 bg-slate-950 p-4">
                <h3 className="text-sm font-semibold text-slate-100">{getShelfDisplay(locale, group.label).label}</h3>
                <p className="vault-metric mt-3 text-2xl font-bold text-white">
                  {group.completionRate === null ? t('library.zeroItems') : `${group.completionRate}%`}
                </p>
                <p className="mt-2 text-sm text-slate-400">
                  {group.total > 0 ? t('library.completedTotal', { completed: group.completed, total: group.total }) : t('library.noItemsYet')}
                </p>
              </article>
            ))}
          </div>
        </details>}

        {isHome && <section className="min-w-0 space-y-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-500/15 text-violet-200">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold tracking-tight text-white sm:text-2xl">{t('library.recommended')}</h2>
              <p className="text-sm text-slate-400">
                {t('library.recommendationHint')}
              </p>
            </div>
          </div>

          {visibleRecommendations.length > 0 ? (
            <RecommendationCarousel itemCount={visibleRecommendations.length}>
              {visibleRecommendations.map((recommendation) => (
                <DiscoverRecommendationCard
                  key={`${recommendation.provider}-${recommendation.title}`}
                  listOptions={listOptions}
                  onDismiss={dismissRecommendation}
                  ownedItem={getOwnedRecommendationItem(recommendation)}
                  recommendation={recommendation}
                />
              ))}
            </RecommendationCarousel>
          ) : (
            <section className="glass-panel-soft flex min-h-[180px] flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-white/10 px-6 text-center">
              <Sparkles className="h-8 w-8 text-slate-500" />
              <div>
                <h3 className="text-xl font-semibold text-white">{t('library.noRecommendations')}</h3>
                <p className="mt-2 max-w-md text-sm text-slate-400">
                  {t('library.noRecommendationsHint')}
                </p>
              </div>
            </section>
          )}
        </section>}

        {!isHome && <BulkDeleteConfirmDialog
          count={selectedIds.size}
          errorMessage={bulkDeleteError}
          isDeleting={isBulkDeleting}
          isOpen={isBulkDeleteOpen}
          onCancel={() => {
            if (!isBulkDeleting) {
              setIsBulkDeleteOpen(false)
            }
          }}
          onConfirm={confirmBulkDelete}
        />}
      </div>
    </div>
  )
}

function getRecommendationKey(recommendation: DiscoverRecommendation) {
  return `${recommendation.provider}:${recommendation.id}:${recommendation.title}`
}

function getShelfHref(slug: string, query: string) {
  return query ? `/shelves/${slug}?${query}` : `/shelves/${slug}`
}

function getRecommendationTitleTypeKey(title: string, type: string) {
  return `${getRecommendationTypeFamily(type)}::${normalizeRecommendationTitle(title)}`
}

function getRecommendationTypeFamily(type: string) {
  return ['Manga', 'Manhwa', 'Manhua'].includes(type) ? 'Manga' : type
}

function normalizeRecommendationTitle(value: string) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u0400-\u04ff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isCompletedItem(item: MediaItem) {
  return item.status.trim().toLowerCase() === 'completed'
}
