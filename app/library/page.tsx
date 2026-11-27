import { VaultCollectionPage } from '../vault-collection-page'

export const revalidate = 0
export const dynamic = 'force-dynamic'

export default function LibraryPage() {
  return <VaultCollectionPage screen="library" />
}
