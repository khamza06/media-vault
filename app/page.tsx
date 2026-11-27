import { redirect } from 'next/navigation'

import { VaultCollectionPage } from './vault-collection-page'

export const revalidate = 0
export const dynamic = 'force-dynamic'

const libraryParams = ['q', 'type', 'status', 'cover', 'rating', 'source', 'sort', 'favorites']

export default async function HomePage({ searchParams }: PageProps<'/'>) {
  const values = await searchParams
  if (libraryParams.some((param) => values[param] !== undefined)) {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(values)) {
      for (const part of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
        query.append(key, part)
      }
    }
    redirect('/library?' + query.toString())
  }

  return <VaultCollectionPage screen="home" />
}
