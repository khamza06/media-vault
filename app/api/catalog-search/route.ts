
import { logCatalogDiagnostic } from '../../../lib/catalog-diagnostics';
import { getCurrentUser } from '../../../lib/auth/dal';
import { isBookCatalogId, searchLocalBooks } from '../../../lib/book-catalog';
import { isBookIsbnQuery, normalizeBookIsbn } from '../../../lib/book-isbn';
import { withVerifiedAnimeIdentities } from '../../../lib/catalog-anime-identity';
import { searchCatalogDiscovery } from '../../../lib/catalog-discovery';
import { isCatalogSearchProviderError,searchCatalogByMediaType,searchCatalogPage,} from '../../../lib/catalog-search';
import type { CatalogSearchSource } from '../../../lib/catalog-types';
import { LocalCatalogUnavailableError,searchLocalCatalog } from '../../../lib/local-catalog';
import { resolveMetadataLanguage } from '../../../lib/metadata-language';
import { getRequestMetadataLanguage } from "../../../lib/metadata-language-server";
import { assertProviderAccess,ProviderPolicyError } from '../../../lib/provider-policy';
import { buildQuickImportSearchTerms } from '../../../lib/quick-import-parser';
import { containsBlockedSearchTerm,getBlockedSearchMessage,isCatalogSearchType,isMangaCatalogSearchType,MIN_CATALOG_QUERY_LENGTH,} from '../../../lib/search-safety';
import { wikidataLanguages,wikidataQueryLanguage,type WikidataLanguage } from '../../../lib/wikidata-facts';
import { searchWikidataCatalog,WikidataDiscoveryError,wikidataErrorStatus } from '../../../lib/wikidata-search';
export async function POST(request: Request) {
    const requestId = crypto.randomUUID();
    const diagnostics = (event: Parameters<typeof logCatalogDiagnostic>[1]) => logCatalogDiagnostic(requestId, event);
    const discoveryContext = { signal: request.signal, diagnostics };
    const user = await getCurrentUser();
    if (!user) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }
    let payload: Record<string, unknown>;
    try {
        const body: unknown = await request.json();
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            return Response.json({ error: 'Invalid request body.' }, { status: 400 });
        }
        payload = body as Record<string, unknown>;
    }
    catch {
        return Response.json({ error: 'Invalid request body.' }, { status: 400 });
    }
    const query = typeof payload.query === 'string' ? payload.query.trim() : '';
    const metadataLanguage = resolveMetadataLanguage(payload.metadataLanguage ?? await getRequestMetadataLanguage());
    const searchType = typeof payload.type === 'string' ? payload.type.trim().toLowerCase() : '';
    if (query.length > 200) {
        return Response.json({ error: 'Search titles must be 200 characters or fewer.' }, { status: 400 });
    }
    const workId = payload.bookWorkId;
    if (workId === undefined && (!query || query.length < MIN_CATALOG_QUERY_LENGTH)) {
        return Response.json({
            data: [],
            message: 'Type at least 2 characters to search global databases.',
        });
    }
    if (!isCatalogSearchType(searchType)) {
        return Response.json({ error: 'Select a media type first.' }, { status: 400 });
    }
    if (containsBlockedSearchTerm(query)) {
        return Response.json({ error: getBlockedSearchMessage() }, { status: 400 });
    }
    const fullSearch = payload.mode === 'full';
    const source = payload.source ?? (fullSearch ? (['movie', 'series'].includes(searchType) ? 'primary' : 'local') : 'local-only');
    const page = payload.page ?? 1;
    const year = payload.year;
    if (year !== undefined && (typeof year !== 'number' || !Number.isInteger(year) || year < 1870 || year > new Date().getUTCFullYear() + 10))
        return Response.json({ error: 'Invalid year filter.' }, { status: 400 });
    const wikidataLanguage = payload.discoveryLanguage ?? wikidataQueryLanguage(query, metadataLanguage === 'ru' ? 'ru' : 'en', searchType);
    if (typeof wikidataLanguage !== 'string' || !(wikidataLanguages as readonly string[]).includes(wikidataLanguage))
        return Response.json({ error: 'Invalid discovery language.' }, { status: 400 });
    if (fullSearch && (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > 500 ||
        typeof source !== 'string' || !['local', 'local-only', 'wikidata', 'primary', 'tmdb', 'jikan', 'kitsu', 'shikimori'].includes(source) ||
        (source === 'wikidata' && page !== 1) ||
        (source === 'tmdb' && searchType !== 'movie' && searchType !== 'series') ||
        (['local', 'local-only'].includes(String(source)) && (page as number) > 100) ||
        (!['local', 'local-only', 'wikidata', 'primary'].includes(String(source)) && !(source === 'tmdb' && ['movie', 'series'].includes(searchType)) && searchType !== 'anime' && !isMangaCatalogSearchType(searchType)))) {
        return Response.json({ error: 'Invalid search source or page.' }, { status: 400 });
    }
    if (workId !== undefined && (searchType !== 'book' || !fullSearch || source !== 'local-only' || !isBookCatalogId(workId))) {
        return Response.json({ error: 'Invalid book work.' }, { status: 400 });
    }
    const looksLikeIsbn = searchType === 'book' && isBookIsbnQuery(query);
    const isbn = looksLikeIsbn ? normalizeBookIsbn(query) : null;
    if (looksLikeIsbn && (!isbn || workId !== undefined)) {
        return Response.json({ error: 'Enter a valid ISBN-10 or ISBN-13.', code: 'invalid-isbn' }, { status: 400 });
    }
    if (isbn && source === 'wikidata') {
        return Response.json({ error: 'Exact ISBN lookup is available in the Local Catalog.', code: 'isbn-local-only' }, { status: 400 });
    }
    const searchTerms = buildQuickImportSearchTerms(query);
    if (!fullSearch && !isbn && searchTerms.length === 0) {
        return Response.json({ data: [] });
    }
    const filterYear = <T extends { year: string | null }>(items: T[]) =>
        year === undefined ? items : items.filter(item => item.year === String(year));
    diagnostics({ stage: 'request', outcome: 'ok' });
    try {
        if (searchType === 'book' && (source === 'local-only' || source === 'local')) {
            const books = await searchLocalBooks(user.accessToken, query, fullSearch ? page as number : 1, fullSearch ? 20 : 5, metadataLanguage, isbn, isBookCatalogId(workId) ? workId : null);
            // Suggestions and exact identifiers never fall through to remote search.
            if (books.data.length || isbn || workId !== undefined) {
                return Response.json(fullSearch ? { ...books, data: filterYear(books.data), discovery: { mode: source === 'local-only' ? 'local-only' : 'local-fallback', language: 'all', limited: false } } : { data: books.data }, { headers: { 'Cache-Control': 'private, no-store', 'X-Catalog-Request-Id': requestId } });
            }
            // Keep the existing fallback for uncurated works and legacy local catalog rows.
        }
        if (source === 'local-only') {
            const found = await searchLocalCatalog(query, searchType, fullSearch ? page as number : 1, fullSearch ? 20 : 5);
            return Response.json(fullSearch ? { ...found, data: filterYear(found.data), discovery: { mode: 'local-only', language: 'all', limited: false } } : { data: found.data }, { headers: { 'Cache-Control': 'private, no-store', 'X-Catalog-Request-Id': requestId } });
        }
        if (source === 'local') {
            const local = await searchCatalogDiscovery(query, searchType, fullSearch ? page as number : 1, fullSearch ? 20 : 5, wikidataLanguage as WikidataLanguage, discoveryContext);
            return Response.json(fullSearch ? { ...local, data: filterYear(local.provider === 'Wikidata' ? await withVerifiedAnimeIdentities(local.data) : local.data), discovery: { mode: 'local-fallback', language: wikidataLanguage, limited: local.provider === 'Wikidata' } } : { data: local.data }, { headers: { 'Cache-Control': 'private, no-store', 'X-Catalog-Request-Id': requestId } });
        }
        if (source === 'wikidata') {
            const found = await searchWikidataCatalog(query, searchType, wikidataLanguage as WikidataLanguage, fullSearch ? 20 : 5, discoveryContext);
            return Response.json(fullSearch ? { ...found, data: filterYear(await withVerifiedAnimeIdentities(found.data)), discovery: { mode: 'wikidata-only', language: wikidataLanguage, limited: true } } : { data: found.data }, { headers: { 'Cache-Control': 'private, no-store', 'X-Catalog-Request-Id': requestId } });
        }
        const animeFamily = searchType === 'anime' || isMangaCatalogSearchType(searchType);
        assertProviderAccess(animeFamily ? (fullSearch && source !== 'primary' ? String(source) : 'anilist') : searchType === 'book' ? 'openlibrary' : 'tmdb', 'search');
        if (fullSearch) {
            return Response.json(await searchCatalogPage(query, searchType, metadataLanguage === 'ru' ? 'ru' : 'en', source as CatalogSearchSource, page as number, metadataLanguage, year as number | undefined, user.id, request.signal), { headers: { 'Cache-Control': 'private, no-store', 'X-Catalog-Request-Id': requestId } });
        }
        const candidates = await searchCatalogByMediaType(searchTerms, searchType, metadataLanguage === 'ru' ? 'ru' : 'en', metadataLanguage, user.id, request.signal);
        console.info('[catalog-search] response', {
            queryLength: query.length,
            resultCount: candidates.length,
            type: searchType,
        });
        return Response.json({ data: candidates.slice(0, 5) });
    }
    catch (error) {
        if (error instanceof Error && 'status' in error && typeof error.status === 'number') {
            const status = error.status === 429 ? 429 : 502;
            const retryAfter = 'retryAfter' in error && typeof error.retryAfter === 'string' ? error.retryAfter : undefined;
            return Response.json({ error: status === 429 ? 'TMDB is busy. Try again later.' : 'Catalog provider is temporarily unavailable.' }, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Catalog-Request-Id': requestId, ...(retryAfter ? { 'Retry-After': retryAfter } : {}) } });
        }
        if (error instanceof WikidataDiscoveryError) {
            const status = wikidataErrorStatus(error.code);
            diagnostics({ stage: 'response', outcome: error.code === 'wikidata-cancelled' ? 'cancelled' : 'error', code: error.code, status });
            return Response.json({ error: error.message, code: error.code }, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Catalog-Request-Id': requestId, ...(error.retryAfter > 0 ? { 'Retry-After': String(error.retryAfter) } : {}) } });
        }
        if (error instanceof LocalCatalogUnavailableError)
            return Response.json({ error: error.message, code: error.code }, { status: 503, headers: { 'Cache-Control': 'private, no-store', 'X-Catalog-Request-Id': requestId } });
        if (error instanceof ProviderPolicyError)
            return Response.json({ error: error.message, code: error.code }, { status: 403, headers: { 'Cache-Control': 'private, no-store', 'X-Catalog-Request-Id': requestId } });
        if (isCatalogSearchProviderError(error)) {
            console.warn('[catalog-search] provider error', {
                code: 'provider-failure',
                provider: error.provider,
                queryLength: query.length,
                status: error.status,
                type: searchType,
            });
            return Response.json({ error: error.message }, { status: 502 });
        }
        console.error('[catalog-search] unexpected error', {
            code: 'unexpected',
            queryLength: query.length,
            type: searchType,
        });
        return Response.json({ error: 'Catalog search failed. Please try again.' }, { status: 500 });
    }
}
