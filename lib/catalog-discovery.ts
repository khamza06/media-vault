import 'server-only'
import { searchLocalCatalog } from './local-catalog'
import { searchWikidataCatalog, type WikidataSearchContext } from './wikidata-search'
import type { CatalogSearchType } from './search-safety'
import type { WikidataLanguage } from './wikidata-facts'

export async function searchCatalogDiscovery(query:string,type:CatalogSearchType,page=1,pageSize=20,language:WikidataLanguage='en',context:WikidataSearchContext={}) {
  const local=await searchLocalCatalog(query,type,page,pageSize)
  if (local.data.length || page!==1) return local
  return searchWikidataCatalog(query,type,language,pageSize,context)
}
