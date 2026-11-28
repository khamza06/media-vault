'use client'

import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { useLocale } from './LocaleProvider'

export default function LibraryLoadError() {
  const router = useRouter()
  const { locale } = useLocale()
  const [pending, startTransition] = useTransition()
  const copy = locale === 'ru'
    ? { title: 'Библиотека недоступна', message: 'Не удалось загрузить библиотеку. Это не означает, что она пуста. Попробуйте ещё раз.', retry: 'Повторить', pending: 'Загрузка…' }
    : { title: 'Library unavailable', message: 'Your library could not be loaded. This does not mean it is empty. Please try again.', retry: 'Try again', pending: 'Retrying…' }

  return (
    <main className="vault-page phase-one-page">
      <section className="mx-auto max-w-2xl space-y-4 rounded-xl border border-amber-400/30 bg-slate-900 p-5 sm:p-7">
        <h1 className="vault-title">{copy.title}</h1>
        <p role="alert" className="text-sm leading-6 text-slate-300">{copy.message}</p>
        <button type="button" disabled={pending} onClick={() => startTransition(() => router.refresh())}
          className="min-h-12 rounded-xl border border-slate-600 px-4 py-3 text-sm font-semibold text-white hover:border-blue-400 disabled:opacity-60">
          {pending ? copy.pending : copy.retry}
        </button>
      </section>
    </main>
  )
}
