'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { BarChart3, Compass, House, Settings as SettingsIcon, Sparkles } from 'lucide-react'
import { usePathname } from 'next/navigation'

import { dispatchOpenAddModal } from '../lib/add-modal-events'
import { isPublicVaultRoute } from '../lib/public-routes'
import { useLocale } from './LocaleProvider'

export default function MobileTabBar({
  userId,
}: {
  userId: string | null
}) {
  const pathname = usePathname()
  const { t } = useLocale()
  const isPublicRoute = isPublicVaultRoute(pathname)
  const isAuthRoute =
    pathname === '/login' || pathname === '/register' || pathname === '/welcome'

  if (isAuthRoute || !userId || isPublicRoute) {
    return null
  }

  return (
    <nav aria-label={t('nav.mobileNavigation')} className="safe-bottom fixed inset-x-0 bottom-4 z-[100] px-4 pb-2 md:hidden">
      <div className="mx-auto grid w-full max-w-sm grid-cols-[minmax(0,1fr)_minmax(0,1fr)_3rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-0.5 rounded-xl vault-navigation px-1.5 py-2.5">
        <TabLink href="/" icon={<House className="h-5 w-5" />} isActive={pathname === '/' || pathname.startsWith('/items/') || pathname.startsWith('/shelves/')} label={t('nav.library')} />
        <TabLink href="/discover" icon={<Compass className="h-5 w-5" />} isActive={pathname === '/discover'} label={t('nav.discover')} />

        <button
          type="button"
          onClick={() => dispatchOpenAddModal()}
          className="inline-flex min-h-12 min-w-0 w-full items-center justify-center rounded-xl bg-blue-500 px-2 py-3 text-white transition hover:bg-blue-400"
          aria-label={t('common.addNew')}
        >
          <Sparkles className="h-5 w-5" aria-hidden="true" />
        </button>

        <TabLink
          href="/stats"
          icon={<BarChart3 className="h-5 w-5" />}
          isActive={pathname === '/stats'}
          label={t('nav.stats')}
        />
        <TabLink
          href="/settings"
          icon={<SettingsIcon className="h-5 w-5" />}
          isActive={pathname === '/settings'}
          label={t('nav.settings')}
        />
      </div>
    </nav>
  )
}

function TabLink({
  href,
  icon,
  isActive,
  label,
}: {
  href: string
  icon: ReactNode
  isActive: boolean
  label: string
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      aria-current={isActive ? 'page' : undefined}
      className={`inline-flex min-h-12 min-w-0 w-full flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-2 text-[11px] font-medium transition ${
        isActive
          ? 'border vault-nav-active'
          : 'text-slate-300 hover:bg-white/5 hover:text-white'
      }`}
    >
      {icon}
      <span className="block max-w-full truncate">{label}</span>
    </Link>
  )
}
