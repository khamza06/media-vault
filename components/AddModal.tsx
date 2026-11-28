'use client'
import { translateError } from '../lib/ui-i18n'


import { ChevronDown, Sparkles } from 'lucide-react'
import { FormEvent, ReactNode, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'

import { createItemAction } from '../app/actions/items'
import { uploadCoverFile } from '../lib/cover-upload'
import { OPEN_ADD_MODAL_EVENT, type OpenAddModalDetail } from '../lib/add-modal-events'
import { catalogCandidateToInput, selectBookEdition } from '../lib/catalog-view'
import { parseIndependentWork } from '../lib/independent-work'
import type { BookEdition } from '../lib/book-catalog-types'
import type { CatalogSearchCandidate } from '../lib/catalog-types'
import { t as translate, translateType } from '../lib/i18n'
import { getProgressFieldLabels } from '../lib/media-form-labels'
import { formatExternalRatingValue, getAllowedStatuses, normalizeMediaItemInput, type MediaItemInput } from '../lib/media'
import { MIN_CATALOG_QUERY_LENGTH, catalogSearchTypes, isCatalogSearchType, mapCatalogSearchTypeToMediaType, mapMediaTypeToCatalogSearchType, type CatalogSearchType } from '../lib/search-safety'
import { useLocale } from './LocaleProvider'
import MediaItemForm from './MediaItemForm'
import ModalFrame from './ModalFrame'
import { useToast } from './ToastProvider'
import AppSelect from './ui/AppSelect'

const initialFormState: MediaItemInput = {
  completedAt: '',
  externalRatingLabel: '',
  externalRatingValue: '',
  favorite: false,
  genres: '',
  imageUrl: '',
  notes: '',
  progress: '',
  rating: '',
  startedAt: '',
  status: '',
  title: '',
  totalProgress: '',
  type: '',
}

type QuickImportResponseData = {
  candidates?: CatalogSearchCandidate[]
  warnings?: string[]
}

type AddModalProps = {
  listenForExternalOpen?: boolean
  triggerClassName?: string
  triggerContent?: ReactNode
}

export default function AddModal({
  listenForExternalOpen = false,
  triggerClassName,
  triggerContent,
}: AddModalProps) {
  const router = useRouter()
  const { locale, t, metadataLanguage } = useLocale()
  const { showToast } = useToast()
  const titleSearchSkipRef = useRef(false)
  const titleSearchRequestIdRef = useRef(0)
  const submittingRef = useRef(false)
  const quickRequest = useRef<{ id: number; controller?: AbortController; pending: boolean }>({ id: 0, pending: false })

  const [coverFile, setCoverFile] = useState<File | null>(null)
  const uploadedCoverRef = useRef<{ file: File; url: string } | null>(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [existingItemId, setExistingItemId] = useState<string>()
  const [form, setForm] = useState<MediaItemInput>(initialFormState)
  const [selectedCatalogId, setSelectedCatalogId] = useState<string | undefined>()
  const [selectedAnimeFormat, setSelectedAnimeFormat] = useState<CatalogSearchCandidate['animeFormat']>()
  const [bookEdition, setBookEdition] = useState<BookEdition>()
  const [isOpen, setIsOpen] = useState(false)
  const [isQuickImporting, setIsQuickImporting] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isTitleSearchLoading, setIsTitleSearchLoading] = useState(false)
  const [quickImportCandidates, setQuickImportCandidates] = useState<CatalogSearchCandidate[]>([])
  const [quickImportMessage, setQuickImportMessage] = useState('')
  const [quickImportTone, setQuickImportTone] = useState<'error' | 'success' | null>(null)
  const [quickImportUrl, setQuickImportUrl] = useState('')
  const [quickImportType, setQuickImportType] = useState<CatalogSearchType | ''>('')
  const [titleSuggestions, setTitleSuggestions] = useState<CatalogSearchCandidate[]>([])
  const [titleSearchError, setTitleSearchError] = useState('')

  useEffect(() => {
    setIsQuickImporting(false)
    setQuickImportCandidates([])
    setQuickImportMessage('')
    return () => { quickRequest.current.controller?.abort(); quickRequest.current.pending = false; quickRequest.current.id += 1 }
  }, [metadataLanguage])

  const quickImportPlaceholder = t('smartImport.placeholder')

  const resetState = useCallback(() => {
    quickRequest.current.controller?.abort()
    quickRequest.current = { id: quickRequest.current.id + 1, pending: false }
    titleSearchRequestIdRef.current += 1
    setCoverFile(null)
    setErrorMessage('')
    setExistingItemId(undefined)
    setForm(initialFormState)
    setSelectedCatalogId(undefined)
    setSelectedAnimeFormat(undefined)
    setBookEdition(undefined)
    setIsQuickImporting(false)
    setIsSubmitting(false)
    setIsTitleSearchLoading(false)
    setQuickImportCandidates([])
    setQuickImportMessage('')
    setQuickImportTone(null)
    setQuickImportUrl('')
    setQuickImportType('')
    setTitleSuggestions([])
    setTitleSearchError('')
  }, [])

  function openModal() {
    setErrorMessage('')
    setIsOpen(true)
  }

  function closeModal() {
    if (isSubmitting) {
      return
    }

    setIsOpen(false)
    resetState()
  }

  function updateField<K extends keyof MediaItemInput>(field: K, value: MediaItemInput[K]) {
    if (field === 'type' || (field === 'title' && !parseIndependentWork(selectedCatalogId, form.type))) { setSelectedCatalogId(undefined); setSelectedAnimeFormat(undefined); setBookEdition(undefined); setExistingItemId(undefined) }
    setForm((current) => ({
      ...current,
      [field]: value,
    }))
  }

  function applyCatalogCandidate(match: CatalogSearchCandidate) {
    const edition = match.book?.exactIsbn ? match.book.editions[0] : undefined
    const candidate = edition ? selectBookEdition(match, edition) : match
    const draft = catalogCandidateToInput(candidate)
    setBookEdition(candidate.bookEdition)
    setSelectedAnimeFormat(candidate.type === 'Anime' ? candidate.animeFormat : undefined)
    setExistingItemId(undefined)
    setErrorMessage('')
    titleSearchSkipRef.current = true
    titleSearchRequestIdRef.current += 1
    setForm(current => ({
      ...current,
      title: draft.title, type: draft.type, genres: draft.genres,
      imageUrl: draft.imageUrl, totalProgress: candidate.bookEdition || candidate.type === 'Anime' ? draft.totalProgress : draft.totalProgress || current.totalProgress,
      externalRatingLabel: candidate.externalRatingLabel ?? '',
      externalRatingValue: typeof candidate.externalRatingValue === 'number' ? String(candidate.externalRatingValue) : '',
      status: getAllowedStatuses(candidate.type).some(status => status === current.status) ? current.status : candidate.status,
    }))
    setSelectedCatalogId(candidate.id)
    setTitleSuggestions([])
    setTitleSearchError('')
    setIsTitleSearchLoading(false)
    setQuickImportCandidates([])
    setQuickImportMessage(t('form.matchApplied'))
    setQuickImportTone('success')
    setIsOpen(true)
  }

  function getCandidateRatingCopy(candidate: CatalogSearchCandidate) {
    if (!candidate.externalRatingLabel || typeof candidate.externalRatingValue !== 'number') {
      return null
    }

    return formatExternalRatingValue(candidate.externalRatingLabel, candidate.externalRatingValue)
  }

  const fetchCatalogSuggestions = useCallback(async (query: string, type: string, signal: AbortSignal) => {
    const response = await fetch('/api/catalog-search', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ locale, metadataLanguage, query, type }),
    })

    const payload = (await response.json()) as {
      data?: CatalogSearchCandidate[]
      error?: string
    }

    if (!response.ok) {
      throw new Error(payload.error ?? translate(locale, 'catalog.searchFail'))
    }

    return payload.data ?? []
  }, [locale, metadataLanguage])

  const openFromExternalEvent = useEffectEvent((event: Event) => {
    const candidate = (event as CustomEvent<OpenAddModalDetail>).detail?.candidate
    setIsOpen(true)
    if (candidate) applyCatalogCandidate(candidate)
  })

  useEffect(() => {
    if (!listenForExternalOpen) {
      return
    }

    function handleExternalOpen(event: Event) {
      openFromExternalEvent(event)
    }

    window.addEventListener(OPEN_ADD_MODAL_EVENT, handleExternalOpen as EventListener)
    return () =>
      window.removeEventListener(OPEN_ADD_MODAL_EVENT, handleExternalOpen as EventListener)
  }, [listenForExternalOpen])

  useEffect(() => {
    if (!isOpen) {
      return
    }

    if (titleSearchSkipRef.current) {
      titleSearchSkipRef.current = false
      return
    }

    const query = form.title.trim()
    const searchType = mapMediaTypeToCatalogSearchType(form.type)

    if (!searchType || query.length < MIN_CATALOG_QUERY_LENGTH) {
      titleSearchRequestIdRef.current += 1
      setTitleSuggestions([])
      setIsTitleSearchLoading(false)
      setTitleSearchError('')
      return
    }

    const requestId = titleSearchRequestIdRef.current + 1
    titleSearchRequestIdRef.current = requestId
    const controller = new AbortController()

    setIsTitleSearchLoading(true)
    setTitleSearchError('')
    setTitleSuggestions([])

    const timeoutId = window.setTimeout(async () => {
      try {
        const suggestions = await fetchCatalogSuggestions(query, searchType, controller.signal)

        if (titleSearchRequestIdRef.current !== requestId) {
          return
        }

        setTitleSuggestions(suggestions)
      } catch (error) {
        if (
          controller.signal.aborted ||
          titleSearchRequestIdRef.current !== requestId ||
          (error instanceof Error && error.name === 'AbortError')
        ) {
          return
        }

        setTitleSuggestions([])
        setTitleSearchError(
          error instanceof Error ? error.message : translate(locale, 'form.noSafeMatches')
        )
      } finally {
        if (controller.signal.aborted || titleSearchRequestIdRef.current !== requestId) {
          return
        }

        setIsTitleSearchLoading(false)
      }
    }, 260)

    return () => {
      window.clearTimeout(timeoutId)
      controller.abort()
    }
  }, [fetchCatalogSuggestions, form.title, form.type, isOpen, locale, metadataLanguage])

  async function fetchServerQuickImport(url: string, signal: AbortSignal): Promise<QuickImportResponseData> {
    const response = await fetch('/api/quick-import', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ locale, metadataLanguage, url, type: quickImportType }),
    })

    const payload = (await response.json()) as {
      data?: QuickImportResponseData
      error?: string
    }

    if (!response.ok || !payload.data) {
      throw new Error(payload.error ?? t('error.quickImportFailed'))
    }

    return payload.data
  }

  function applyResolvedQuickImport(data: QuickImportResponseData) {
    setQuickImportCandidates(data.candidates ?? [])
    const warning = data.warnings?.includes('exact-unavailable') ? t('smartImport.exactUnavailable')
      : data.warnings?.some(code => ['metadata-unavailable', 'robots-denied'].includes(code)) ? t('smartImport.pageUnavailable')
      : data.warnings?.includes('provider-unavailable') ? t('smartImport.providerUnavailable') : ''
    setQuickImportMessage([warning, (data.candidates?.length ?? 0) ? t('smartImport.choose') : t('smartImport.noMatches')].filter(Boolean).join(' '))
    setQuickImportTone((data.candidates?.length ?? 0) ? 'success' : 'error')
  }

  async function runQuickImport(rawUrl: string) {
    if (quickRequest.current.pending) return
    const url = rawUrl.trim()

    if (!url) {
      setQuickImportCandidates([])
      setQuickImportMessage(t('form.pasteFirst'))
      setQuickImportTone('error')
      return
    }

    const controller = new AbortController()
    const id = quickRequest.current.id + 1
    quickRequest.current = { id, controller, pending: true }
    setIsQuickImporting(true)
    setQuickImportCandidates([])
    setQuickImportMessage('')
    setQuickImportTone(null)
    setErrorMessage('')
    setQuickImportUrl(url)

    try {
      setQuickImportMessage(t('form.scanPending'))
      setQuickImportTone('success')

      const resolvedImport = await fetchServerQuickImport(url, AbortSignal.any([controller.signal, AbortSignal.timeout(23000)]))
      if (quickRequest.current.id !== id || controller.signal.aborted) return
      applyResolvedQuickImport(resolvedImport)
    } catch (error) {
      const message = error instanceof Error ? error.message : t('error.quickImportFailed')
      if (quickRequest.current.id !== id || controller.signal.aborted) return
      setQuickImportCandidates([])
      setQuickImportMessage(`${message} ${t('smartImport.manualFallback')}`)
      setQuickImportTone('error')
    } finally {
      if (quickRequest.current.id === id) { quickRequest.current.pending = false; setIsQuickImporting(false) }
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submittingRef.current) return

    const normalized = normalizeMediaItemInput(form)
    if (normalized.error) {
      setErrorMessage(normalized.error)
      return
    }

    submittingRef.current = true
    setIsSubmitting(true)
    setErrorMessage('')

    try {
      let imageUrl = form.imageUrl

      if (coverFile) {
        const uploadResult = uploadedCoverRef.current?.file === coverFile
          ? { success: true, url: uploadedCoverRef.current.url, error: null }
          : await uploadCoverFile(coverFile)

        if (!uploadResult.success || !uploadResult.url) {
          setErrorMessage(uploadResult.error ?? t('error.uploadCover'))
          return
        }

        imageUrl = uploadResult.url
        uploadedCoverRef.current = { file: coverFile, url: imageUrl }
      }

      const result = await createItemAction({ ...form, imageUrl, notes: form.notes }, selectedCatalogId)
      if (!result.success) {
        setErrorMessage(result.error ?? t('error.saveItem'))
        return
      }

      if (result.alreadyExists) {
        setExistingItemId(result.itemId)
        setErrorMessage(t('smartImport.duplicate'))
        return
      }

      setIsOpen(false)
      resetState()
      showToast(t('toast.itemAdded'))
      router.refresh()
    } catch {
      setErrorMessage(t('form.saveOffline'))
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className={
          triggerClassName ??
          'min-h-11 rounded-full border border-blue-300/20 bg-blue-500 px-5 py-2.5 text-sm font-semibold text-white shadow-[0_0_24px_rgba(59,130,246,0.28)] transition-all duration-300 hover:bg-blue-400'
        }
      >
        {triggerContent ?? t('common.addNew')}
      </button>

      <ModalFrame
        isOpen={isOpen}
        onClose={closeModal}
        title={t('add.title')}
        description={t('add.description')}
      >
        <details className="group/quick-import border-b border-slate-800 px-4 py-3 sm:px-6">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl text-sm font-semibold text-blue-200">
            <span className="inline-flex items-center gap-2"><Sparkles className="h-4 w-4" aria-hidden="true" />{t('form.quickImport')}</span>
            <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform group-open/quick-import:rotate-180" />
          </summary>
          <div className="mb-2 mt-3 rounded-2xl border border-blue-500/20 bg-blue-500/10 p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm text-slate-300">
                  {t('form.quickImportDescription')}
                </p>
              </div>
              {isQuickImporting ? (
                <div className="mt-1 h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-blue-200/30 border-t-blue-300" />
              ) : null}
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
              <div className="sm:col-span-full">
                <label className="mb-2 block text-sm font-medium text-slate-300">{t('smartImport.typeHint')}</label>
                <AppSelect ariaLabel={t('smartImport.typeHint')} value={quickImportType} onValueChange={value => setQuickImportType(isCatalogSearchType(value) ? value : '')} disabled={isSubmitting || isQuickImporting} options={[{ value: '', label: t('smartImport.anyType') }, ...catalogSearchTypes.map(value => ({ value, label: translateType(locale, mapCatalogSearchTypeToMediaType(value)) }))]} />
              </div>
              <div className="sm:col-span-full">
                <p className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-slate-400">
                  {t('form.quickImportLink')}
                </p>
              </div>
              <input
                type="text"
                aria-label={t('form.quickImportLink')}
                inputMode="search"
                maxLength={2048}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={quickImportUrl}
                onChange={(event) => setQuickImportUrl(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void runQuickImport(quickImportUrl) } }}
                onPaste={(event) => {
                  event.preventDefault()
                  const pastedUrl = event.clipboardData.getData('text')
                  setQuickImportUrl(pastedUrl)
                  void runQuickImport(pastedUrl)
                }}
                placeholder={quickImportPlaceholder}
                className="min-h-14 w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3 text-base text-white outline-none transition focus:border-blue-400"
                disabled={isSubmitting || isQuickImporting}
              />

              <button
                type="button"
                onClick={() => void runQuickImport(quickImportUrl)}
                disabled={isSubmitting || isQuickImporting}
                className="min-h-14 rounded-2xl bg-blue-600 px-5 py-3 text-base font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-70"
              >
                <span className="inline-flex items-center justify-center gap-2">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  {isQuickImporting ? t('form.scanningLink') : t('form.importLink')}
                </span>
              </button>
            </div>

            {quickImportMessage ? (
              <p
                role={quickImportTone === 'error' ? 'alert' : 'status'}
                className={`mt-4 rounded-2xl border px-4 py-3 text-sm ${
                  quickImportTone === 'success'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-100'
                }`}
              >
                {quickImportMessage}
              </p>
            ) : null}

            {quickImportCandidates.length > 0 ? (
              <div className="mt-4 rounded-2xl border border-white/10 bg-slate-950/35 p-4">
                <div className="mb-3">
                  <p className="text-sm font-semibold text-white">{t('quickImport.suggestionsTitle')}</p>
                  <p className="mt-1 text-xs text-slate-400">
                    {t('quickImport.suggestionsDescription')}
                  </p>
                </div>

                <div className="grid gap-3">
                  {quickImportCandidates.map((candidate) => (
                    <button
                      key={candidate.id}
                      type="button"
                      onClick={() => applyCatalogCandidate(candidate)}
                      aria-label={t('smartImport.useMatch', { title: candidate.title })}
                      className="flex min-h-14 min-w-0 items-start gap-3 rounded-2xl border border-white/10 bg-slate-900/80 px-4 py-3 text-left transition hover:border-blue-400/40 hover:bg-slate-900"
                    >
                      {candidate.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={candidate.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-20 w-12 shrink-0 rounded-lg object-cover" />
                      ) : null}
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-semibold text-white">{candidate.title}</p>
                        <p className="mt-1 text-xs text-slate-400">
                          {[translateType(locale, candidate.type), candidate.provider, candidate.subtitle, candidate.year]
                            .filter(Boolean)
                            .join(' / ')}
                        </p>
                        {!!candidate.alternativeTitles?.length && <p className="mt-1 line-clamp-2 break-words text-xs text-slate-400">{candidate.alternativeTitles.filter(title => title !== candidate.title).slice(0, 4).join(' / ')}</p>}
                        <p className="mt-2 text-xs font-semibold text-blue-200">{t(candidate.identification?.confidence === 'exact' ? 'smartImport.exact' : candidate.identification?.confidence === 'high' ? 'smartImport.high' : candidate.identification?.confidence === 'low' ? 'smartImport.low' : 'smartImport.possible')}</p>
                        {getCandidateRatingCopy(candidate) ? (
                          <p className="mt-1 text-[11px] font-medium text-blue-200">
                            {getCandidateRatingCopy(candidate)}
                          </p>
                        ) : null}
                        {candidate.totalProgress ? (
                          <p className="mt-1 text-[11px] text-slate-500">
                            {getProgressFieldLabels(locale, candidate.type).total}: {candidate.totalProgress}
                          </p>
                        ) : null}
                        <span className="mt-2 inline-flex text-xs font-medium text-blue-100">{t('quickImport.applySuggestion')}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </details>

        {existingItemId && <Link href={`/items/${encodeURIComponent(existingItemId)}`} target="_blank" rel="noreferrer" prefetch={false} className="mx-4 mt-4 inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-blue-200 underline sm:mx-6">{t('smartImport.openExisting')}</Link>}
        {bookEdition ? <p role="status">{locale === 'ru' ? 'Издание' : 'Edition'}: {bookEdition.title} · {bookEdition.isbn13 ?? bookEdition.isbn10 ?? ''}</p> : null}
      {selectedAnimeFormat === 'film' && form.type === 'Anime' ? <label className="mx-5 mb-3 flex min-h-12 items-center gap-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100 sm:mx-6">
        <input type="checkbox" checked={form.status === 'Completed' && form.progress === '1'} onChange={event => {
          updateField('status', event.target.checked ? 'Completed' : 'Planning')
          updateField('progress', event.target.checked ? '1' : '')
          updateField('totalProgress', '1')
        }} className="h-4 w-4 accent-emerald-400" />
        {locale === 'ru' ? 'Отметить подтверждённый аниме-фильм просмотренным (1 из 1)' : 'Mark this verified anime movie watched (1 of 1)'}
      </label> : null}
      <MediaItemForm animeFormat={selectedAnimeFormat}
          coverFileName={coverFile?.name}
          errorMessage={translateError(locale, errorMessage)}
          form={form}
          isSubmitting={isSubmitting || isQuickImporting}
          onChange={updateField}
          onClearCoverFile={() => setCoverFile(null)}
          onCoverFileChange={setCoverFile}
          onSelectTitleSuggestion={applyCatalogCandidate}
          onSubmit={handleSubmit}
          onTitleInputChange={() => {
            setQuickImportCandidates([])
            setQuickImportMessage('')
            setQuickImportTone(null)
            setTitleSearchError('')
          }}
          submitLabel={t('common.saveItem')}
          titleSuggestions={titleSuggestions}
          titleSuggestionsError={titleSearchError}
          titleSuggestionsLoading={isTitleSearchLoading}
        />
      </ModalFrame>
    </>
  )
}


