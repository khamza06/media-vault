'use client';
import { getGenreBadgeClass,translateGenre } from '../lib/genres';
import { translateStatus, translateType } from '../lib/i18n';
import { useLocale } from './LocaleProvider';
import { formatProgressValue,type MediaItem } from '../lib/media';
import { mediaCardGridClassName } from '../lib/media-card-grid';
import CoverPlaceholder from './CoverPlaceholder';
import EmptyVaultState from './EmptyVaultState';
import { SafeMediaImage as Image } from './SafeMediaImage';
type PublicLibraryGridProps = {
    emptyMessage?: string;
    items: MediaItem[];
};
export default function PublicLibraryGrid({ emptyMessage, items, }: PublicLibraryGridProps) {
    const { locale } = useLocale();
    if (items.length === 0) {
        return <EmptyVaultState message={emptyMessage ?? "This public vault is empty right now."}/>;
    }
    return (<div className={mediaCardGridClassName}>

      {items.map((item) => (<article key={item.id} className="group min-w-0">

          <div className="glass-panel-soft relative aspect-[2/3] overflow-hidden rounded-xl border border-white/10 transition-all duration-300 group-hover:border-blue-400/30 group-hover:shadow-[0_0_20px_rgba(59,130,246,0.2)]">

            {item.imageUrl ? (<Image src={item.imageUrl} alt={item.title} fill sizes="(max-width: 768px) 50vw, (max-width: 1280px) 33vw, 16vw" className="object-cover transition-transform duration-300 group-hover:scale-105"/>) : (<CoverPlaceholder title={item.title} type={translateType(locale, item.type)}/>)}



            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950 via-slate-950/75 to-transparent p-3">

              <div className="flex flex-wrap items-center gap-2">

                <span className="rounded-xl border border-white/10 bg-slate-900/80 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-100">

            {translateStatus(locale, item.status)}

                </span>

                <span className="rounded-xl border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-slate-300">

            {translateType(locale, item.type)}

                </span>

              </div>

            </div>

          </div>



          <div className="mt-3 space-y-2">

            <h2 className="line-clamp-2 min-h-10 text-sm font-semibold leading-5 text-white" title={item.title}>

              {item.title}

            </h2>

            <p className="text-xs text-slate-400">{formatProgressValue(item, locale)}</p>



            {item.genres.length > 0 ? (<div className="flex flex-wrap gap-1.5">

                {item.genres.slice(0, 3).map((genre) => (<span key={genre} className={`rounded-xl border px-2 py-1 text-[10px] ${getGenreBadgeClass(genre)}`}>

                    {translateGenre(genre, locale)}

                  </span>))}

                {item.genres.length > 3 ? (<span className="rounded-xl border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-slate-300">

                    +{item.genres.length - 3}

                  </span>) : null}

              </div>) : null}

          </div>

        </article>))}

    </div>);
}
