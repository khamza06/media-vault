import HomeShelvesView from '../components/HomeShelvesView'
import LibraryLoadError from '../components/LibraryLoadError'
import SetupNotice from '../components/SetupNotice'
import { getOrCreateProfile } from './actions/profile'
import { getItems } from '../lib/data/items'
import { getCustomLists } from '../lib/data/lists'
import { getOwnershipMode } from '../lib/data/ownership'
import { getDiscoverRecommendations } from '../lib/home-signals'
import { toMediaItem } from '../lib/media'
import { getRequestLocale } from '../lib/i18n-server'
import { t } from '../lib/i18n'

export async function VaultCollectionPage({ screen }: { screen: 'home' | 'library' }) {
  const locale = await getRequestLocale()
  const [itemsResult, ownershipMode, listsResult, profileResult] = await Promise.all([
    getItems(),
    getOwnershipMode(),
    getCustomLists(),
    getOrCreateProfile(),
  ])
  const { data: items, error } = itemsResult

  if (error || !Array.isArray(items)) {
    return <LibraryLoadError />
  }

  const mediaItems = (items ?? []).map(toMediaItem)
  const recommendations = screen === 'home' ? await getDiscoverRecommendations(mediaItems) : []

  const listOptions = listsResult.schemaReady ? listsResult.lists : []
  const onboardingState = {
    importedItemCount: mediaItems.filter((item) => Boolean(item.externalSource?.trim())).length,
    isProfilePublic: Boolean(profileResult.profile?.isPublic),
    itemCount: mediaItems.length,
    listCount: listsResult.schemaReady ? listsResult.lists.length : null,
    listsReady: listsResult.schemaReady,
    profileReady: Boolean(profileResult.profile),
    username: profileResult.profile?.username ?? null,
  }

  return (
    <main className="vault-page phase-one-page">
      <header className={screen === 'home' ? 'sr-only' : 'mb-5'}>
        <h1 className="vault-title">{t(locale, screen === 'home' ? 'nav.home' : 'nav.library')}</h1>
      </header>

      {ownershipMode === 'legacy' ? <SetupNotice /> : null}

      <HomeShelvesView
        screen={screen}
        items={mediaItems}
        listOptions={listOptions}
        onboardingState={onboardingState}
        recommendations={recommendations}
      />
    </main>
  )
}
