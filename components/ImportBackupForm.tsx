'use client';
import { useV13Copy } from './useV13Copy';
import { Check,FileJson2,RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo,useRef,useState } from 'react';
import { restoreBackupItemsAction } from '../app/actions/backup';
import { restoreBackupCollectionsAction,type CollectionRestoreResult } from '../app/actions/backup-collections';
import { restoreBackupHistoryAction } from '../app/actions/backup-history';
import { extractBackupItems,getBackupTrackingError,type VaultExportItem } from '../lib/backup';
import { MAX_BACKUP_RESTORE_BYTES,parseBackupCollections,type VaultExportList } from '../lib/backup-collections';
import { parseBackupHistory,type BackupHistory } from '../lib/backup-history';
import { pendingHistoryRestore,restoreHistoryBatches,unconfirmedCollectionRestoreResult,validateCollectionRestoreResult,type HistoryRestoreSummary } from '../lib/backup-restore-reporting';
import { parseBackupWorkIdentity } from '../lib/independent-work';
import { mediaStatuses,mediaTypes } from '../lib/media';
import { displayError,formatText } from '../lib/ui-copy';
import { useToast } from './ToastProvider';
import ActionFeedback from './ui/ActionFeedback';
import LocalizedFileInput from './ui/LocalizedFileInput';
type PreviewCandidate = {
    item: VaultExportItem;
    key: string;
    reason: string | null;
    valid: boolean;
};
type RestoreResult = Awaited<ReturnType<typeof restoreBackupItemsAction>> | CollectionRestoreResult;
function isCollectionResult(value: RestoreResult): value is CollectionRestoreResult {
    return 'listsRestored' in value && typeof value.listsRestored === 'number';
}
const PREVIEW_LIMIT = 250;
export default function ImportBackupForm() {
    const copy = useV13Copy();
    const router = useRouter();
    const { showToast } = useToast();
    const [fileName, setFileName] = useState('');
    const [previewItems, setPreviewItems] = useState<PreviewCandidate[]>([]);
    const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
    const [isParsing, setIsParsing] = useState(false);
    const [isRestoring, setIsRestoring] = useState(false);
    const [message, setMessage] = useState('');
    const [messageTone, setMessageTone] = useState<'error' | 'success' | null>(null);
    const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null);
    const [previewLists, setPreviewLists] = useState<VaultExportList[]>([]);
    const [selectedListIds, setSelectedListIds] = useState<Set<string>>(() => new Set());
    const [isV2, setIsV2] = useState(false);
    const [backupHistory, setBackupHistory] = useState<BackupHistory | null>(null);
    const [historyRestoreResult, setHistoryRestoreResult] = useState<HistoryRestoreSummary | null>(null);
    const restoringRef = useRef(false);
    const validItems = useMemo(() => previewItems.filter((candidate) => candidate.valid), [previewItems]);
    const selectedItems = useMemo(() => validItems
        .filter((candidate) => selectedKeys.has(candidate.key))
        .map((candidate) => candidate.item), [selectedKeys, validItems]);
    const typeBreakdown = useMemo(() => buildBreakdown(validItems, 'type'), [validItems]);
    const statusBreakdown = useMemo(() => buildBreakdown(validItems, 'status'), [validItems]);
    const selectedLists = previewLists.filter((list) => selectedListIds.has(list.id));
    const selectedItemIds = new Set(selectedItems.map((item) => item.id));
    const selectedHistoryEvents = backupHistory?.progress_events.filter(event => selectedItemIds.has(event.item_id)) ?? [];
    const overallSuccess = restoreResult?.success === true && !isRestoring &&
        (!backupHistory || historyRestoreResult?.success === true);
    async function handleFileChange(file: File | null) {
        setFileName(file?.name ?? '');
        setPreviewItems([]);
        setSelectedKeys(new Set());
        setMessage('');
        setMessageTone(null);
        setRestoreResult(null);
        setPreviewLists([]);
        setSelectedListIds(new Set());
        setIsV2(false);
        setBackupHistory(null);
        setHistoryRestoreResult(null);
        if (!file) {
            return;
        }
        setIsParsing(true);
        try {
            if (file.size > 20 * 1024 * 1024) {
                setMessage("Backup is too large to preview. Choose a JSON file smaller than 20 MB.");
                setMessageTone('error');
                return;
            }
            const parsed = JSON.parse(await file.text()) as unknown;
            const isV3 = isRecord(parsed) && parsed.version === 3;
            const parsedHistory = parseBackupHistory(parsed);
            if (isV3 && parsedHistory.error) {
                setMessage(parsedHistory.error);
                setMessageTone('error');
                return;
            }
            const items = isV3 && isRecord(parsed) && Array.isArray(parsed.items) ? parsed.items : extractBackupItems(parsed);
            if (!items) {
                setMessage("Backup file format is not recognized.");
                setMessageTone('error');
                setIsParsing(false);
                return;
            }
            const collections = parseBackupCollections(parsed);
            if (collections.error) {
                setMessage(collections.error);
                setMessageTone('error');
                return;
            }
            const version2 = isRecord(parsed) && (parsed.version === 2 || parsed.version === 3);
            setIsV2(version2);
            setBackupHistory(parsedHistory.history);
            setPreviewLists(collections.lists);
            const candidates = items.map((item, index) => normalizePreviewCandidate(item, index));
            const validKeys = candidates
                .filter((candidate) => candidate.valid)
                .map((candidate) => candidate.key);
            setPreviewItems(candidates);
            setSelectedKeys(new Set(validKeys));
            setMessage(validKeys.length > 0 || collections.lists.length > 0
                ? "Backup parsed. Review the preview, choose items and optional lists, then restore your selection." : "No valid Media Vault items were found in this backup.");
            setMessageTone(validKeys.length > 0 || collections.lists.length > 0 ? 'success' : 'error');
        }
        catch {
            setMessage("Backup file is not valid JSON.");
            setMessageTone('error');
        }
        finally {
            setIsParsing(false);
        }
    }
    function selectAll() {
        setSelectedKeys(new Set(validItems.map((candidate) => candidate.key)));
    }
    function deselectAll() {
        setSelectedKeys(new Set());
    }
    function toggleSelection(key: string) {
        setSelectedKeys((current) => {
            const next = new Set(current);
            if (next.has(key)) {
                next.delete(key);
            }
            else {
                next.add(key);
            }
            return next;
        });
    }
    async function handleRestore() {
        if (restoringRef.current)
            return;
        if (selectedItems.length === 0 && selectedLists.length === 0) {
            setMessage("Select at least one valid backup item or list to restore.");
            setMessageTone('error');
            return;
        }
        if (isV2 && new TextEncoder().encode(JSON.stringify({ items: selectedItems, lists: selectedLists })).byteLength > MAX_BACKUP_RESTORE_BYTES) {
            setMessage("Selection is too large. Choose fewer items/lists and restore in smaller groups.");
            setMessageTone('error');
            return;
        }
        restoringRef.current = true;
        setIsRestoring(true);
        setMessage('');
        setMessageTone(null);
        setRestoreResult(null);
        setHistoryRestoreResult(backupHistory ? pendingHistoryRestore(selectedHistoryEvents.length) : null);
        try {
            const selection = { items: selectedItems.length, lists: selectedLists.length,
                memberships: selectedLists.reduce((sum, list) => sum + list.item_ids.length, 0) };
            const result: RestoreResult = isV2
                ? validateCollectionRestoreResult(await restoreBackupCollectionsAction({ items: selectedItems, lists: selectedLists }), selection)
                    ?? unconfirmedCollectionRestoreResult(selection)
                : await restoreBackupItemsAction(selectedItems);
            setRestoreResult(result);
            if (result.restored > 0 || (isCollectionResult(result) && result.listsRestored > 0))
                router.refresh();
            if (!result.success) {
                const error = result.error ?? 'Restore failed. Please try again.';
                setMessage(error);
                setMessageTone('error');
                showToast(error, 'error');
                return;
            }
            if (backupHistory) {
                const refs = selectedItems.map((item) => ({ id: item.id, title: item.title, type: item.type, external_source: item.external_source ?? null, external_id: item.external_id ?? null, ...(item.work_identity ? { work_identity: item.work_identity } : {}) }));
                const historyResult = await restoreHistoryBatches(selectedHistoryEvents, async (batch) => {
                    const batchIds = new Set(batch.map((event) => event.item_id));
                    return restoreBackupHistoryAction({ sourceUserId: backupHistory.source_user_id, items: refs.filter((item) => batchIds.has(item.id)), events: batch });
                });
                setHistoryRestoreResult(historyResult);
                if (!historyResult.success) {
                    const partialMessage = "Progress history restore failed. Items and lists may already be restored; retry history after reviewing your vault.";
                    setMessage(`${partialMessage} ${historyResult.error ?? ''}`);
                    setMessageTone('error');
                    showToast(partialMessage, 'error');
                    return;
                }
            }
            const summary = formatText("Restored {value0} items. Already restored {value1}. Conflicted {value2}. Skipped by policy {value3}. Failed {value4}.", { value0: result.restored, value1: result.alreadyRestored ?? 0, value2: result.conflicted ?? 0, value3: result.skipped, value4: result.failed });
            setMessage(summary);
            setMessageTone('success');
            showToast(summary);
            router.refresh();
        }
        catch {
            setMessage("Could not finish restoring. Some changes may have saved. Retry the same selection; original UUIDs prevent duplicate inserts. Existing records are not overwritten.");
            setMessageTone('error');
        }
        finally {
            restoringRef.current = false;
            setIsRestoring(false);
        }
    }
    return (<section className="min-w-0 rounded-xl border border-slate-800 bg-slate-900 p-5 shadow-2xl shadow-slate-950/30 sm:p-7">
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 text-blue-100">
          <RotateCcw className="h-5 w-5"/>
        </span>
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-tight text-white"> {copy("Restore Preview")} </h2>
          <p className="mt-3 text-sm leading-6 text-slate-300"> {copy("Upload a Media Vault JSON backup and restore selected records by original UUID. Names are not identity. Existing records are not overwritten.")} </p>
          <p className="mt-2 text-xs leading-5 text-slate-500"> {copy("JSON is recommended for restoring your vault. CSV is best for spreadsheets and may not preserve every field.")} </p>
          <p className="mt-2 text-xs leading-5 text-slate-400">{copy('Restoring local work associations requires the original catalog works. Missing works are reported without creating unlinked copies.')}</p>
          {backupHistory ? <p className="mt-2 text-xs leading-5 text-amber-100">{copy("Restoring progress history rebinds it to your current account. Original event IDs and timestamps are kept.")}</p> : null}
        </div>
      </div>

      <div className="mt-5 space-y-4">
        <LocalizedFileInput aria-label={copy("Media Vault backup file")} type="file" accept="application/json,.json" onChange={(event) => void handleFileChange(event.target.files?.[0] ?? null)} disabled={isParsing || isRestoring}/>

        {fileName ? (<p className="text-sm text-slate-300"> {copy("Selected:")} {fileName}</p>) : (<p className="text-sm text-slate-400"> {copy("Choose a Media Vault JSON export to preview before restoring.")} </p>)}

        {isRestoring || isParsing ? (<ActionFeedback tone="pending">{isRestoring ? copy("Restoring selected items...") : copy("Reading backup...")}</ActionFeedback>) : message ? <ActionFeedback tone={messageTone ?? 'success'}>{messageTone === 'error' ? displayError(message) : message}</ActionFeedback> : null}

        {previewItems.length > 0 || previewLists.length > 0 ? (<div className="min-w-0 space-y-4 rounded-xl border border-slate-800 bg-slate-950 p-4">
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <PreviewStat label={copy("Total in backup")} value={String(previewItems.length)}/>
              <PreviewStat label={copy("Valid items")} value={String(validItems.length)}/>
              <PreviewStat label={copy("Invalid/skipped")} value={String(previewItems.length - validItems.length)}/>
              <PreviewStat label={copy("Selected")} value={String(selectedItems.length)}/>
            </div>

            <Breakdown title={copy("Type breakdown")} items={typeBreakdown}/>
            <Breakdown title={copy("Status breakdown")} items={statusBreakdown}/>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-slate-400"> {copy("Showing first")} {Math.min(PREVIEW_LIMIT, previewItems.length)} {copy("of")} {' '}
                {previewItems.length} {copy("rows. Selection applies to all valid parsed items.")} </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <button type="button" onClick={selectAll} disabled={isRestoring || validItems.length === 0} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-100 transition hover:border-blue-400/40 disabled:opacity-60"> {copy("Select all")} </button>
                <button type="button" onClick={deselectAll} disabled={isRestoring || selectedKeys.size === 0} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-100 transition hover:border-blue-400/40 disabled:opacity-60"> {copy("Deselect all")} </button>
              </div>
            </div>

            <div className="max-h-[520px] min-w-0 space-y-3 overflow-y-auto pr-1">
              {previewItems.slice(0, PREVIEW_LIMIT).map((candidate) => (<PreviewRow key={candidate.key} candidate={candidate} checked={selectedKeys.has(candidate.key)} disabled={isRestoring || !candidate.valid} onToggle={() => toggleSelection(candidate.key)}/>))}
            </div>

            {isV2 ? (<section className="min-w-0 rounded-xl border border-slate-800 bg-slate-900 p-4">
                <h3 className="font-semibold text-slate-100"> {copy("Lists in backup:")} {previewLists.length}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-400"> {copy("List restore is optional. New lists are private. Original list UUIDs allow retries to repair missing links. Only selected items with verified UUIDs are linked.")} </p>
                <p className="mt-2 text-xs text-slate-400"> {copy("Selected lists:")} {selectedLists.length} {". Restore up to 100 lists and 2,000 items in one group."} </p>
                <div className="my-3 flex flex-wrap gap-2">
                  <button type="button" disabled={isRestoring || !previewLists.length} onClick={() => setSelectedListIds(new Set(previewLists.map((list) => list.id)))} className="min-h-11 rounded-xl border border-slate-700 px-3 py-2 text-sm text-slate-100 disabled:opacity-50"> {copy("Select all lists")} </button>
                  <button type="button" disabled={isRestoring || !selectedListIds.size} onClick={() => setSelectedListIds(new Set())} className="min-h-11 rounded-xl border border-slate-700 px-3 py-2 text-sm text-slate-100 disabled:opacity-50"> {copy("Deselect lists")} </button>
                </div>
                <div className="max-h-80 space-y-2 overflow-y-auto">
                  {previewLists.slice(0, PREVIEW_LIMIT).map((list) => (<label key={list.id} className="flex min-w-0 items-start gap-3 rounded-xl border border-slate-800 bg-slate-950 p-3 focus-within:ring-2 focus-within:ring-blue-400">
                      <input aria-label={formatText("Restore list {value0}", { value0: list.name })} type="checkbox" checked={selectedListIds.has(list.id)} disabled={isRestoring} className="mt-1 h-5 w-5 shrink-0 accent-blue-500" onChange={() => setSelectedListIds((current) => {
                        const next = new Set(current);
                        if (next.has(list.id))
                            next.delete(list.id);
                        else
                            next.add(list.id);
                        return next;
                    })}/>
                      <span className="min-w-0 text-sm"><span className="block break-words font-semibold text-slate-100">{list.name}</span>
                        {list.description ? <span className="mt-1 block whitespace-pre-wrap break-words text-slate-400">{list.description}</span> : null}
                        <span className="mt-1 block text-xs text-slate-400">{list.item_ids.length} {copy("links;")} {list.item_ids.filter((id) => selectedItemIds.has(id)).length} {copy("reference selected items")} </span>
                      </span>
                    </label>))}
                </div>
                {previewLists.length > PREVIEW_LIMIT ? <p className="mt-2 text-xs text-slate-400"> {copy("Showing first")} {PREVIEW_LIMIT} {copy("lists. Select all applies to every parsed list; restore in smaller groups if needed.")} </p> : null}
              </section>) : <p className="text-xs text-slate-400"> {copy("This legacy backup contains items only. Export JSON v2 to include lists.")} </p>}
          </div>) : null}

        {restoreResult ? (<div data-testid="restore-result" data-status={overallSuccess ? copy('success') : copy('incomplete')} className={`rounded-xl border px-4 py-3 text-sm ${overallSuccess ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100' : 'border-amber-500/30 bg-amber-500/10 text-amber-100'}`}>
            <p className="font-semibold">{formatText("Restored {value0} items. Already restored {value1}. Conflicted {value2}. Skipped by policy {value3}. Failed {value4}.", { value0: restoreResult.restored, value1: restoreResult.alreadyRestored ?? 0, value2: restoreResult.conflicted ?? 0, value3: restoreResult.skipped, value4: restoreResult.failed })} {copy("Invalid")} {restoreResult.invalid}.</p>
            {isCollectionResult(restoreResult) ? <div className="mt-2 space-y-2">
              <p> {copy("Lists: restored")} {restoreResult.listsRestored} {copy(", skipped")} {restoreResult.listsSkipped} {copy(", failed")} {restoreResult.listsFailed}.</p>
              <p> {copy("Memberships: restored")} {restoreResult.membershipsRestored} {copy(", skipped")} {restoreResult.membershipsSkipped} {copy(", failed")} {restoreResult.membershipsFailed}.</p>
              <p>{formatText("Already restored lists: {value0}. Already restored memberships: {value1}.", { value0: restoreResult.listsAlreadyRestored ?? 0, value1: restoreResult.membershipsAlreadyRestored ?? 0 })}</p>
              {restoreResult.operations ? <>
                <p>{formatText('Lists: selected {value0}. Attempted {value1}. Unresolved {value2}. Not attempted {value3}.', { value0: restoreResult.operations.lists.selected, value1: restoreResult.operations.lists.attempted, value2: restoreResult.operations.lists.unresolved, value3: restoreResult.operations.lists.notAttempted })}</p>
                <p>{formatText('Memberships: selected {value0}. Attempted {value1}. Unresolved {value2}. Not attempted {value3}.', { value0: restoreResult.operations.memberships.selected, value1: restoreResult.operations.memberships.attempted, value2: restoreResult.operations.memberships.unresolved, value3: restoreResult.operations.memberships.notAttempted })}</p>
              </> : null}
              {restoreResult.warnings.map((warning) => <p key={warning} className="text-xs leading-5">{warning}</p>)}
              {restoreResult.listsRestored > 0 ? <Link href="/lists" className="inline-flex min-h-11 items-center rounded-xl border border-slate-600 px-3 py-2 text-sm text-white"> {copy("Review restored lists")} </Link> : null}
            </div> : null}
            {backupHistory ? <p className="mt-2">{formatText("Progress history restored: {value0} events. Skipped {value1}. Failed {value2}.", { value0: historyRestoreResult?.restored ?? 0, value1: historyRestoreResult?.skipped ?? 0, value2: historyRestoreResult?.failed ?? 0 })} {formatText('Selected {value0}. Attempted {value1}. Unresolved {value2}. Not attempted {value3}.', { value0: historyRestoreResult?.selected ?? selectedHistoryEvents.length, value1: historyRestoreResult?.attempted ?? 0, value2: historyRestoreResult?.unresolved ?? 0, value3: historyRestoreResult?.notAttempted ?? selectedHistoryEvents.length })}</p> : null}
            {restoreResult.restored > 0 ? (<Link href="/library" className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border border-emerald-300/40 bg-emerald-500/20 px-4 py-2 text-sm font-bold text-white transition hover:bg-emerald-400/25"> {copy("Go to Library")} </Link>) : null}
          </div>) : null}

        <button type="button" onClick={() => void handleRestore()} disabled={isParsing || isRestoring || (selectedItems.length === 0 && selectedLists.length === 0)} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-500 px-5 py-3 text-sm font-semibold text-white shadow-[0_16px_40px_rgba(59,130,246,0.32)] transition hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto">
          <FileJson2 className="h-4 w-4"/>
          {isRestoring ? copy('Restoring...') : selectedLists.length ? copy("Restore selected items and lists") : copy("Restore selected items")}
        </button>
      </div>
    </section>);
}
function PreviewStat({ label, value }: {
    label: string;
    value: string;
}) {
    return (<div className="rounded-xl border border-slate-800 bg-slate-900 px-4 py-3">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
        {label}
      </p>
      <p className="mt-2 text-2xl font-bold text-white">{value}</p>
    </div>);
}
function Breakdown({ items, title }: {
    items: Array<{
        label: string;
        value: number;
    }>;
    title: string;
}) {
    if (items.length === 0) {
        return null;
    }
    return (<div>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
        {title}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {items.map((item) => (<span key={item.label} className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200">
            {item.label}: {item.value}
          </span>))}
      </div>
    </div>);
}
function PreviewRow({ candidate, checked, disabled, onToggle, }: {
    candidate: PreviewCandidate;
    checked: boolean;
    disabled: boolean;
    onToggle: () => void;
}) {
    const copy = useV13Copy();
    const item = candidate.item;
    return (<label className={`grid min-w-0 cursor-pointer gap-3 rounded-xl border p-4 transition sm:grid-cols-[auto_1fr] ${checked
            ? 'border-blue-400/60 bg-blue-500/10'
            : 'border-slate-800 bg-slate-900 hover:border-blue-400/30'} ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}>
      <span className={`inline-flex h-7 w-7 items-center justify-center rounded-xl border ${checked ? 'border-blue-300 bg-blue-500 text-white' : 'border-slate-600 text-transparent'}`}>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={onToggle} className="sr-only"/>
        <Check className="h-4 w-4"/>
      </span>

      <span className="min-w-0">
        <span className="block truncate text-sm font-bold text-white">{item.title}</span>
        <span className="mt-1 block text-xs text-slate-400">
          {item.type || 'Unknown type'} · {item.status || 'Unknown status'} {copy("· Progress")} {' '}
          {item.progress ?? 0}
          {typeof item.rating === 'number' ? formatText(" · Rating {value0}/10", { value0: item.rating }) : copy(" · Unrated")}
        </span>
        <span className="mt-2 flex flex-wrap gap-2 text-[11px] font-semibold uppercase tracking-[0.12em]">
          <span className="rounded-xl border border-slate-700 bg-slate-950 px-2 py-1 text-slate-300">
            {item.notes ? copy("Has notes") : copy("No notes")}
          </span>
          <span className="rounded-xl border border-slate-700 bg-slate-950 px-2 py-1 text-slate-300">
            {item.image_url ? copy("Has cover") : copy("No cover")}
          </span>
          {item.external_source && item.external_id ? (<span className="rounded-xl border border-slate-700 bg-slate-950 px-2 py-1 text-slate-300">
              {item.external_source} #{item.external_id}
            </span>) : null}
        </span>
        {!candidate.valid && candidate.reason ? (<span className="mt-2 block text-xs text-red-200">{candidate.reason}</span>) : null}
      </span>
    </label>);
}
function normalizePreviewCandidate(value: unknown, index: number): PreviewCandidate {
    const record = isRecord(value) ? value : {};
    const item = toPreviewItem(record, index);
    const reason = getBackupTrackingError(value) ?? validatePreviewItem(item);
    return {
        item,
        key: `${index}-${item.id || item.title || 'backup-item'}`,
        reason,
        valid: reason === null,
    };
}
function toPreviewItem(record: Record<string, unknown>, index: number): VaultExportItem {
    const identity = parseBackupWorkIdentity(record.work_identity, String(record.type));
    return {
        ...(identity ? { work_identity: identity } : {}),
        completed_at: getNullableString(record.completed_at),
        created_at: getNullableString(record.created_at),
        external_id: getNullableString(record.external_id),
        external_rating_label: getNullableString(record.external_rating_label),
        external_rating_value: getNullableNumber(record.external_rating_value),
        external_source: getNullableString(record.external_source),
        favorite: record.favorite === true,
        genres: Array.isArray(record.genres)
            ? record.genres.filter((genre): genre is string => typeof genre === 'string')
            : [],
        id: getString(record.id) || `backup-row-${index + 1}`,
        image_url: getNullableString(record.image_url),
        last_progress_at: getNullableString(record.last_progress_at),
        notes: getString(record.notes),
        progress: getNumberOrZero(record.progress),
        rating: getNullableNumber(record.rating),
        started_at: getNullableString(record.started_at),
        status: getString(record.status),
        title: getString(record.title),
        total_progress: getNullableNumber(record.total_progress),
        type: getString(record.type),
        ...(Object.hasOwn(record, 'volume_progress')
            ? { volume_progress: getNullableNumber(record.volume_progress) }
            : {}),
    };
}
function validatePreviewItem(item: VaultExportItem) {
    if (!item.title.trim()) {
        return "Missing title.";
    }
    if (!mediaTypes.includes(item.type as (typeof mediaTypes)[number])) {
        return "Unsupported media type.";
    }
    if (!mediaStatuses.includes(item.status as (typeof mediaStatuses)[number])) {
        return "Unsupported status.";
    }
    if (typeof item.rating === 'number' && (!Number.isInteger(item.rating) || item.rating < 1 || item.rating > 10)) {
        return "Rating must be 1-10.";
    }
    if (!Number.isInteger(item.progress) || item.progress < 0) {
        return "Progress must be 0 or more.";
    }
    return null;
}
function buildBreakdown(items: PreviewCandidate[], field: 'status' | 'type') {
    const counts = new Map<string, number>();
    for (const candidate of items) {
        const value = candidate.item[field] || 'Unknown';
        counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return [...counts.entries()]
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}
function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
function getString(value: unknown) {
    return typeof value === 'string' ? value : '';
}
function getNullableString(value: unknown) {
    return typeof value === 'string' && value.length > 0 ? value : null;
}
function getNullableNumber(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function getNumberOrZero(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
