import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Files, FolderOpen, RefreshCw, Square, Upload } from 'lucide-react';
import { getToday } from '../../shared/certificate-status.js';
import {
  BulkItem,
  BulkItemStatus,
  BulkPreview,
  buildReportCsv,
  getRemainingItems,
  getSelectedItems,
  runUploads,
  SavedResult,
  STATUS_LABELS,
  StopUploadError,
  UploadOutcome,
} from '../utils/bulkUpload';
import { formatFileSize } from '../utils/fileHelpers';

interface BulkUploadViewProps {
  onUploaded: () => Promise<void>;
}

type PreviewTab = BulkItemStatus | 'unlisted';

const TAB_ORDER: BulkItemStatus[] = ['ready', 'has_document', 'file_missing', 'record_missing', 'duplicate', 'invalid'];
const SYSTEM_FILES = /^(\..*|thumbs\.db|desktop\.ini|~\$.*)$/i;

async function uploadItem(item: BulkItem, file: File, replaceExisting: boolean): Promise<SavedResult> {
  const body = new FormData();
  body.append('recordId', item.recordId ?? '');
  body.append('fileName', file.name);
  body.append('replaceExisting', String(replaceExisting));
  body.append('file', file);
  let response: Response;
  try {
    response = await fetch('/api/bulk-upload/file', { method: 'POST', body, credentials: 'same-origin' });
  } catch {
    throw new Error('The connection failed or the file can no longer be read.');
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw new StopUploadError('Your session has expired. Sign in again in another tab, then press Retry.');
  if (response.status === 403) throw new StopUploadError(data.error || 'Administrator access required.');
  if (!response.ok) throw new Error(data.error || `Upload failed (${response.status}).`);
  return data.result;
}

export function BulkUploadView({ onUploaded }: BulkUploadViewProps) {
  const [manifest, setManifest] = useState<File | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<BulkPreview | null>(null);
  const [tab, setTab] = useState<PreviewTab>('ready');
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [outcomes, setOutcomes] = useState<Map<number, UploadOutcome>>(new Map());
  const [phase, setPhase] = useState<'setup' | 'checking' | 'uploading' | 'finished'>('setup');
  const [error, setError] = useState('');
  const stopRef = useRef(false);

  const busy = phase === 'checking' || phase === 'uploading';

  // Signing out unmounts this view: let the current files finish and send no more.
  useEffect(() => () => { stopRef.current = true; }, []);

  useEffect(() => {
    if (phase !== 'uploading') return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [phase]);

  const reset = () => {
    setPreview(null);
    setOutcomes(new Map());
    setPhase('setup');
    setError('');
  };

  const chooseManifest = (event: ChangeEvent<HTMLInputElement>) => {
    setManifest(event.target.files?.[0] ?? null);
    event.target.value = '';
    reset();
  };

  const chooseFiles = (event: ChangeEvent<HTMLInputElement>) => {
    setFiles(Array.from(event.target.files ?? []).filter((file) => !SYSTEM_FILES.test(file.name)));
    event.target.value = '';
    reset();
  };

  const check = async () => {
    if (!manifest) return;
    reset();
    setPhase('checking');
    try {
      const body = new FormData();
      body.append('files', JSON.stringify(files.map((file) => ({ name: file.name, size: file.size }))));
      body.append('manifest', manifest);
      const response = await fetch('/api/bulk-upload/preview', { method: 'POST', body, credentials: 'same-origin' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Check failed (${response.status}).`);
      const result = data as BulkPreview;
      setPreview(result);
      setTab(TAB_ORDER.find((status) => result.items.some((item) => item.status === status)) ?? 'ready');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check failed.');
    } finally {
      setPhase('setup');
    }
  };

  const selected = useMemo(() => (preview ? getSelectedItems(preview.items, replaceExisting) : []), [preview, replaceExisting]);
  const remaining = useMemo(() => getRemainingItems(selected, outcomes), [selected, outcomes]);
  const savedCount = selected.length - remaining.length;
  const failedItems = useMemo(() => selected.filter((item) => outcomes.get(item.row)?.state === 'failed'), [selected, outcomes]);
  const settledCount = savedCount + failedItems.length;
  const percent = selected.length ? Math.round((settledCount / selected.length) * 100) : 0;

  const upload = async () => {
    const queue = remaining;
    const filesByName = new Map(files.map((file) => [file.name, file]));
    const latest = new Map(outcomes);
    for (const item of queue) latest.delete(item.row);
    setOutcomes(new Map(latest));
    setError('');
    setPhase('uploading');
    stopRef.current = false;

    const { stopReason } = await runUploads({
      items: queue,
      upload: (item) => uploadItem(item, filesByName.get(item.matchedFile ?? '')!, replaceExisting),
      onOutcome: (item, outcome) => {
        latest.set(item.row, outcome);
        setOutcomes(new Map(latest));
      },
      shouldStop: () => stopRef.current,
    });

    setPhase('finished');
    if (stopReason) {
      setError(stopReason);
      return;
    }
    const sent = queue.map((item) => latest.get(item.row));
    try {
      await fetch('/api/bulk-upload/finish', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saved: sent.filter((outcome) => outcome?.state === 'saved').length,
          failed: sent.filter((outcome) => outcome?.state === 'failed').length,
        }),
      });
      await onUploaded();
    } catch {
      setError('The upload finished, but the page data could not be refreshed. Reload the page to see the latest records.');
    }
  };

  const downloadReport = () => {
    if (!preview) return;
    const url = URL.createObjectURL(new Blob([buildReportCsv(preview, replaceExisting, outcomes)], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `bulk-upload-report-${getToday()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const tabs: { id: PreviewTab; label: string; count: number }[] = preview
    ? [
        ...TAB_ORDER.map((status) => ({ id: status, label: STATUS_LABELS[status], count: preview.items.filter((item) => item.status === status).length })),
        { id: 'unlisted' as const, label: 'Not in manifest', count: preview.unlistedFiles.length },
      ]
    : [];
  const visibleItems = preview?.items.filter((item) => item.status === tab) ?? [];
  const started = phase === 'uploading' || phase === 'finished';
  const picker = `mt-3 flex items-center gap-3 rounded-lg border border-dashed border-slate-300 px-4 py-3 text-sm text-slate-600 ${busy ? 'opacity-50' : 'cursor-pointer hover:bg-slate-50'}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-semibold text-slate-900">Bulk Upload Certificates</h1>
        <p className="mt-1 text-sm text-slate-500">
          Attach many certificate files to existing training records using an .xlsx manifest. Nothing is saved until you confirm the upload.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">1. Choose the manifest</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Columns: <strong>File Name</strong> (with extension), <strong>Employee Name</strong>, <strong>Competency Code</strong> and <strong>Completed Date</strong>. The values must match the training record.
          </p>
          <label className={picker}>
            <FileSpreadsheet className="h-5 w-5 shrink-0 text-[#8A640B]" />
            <span className="truncate">{manifest ? manifest.name : 'Choose an .xlsx manifest'}</span>
            <input type="file" disabled={busy} accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={chooseManifest} />
          </label>
          <a href="/api/bulk-upload/template" download className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <Download className="h-4 w-4" /> Download template
          </a>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">2. Choose the certificate files</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">PDF, JPG, JPEG or PNG. Select many files, or one folder including its subfolders.</p>
          <div className="grid gap-x-3 sm:grid-cols-2">
            <label className={picker}>
              <Files className="h-5 w-5 shrink-0 text-[#8A640B]" /> Choose files
              <input type="file" multiple disabled={busy} accept=".pdf,.jpg,.jpeg,.png" className="sr-only" onChange={chooseFiles} />
            </label>
            <label className={picker}>
              <FolderOpen className="h-5 w-5 shrink-0 text-[#8A640B]" /> Choose a folder
              <input type="file" multiple disabled={busy} className="sr-only" onChange={chooseFiles} {...{ webkitdirectory: '' }} />
            </label>
          </div>
          <p className="mt-3 text-xs text-slate-600">
            {files.length ? `${files.length} file(s) selected, ${formatFileSize(files.reduce((sum, file) => sum + file.size, 0))}` : 'No files selected'}
          </p>
          <button type="button" disabled={!manifest || !files.length || busy} onClick={() => void check()} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {phase === 'checking' ? 'Checking…' : 'Check files'}
          </button>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      {preview && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">3. {started ? 'Upload' : 'Review and confirm'}</h2>
            <label className="mt-3 flex items-start gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={replaceExisting} disabled={started} onChange={(event) => setReplaceExisting(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#282F44]" />
              <span><strong>Replace existing</strong>: also upload files for records that already have a document. The old file is kept as a previous version.</span>
            </label>

            {!started && (
              <button type="button" disabled={!selected.length || busy} onClick={() => void upload()} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#E6AF2E] px-4 py-2 text-xs font-semibold text-[#282F44] hover:bg-[#F5D061] disabled:opacity-50">
                <Upload className="h-4 w-4" /> Confirm and upload {selected.length} file(s)
              </button>
            )}

            {started && (
              <div className="mt-4 space-y-3">
                <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2.5 overflow-hidden rounded-full bg-slate-200">
                  <div className="h-full bg-[#E6AF2E] transition-[width]" style={{ width: `${percent}%` }} />
                </div>
                <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span className="font-mono tabular-nums">{settledCount} / {selected.length} ({percent}%)</span>
                  <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> {savedCount} saved</span>
                  <span className={`inline-flex items-center gap-1 ${failedItems.length ? 'text-red-700' : ''}`}><AlertCircle className="h-3.5 w-3.5" /> {failedItems.length} failed</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {phase === 'uploading' ? (
                    <button type="button" onClick={() => { stopRef.current = true; }} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                      <Square className="h-4 w-4" /> Stop
                    </button>
                  ) : (
                    <>
                      {remaining.length > 0 && (
                        <button type="button" onClick={() => void upload()} className="inline-flex items-center gap-2 rounded-lg bg-[#E6AF2E] px-4 py-2 text-xs font-semibold text-[#282F44] hover:bg-[#F5D061]">
                          <RefreshCw className="h-4 w-4" /> Retry {remaining.length} remaining file(s)
                        </button>
                      )}
                      <button type="button" onClick={downloadReport} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                        <Download className="h-4 w-4" /> Download report (.csv)
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {failedItems.length > 0 && (
            <div className="border-b border-slate-200">
              <p className="flex items-center gap-2 px-5 py-3 text-sm font-semibold text-red-700"><AlertCircle className="h-4 w-4" /> Failed uploads</p>
              <ul className="max-h-64 divide-y divide-slate-200 overflow-auto text-xs">
                {failedItems.map((item) => {
                  const outcome = outcomes.get(item.row);
                  return (
                    <li key={item.row} className="px-5 py-2.5 text-slate-700">
                      <span className="font-medium text-slate-900">{item.fileName}</span> · {outcome?.state === 'failed' && outcome.message}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {phase !== 'uploading' && (
            <>
              <div role="group" aria-label="Preview results" className="m-4 flex gap-1 overflow-x-auto rounded-lg bg-[#E0E0E0] p-1">
                {tabs.map((item) => (
                  <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => setTab(item.id)} className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${tab === item.id ? 'bg-[#282F44] text-white shadow-xs' : 'text-[#282F44]/75 hover:text-[#282F44]'}`}>
                    {item.label} <span className="font-mono tabular-nums">({item.count})</span>
                  </button>
                ))}
              </div>
              <div className="max-h-96 overflow-auto border-t border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Row</th><th className="px-4 py-2.5">File Name</th><th className="px-4 py-2.5">Employee Name</th>
                      <th className="px-4 py-2.5">Competency Code</th><th className="px-4 py-2.5">Completed Date</th><th className="px-4 py-2.5">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-slate-700">
                    {tab === 'unlisted'
                      ? preview.unlistedFiles.map((name, index) => (
                          <tr key={index}><td className="px-4 py-2.5">—</td><td className="px-4 py-2.5 break-all" colSpan={4}>{name}</td><td className="px-4 py-2.5">Will not be uploaded.</td></tr>
                        ))
                      : visibleItems.map((item) => (
                          <tr key={item.row}>
                            <td className="px-4 py-2.5 font-mono tabular-nums">{item.row}</td>
                            <td className="px-4 py-2.5 break-all">{item.fileName || '—'}</td>
                            <td className="px-4 py-2.5">{item.employeeName || '—'}</td>
                            <td className="px-4 py-2.5 font-mono">{item.competencyCode || '—'}</td>
                            <td className="px-4 py-2.5 font-mono tabular-nums">{item.completedDate || '—'}</td>
                            <td className="px-4 py-2.5">{item.message || item.recordId}</td>
                          </tr>
                        ))}
                    {tabs.find((item) => item.id === tab)?.count === 0 && (
                      <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">Nothing in this list.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
