
import { ui } from '../../../../lib/ui-i18n'
import { getRequestLocale } from '../../../../lib/i18n-server'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import EditItemPageForm from '../../../../components/EditItemPageForm'
import { getOwnedWorkLinks } from '../../../../lib/data/work-links'
import { getItemById } from '../../../../lib/data/items'
import { toMediaItem } from '../../../../lib/media'

export const revalidate = 0
export const dynamic = 'force-dynamic'

export async function generateMetadata(
  props: PageProps<'/items/[id]/edit'>
): Promise<Metadata> {
  const locale = await getRequestLocale()

  const { id } = await props.params
  const { data: item } = await getItemById(id, 'edit')

  if (!item) {
    return {
      title: 'Edit Item | Media Vault',
    }
  }

  return {
    title: ui(locale, "Edit {value0} | Media Vault", { value0: item.title }),
    description: ui(locale, "Update {value0} in your media vault.", { value0: item.title }),
  }
}

export default async function EditItemPage(props: PageProps<'/items/[id]/edit'>) {
  const locale = await getRequestLocale()

  const { id } = await props.params
  const searchParams = await props.searchParams
  const { data: item, error } = await getItemById(id, 'edit')

  if (error || !item) {
    notFound()
  }

  const workLinks = await getOwnedWorkLinks()
  const returnTo =
    typeof searchParams.returnTo === 'string' && searchParams.returnTo.startsWith('/')
      ? searchParams.returnTo
      : `/items/${id}`

  return (
    <main className="mx-auto min-h-screen max-w-4xl px-4 py-6 pb-32 sm:px-6 lg:px-8">
      <div className="mb-8">
        <Link
          href={returnTo}
          className="glass-panel-soft inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-slate-200 transition hover:border-blue-400/40 hover:text-white"
        > {ui(locale, "Back")} </Link>
      </div>

      <EditItemPageForm typeLocked={workLinks.links.some(link => link.itemId === id)} item={toMediaItem(item)} returnTo={returnTo} />
    </main>
  )
}
