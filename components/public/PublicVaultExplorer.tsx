'use client';
import { Search,SlidersHorizontal,X } from 'lucide-react';
import { translateMessage } from '../../lib/ui-i18n';
import { translateStatus, translateType } from '../../lib/i18n';
import { useLocale } from '../LocaleProvider';
import { usePathname,useRouter,useSearchParams } from 'next/navigation';
import { useCallback,useMemo } from 'react';
import type { MediaItem } from '../../lib/media';
import PublicLibraryGrid from '../PublicLibraryGrid';
import AppSelect from '../ui/AppSelect';
type SortMode = 'recent' | 'title-asc' | 'status';
type PublicVaultExplorerProps = {
    items: MediaItem[];
};
const controlClassName = 'min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm font-semibold text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-blue-400 focus:ring-2 focus:ring-blue-500/30';
const sortOptions: Array<{
    label: string;
    value: SortMode;
}> = [
    { label: 'Recently added', value: 'recent' },
    { label: 'Title A-Z', value: 'title-asc' },
    { label: 'Status', value: 'status' },
];
export default function PublicVaultExplorer({ items }: PublicVaultExplorerProps) {
    const { locale } = useLocale();
    const uiLabel = (value: string) => translateMessage(locale, value);
    const pathname = usePathname();
    const router = useRouter();
    const searchParams = useSearchParams();
    const typeOptions = useMemo(() => getUniqueOptions(items.map((item) => item.type)), [items]);
    const statusOptions = useMemo(() => getUniqueOptions(items.map((item) => item.status)), [items]);
    const query = searchParams.get('q') ?? '';
    const typeFilter = getOptionParam(searchParams.get('type'), typeOptions);
    const statusFilter = getOptionParam(searchParams.get('status'), statusOptions);
    const sortMode = getSortParam(searchParams.get('sort'));
    const updateUrl = useCallback((updates: Record<string, string | null>) => {
        const params = new URLSearchParams(searchParams.toString());
        params.delete('rating');
        if (params.get('sort') === 'rating-desc') params.delete('sort');
        for (const [key, value] of Object.entries(updates)) {
            if (!value) {
                params.delete(key);
            }
            else {
                params.set(key, value);
            }
        }
        const nextQuery = params.toString();
        router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
    }, [pathname, router, searchParams]);
    const filteredItems = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase();
        const nextItems = items.filter((item) => {
            if (normalizedQuery) {
                const haystack = [item.title, item.type, item.status, ...item.genres]
                    .join(' ')
                    .toLowerCase();
                if (!haystack.includes(normalizedQuery)) {
                    return false;
                }
            }
            if (typeFilter !== 'all' && item.type !== typeFilter) {
                return false;
            }
            if (statusFilter !== 'all' && item.status !== statusFilter) {
                return false;
            }
            return true;
        });
        return sortPublicItems(nextItems, sortMode);
    }, [items, query, sortMode, statusFilter, typeFilter]);
    const hasActiveFilters = query.trim().length > 0 ||
        typeFilter !== 'all' ||
        statusFilter !== 'all' ||
        sortMode !== 'recent';
    function clearFilters() {
        updateUrl({
            q: null,
            sort: null,
            status: null,
            type: null,
        });
    }
    return (<section className="min-w-0 space-y-5">

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">

        <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">

          <div className="min-w-0">

            <div className="inline-flex items-center gap-2 rounded-xl border border-blue-400/20 bg-blue-500/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-blue-100">

              <SlidersHorizontal className="h-4 w-4"/> {uiLabel("Public Vault")} </div>

            <p className="mt-3 text-sm text-slate-400"> {uiLabel("Showing")} <span className="font-semibold text-slate-100">{filteredItems.length}</span>{' '} {uiLabel("of")} <span className="font-semibold text-slate-100">{items.length}</span> {uiLabel("public items")} </p>

          </div>



          {hasActiveFilters ? (<button type="button" onClick={clearFilters} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-4 py-2 text-sm font-semibold text-slate-100 transition hover:border-blue-400/40">

              <X className="h-4 w-4"/> {uiLabel("Clear filters")} </button>) : null}

        </div>



        <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-5">

          <label className="min-w-0 space-y-2 sm:col-span-2 lg:col-span-2">

            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400"> {uiLabel("Search")} </span>

            <div className="relative">

              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"/>

              <input type="search" value={query} onChange={(event) => updateUrl({ q: event.target.value.trim().length > 0 ? event.target.value : null })} placeholder={uiLabel("Search public titles, types, statuses, genres...")} className={`${controlClassName} pl-11`}/>

            </div>

          </label>



          <label className="min-w-0 space-y-2">

            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400"> {uiLabel("Type")} </span>

            <AppSelect ariaLabel={uiLabel("Type filter")} value={typeFilter} onValueChange={(value) => updateUrl({ type: value === 'all' ? null : value })} options={[
            { label: uiLabel("All types"), value: 'all' },
            ...typeOptions.map((type) => ({ label: translateType(locale, type), value: type })),
        ]} className={controlClassName}/>

          </label>



          <label className="min-w-0 space-y-2">

            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400"> {uiLabel("Status")} </span>

            <AppSelect ariaLabel={uiLabel("Status filter")} value={statusFilter} onValueChange={(value) => updateUrl({ status: value === 'all' ? null : value })} options={[
            { label: uiLabel("All statuses"), value: 'all' },
            ...statusOptions.map((status) => ({ label: translateStatus(locale, status), value: status })),
        ]} className={controlClassName}/>

          </label>



          <label className="min-w-0 space-y-2 sm:col-span-2 lg:col-span-1">

            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400"> {uiLabel("Sort")} </span>

            <AppSelect ariaLabel={uiLabel("Sort public vault")} value={sortMode} onValueChange={(value) => updateUrl({ sort: value === 'recent' ? null : value })} options={sortOptions.map(option => ({ ...option, label: uiLabel(option.label) }))} className={controlClassName}/>

          </label>

        </div>

      </div>



      <PublicLibraryGrid emptyMessage={uiLabel(items.length === 0 ? "No public items yet." : "No items match these filters.")} items={filteredItems}/>

    </section>);
}
function getUniqueOptions(values: string[]) {
    return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort((left, right) => left.localeCompare(right));
}
function getOptionParam(value: string | null, options: string[]) {
    return value && options.includes(value) ? value : 'all';
}
function getSortParam(value: string | null): SortMode {
    return sortOptions.some((option) => option.value === value) ? (value as SortMode) : 'recent';
}
function sortPublicItems(items: MediaItem[], sortMode: SortMode) {
    const copy = [...items];
    switch (sortMode) {
        case 'title-asc':
            return copy.sort((left, right) => left.title.localeCompare(right.title));
        case 'status':
            return copy.sort((left, right) => left.status.localeCompare(right.status) || left.title.localeCompare(right.title));
        case 'recent':
        default:
            return copy.sort((left, right) => getTimestamp(right.createdAt) - getTimestamp(left.createdAt) ||
                left.title.localeCompare(right.title));
    }
}
function getTimestamp(value: string | null) {
    if (!value) {
        return 0;
    }
    const timestamp = new Date(value).getTime();
    return Number.isNaN(timestamp) ? 0 : timestamp;
}
