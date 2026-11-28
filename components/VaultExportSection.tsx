'use client';
import { useV13Copy } from './useV13Copy';
import { Download,FileJson2,FileSpreadsheet } from 'lucide-react';
import { useState } from 'react';
import { getVaultExportFilename,serializeVaultExportCsv,serializeVaultExportJson,type VaultExportItem,} from '../lib/backup';
import type { VaultExportList } from '../lib/backup-collections';
import type { BackupHistory } from '../lib/backup-history';
import { countNoun,formatText } from '../lib/ui-copy';
type VaultExportSectionProps = {
    items: VaultExportItem[];
    lists?: VaultExportList[];
    listExportError?: string | null;
    listExportWarning?: string | null;
    history?: BackupHistory;
    historyExportError?: string | null;
};
export default function VaultExportSection({ items, lists, listExportError, listExportWarning, history, historyExportError }: VaultExportSectionProps) {
    const copy = useV13Copy();
    const [activeFormat, setActiveFormat] = useState<'json' | 'csv' | null>(null);
    const [scope, setScope] = useState<'private-backup' | 'share-export'>('private-backup');
    const [message, setMessage] = useState('');
    const [messageTone, setMessageTone] = useState<'error' | 'success' | null>(null);
    async function downloadExport(format: 'json' | 'csv') {
        if (items.length === 0 && (format === 'csv' || !lists?.length)) {
            setMessage("Your vault is empty. Add items or create a list before exporting JSON.");
            setMessageTone('error');
            return;
        }
        setActiveFormat(format);
        setMessage('');
        setMessageTone(null);
        try {
            const content = format === 'json' ? serializeVaultExportJson(items, lists, scope, scope === 'private-backup' ? history : undefined) : serializeVaultExportCsv(items, scope);
            const mimeType = format === 'json' ? 'application/json' : 'text/csv;charset=utf-8';
            const blob = new Blob([content], { type: mimeType });
            const objectUrl = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = objectUrl;
            anchor.download = getVaultExportFilename(format);
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            URL.revokeObjectURL(objectUrl);
            setMessage(formatText("{value0} export ready. Downloaded {value1} item{value2}.{value3}", { value0: format.toUpperCase(), value1: items.length, value2: items.length === 1 ? '' : 's', value3: format === 'json' && lists ? formatText(" Includes {value0} lists. Sharing settings are not included.", { value0: lists.length }) : '' }));
            setMessageTone('success');
        }
        catch {
            setMessage("Export failed. Please try again.");
            setMessageTone('error');
        }
        finally {
            setActiveFormat(null);
        }
    }
    return (<section className="min-w-0 rounded-xl border border-slate-800 bg-slate-900 p-5 shadow-2xl shadow-slate-950/30 sm:p-7">

      <div className="flex min-w-0 items-start gap-3">

        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 text-blue-100">

          <Download className="h-5 w-5"/>

        </span>

        <div className="min-w-0">

          <h2 className="text-2xl font-semibold tracking-tight text-white"> {copy("Export your vault")} </h2>

          <p className="mt-3 text-sm leading-6 text-slate-300"> {copy("Download your Media Vault library as JSON or CSV. JSON is recommended for restoring a Media Vault backup; CSV is best for spreadsheets.")} </p>

        </div>

      </div>

      <p className="mt-4 text-sm text-slate-400">{scope === 'private-backup' && history ? copy("JSON v3 includes private progress history.") : <>JSON {lists ? copy("v2 includes items, lists and their memberships. Restored lists are always private.") : copy("v1 contains items only.")}</>} {copy("CSV contains items only; progress history is not included.")} </p>

      <p className="mt-2 text-sm text-slate-400">{copy('Private JSON preserves catalog work associations. CSV and shared exports do not include them.')}</p>

      {scope === 'private-backup' && historyExportError ? <p role="alert" className="mt-3 break-words rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">{copy("Progress history is unavailable, so private JSON export is disabled.")} {historyExportError}</p> : null}

      {listExportError || listExportWarning ? <p role={listExportError ? copy('alert') : copy('status')} className="mt-3 break-words rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">{listExportError ?? listExportWarning}</p> : null}



      <div className="mt-4">

        <label htmlFor="vault-export-scope" className="block text-sm font-medium text-slate-200">{copy("Export scope")}</label>

        <select id="vault-export-scope" value={scope} onChange={(event) => setScope(event.target.value as typeof scope)} className="mt-2 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 sm:max-w-sm">

          <option value="private-backup">{copy("Private backup")}</option>

          <option value="share-export">{copy("Share export")}</option>

        </select>

        <p className="mt-2 text-sm leading-6 text-amber-100">{scope === 'private-backup' ? copy("Private backup includes your private notes and tracking labels.") : copy("Share export excludes notes, labels, totals, and metadata; it is not a complete restore.")}</p>

      </div>



      <div className="mt-5 grid min-w-0 gap-3 sm:grid-cols-2">

        <button type="button" onClick={() => void downloadExport('json')} disabled={activeFormat !== null || Boolean(listExportError) || (scope === 'private-backup' && Boolean(historyExportError))} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-blue-500 px-5 py-3 text-sm font-semibold text-white shadow-[0_16px_40px_rgba(59,130,246,0.32)] transition hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-70">

          <FileJson2 className="h-4 w-4"/>

          {activeFormat === 'json' ? copy("Preparing JSON...") : copy("Export JSON")}

        </button>



        <button type="button" onClick={() => void downloadExport('csv')} disabled={activeFormat !== null} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-5 py-3 text-sm font-semibold text-slate-100 transition hover:border-blue-400/30 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-70">

          <FileSpreadsheet className="h-4 w-4"/>

          {activeFormat === 'csv' ? copy("Preparing CSV...") : copy("Export CSV")}

        </button>

      </div>



      {message ? (<p className={`mt-4 rounded-xl px-4 py-3 text-sm ${messageTone === 'success'
                ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
                : 'border border-red-500/30 bg-red-500/10 text-red-200'}`}>

          {message}

        </p>) : null}



      <p className="mt-4 text-xs text-slate-500"> {copy("Current export size:")} {items.length} {countNoun(items.length, "item")}.

      </p>

    </section>);
}
