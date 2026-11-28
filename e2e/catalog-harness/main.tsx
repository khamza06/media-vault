import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import CatalogDiscover from '../../components/catalog/CatalogDiscover'
import ItemQuickEditPanel from '../../components/ItemQuickEditPanel'
import { toMediaItem } from '../../lib/media'
import AddModal from '../../components/AddModal'
import PublicVaultPage from '../../app/public/[userId]/page'
import { MetadataPreferencesProvider } from '../../components/MetadataPreferencesProvider'
import { ToastProvider } from '../../components/ToastProvider'
import { savedFixtureItems } from './actions'
import '../../app/globals.css'
function Fixture() {
  const [saved, setSaved] = useState(savedFixtureItems)
  useEffect(() => {
    const handler = (e: Event) => setSaved(old => [...old, (e as CustomEvent).detail])
    window.addEventListener('fixture:saved', handler)
    return () => window.removeEventListener('fixture:saved', handler)
  }, [])
  const metadataLanguage = new URLSearchParams(location.search).get('metadataLanguage') === 'ru' ? 'ru' : 'en'
  return <MetadataPreferencesProvider metadataLanguage={metadataLanguage}><ToastProvider><main>
    <h1>Synthetic Discover</h1><AddModal listenForExternalOpen />
    <CatalogDiscover ownedItems={saved.map(item=>({id:item.id,title:item.title,type:item.type,externalSource:null,externalId:null,workIdentity:item.workIdentity}))} lists={[]} />
    <section aria-label="Synthetic saved library">{saved.map(item => <article key={item.id} data-testid="saved-item"><pre>{JSON.stringify(item)}</pre></article>)}</section>
  </main></ToastProvider></MetadataPreferencesProvider>
}
const root = createRoot(document.getElementById('root')!)
if (location.pathname === '/public-fixture') {
  const metadataLanguage = new URLSearchParams(location.search).get('metadataLanguage') === 'ru' ? 'ru' : 'en'
  void PublicVaultPage({ params: Promise.resolve({ userId: '44000000-0000-4000-8000-000000000002' }) }).then(page => {
    root.render(<MetadataPreferencesProvider metadataLanguage={metadataLanguage}>{page}</MetadataPreferencesProvider>)
  })
} else if (location.pathname.startsWith('/items/')) {
  const item = savedFixtureItems().find(row => location.pathname === `/items/${row.id}`)
  if (!item) throw new Error('Expected a saved synthetic library entry')
  root.render(<MetadataPreferencesProvider><ToastProvider><ItemQuickEditPanel item={toMediaItem({
    id: item.id, title: item.title, type: item.type, status: item.status,
    progress: Number(item.progress || 0), volume_progress: item.volumeProgress ? Number(item.volumeProgress) : null,
  })}/></ToastProvider></MetadataPreferencesProvider>)
} else root.render(<Fixture />)
