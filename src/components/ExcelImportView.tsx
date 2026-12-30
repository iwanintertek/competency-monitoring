import { ChangeEvent, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';

interface ImportSummary {
  personnel: { create: number; update: number };
  certifications: { create: number; update: number };
  training: { create: number; update: number; unchanged: number };
}

interface ImportResult {
  applied: boolean;
  summary: ImportSummary;
  errors: { sheet: string; row: number; message: string }[];
  errorCount: number;
}

interface ExcelImportViewProps {
  onImported: () => Promise<void>;
}

async function sendWorkbook(file: File, dryRun: boolean): Promise<ImportResult> {
  const body = new FormData();
  body.append('file', file);
  const response = await fetch(`/api/import/excel${dryRun ? '?dryRun=1' : ''}`, { method: 'POST', body, credentials: 'same-origin' });
  const data = await response.json().catch(() => ({}));
  if (response.ok || response.status === 422) {
    if (data.summary) return data as ImportResult;
  }
  throw new Error(data.error || `Import failed (${response.status}).`);
}

export function ExcelImportView({ onImported }: ExcelImportViewProps) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState<'check' | 'import' | null>(null);
  const [error, setError] = useState('');

  const chooseFile = (event: ChangeEvent<HTMLInputElement>) => {
    setFile(event.target.files?.[0] ?? null);
    setPreview(null);
    setDone(null);
    setError('');
  };

  const run = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(dryRun ? 'check' : 'import');
    setError('');
    try {
      const result = await sendWorkbook(file, dryRun);
      if (dryRun || !result.applied) {
        setPreview(result);
      } else {
        setDone(result);
        setPreview(null);
        setFile(null);
        await onImported();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Import failed.');
    } finally {
      setBusy(null);
    }
  };

  const changes = (s: ImportSummary) =>
    s.personnel.create + s.personnel.update + s.certifications.create + s.certifications.update + s.training.create + s.training.update;

  const SummaryTable = ({ summary }: { summary: ImportSummary }) => (
    <table className="w-full text-left text-sm">
      <thead className="bg-slate-50 text-xs text-slate-500">
        <tr><th className="px-4 py-2.5">Sheet</th><th className="px-4 py-2.5 text-right">New</th><th className="px-4 py-2.5 text-right">Updated</th><th className="px-4 py-2.5 text-right">Already up to date</th></tr>
      </thead>
      <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
        <tr><td className="px-4 py-2.5 font-sans text-slate-900">Personnel</td><td className="px-4 py-2.5 text-right">{summary.personnel.create}</td><td className="px-4 py-2.5 text-right">{summary.personnel.update}</td><td className="px-4 py-2.5 text-right text-slate-400">—</td></tr>
        <tr><td className="px-4 py-2.5 font-sans text-slate-900">Certifications</td><td className="px-4 py-2.5 text-right">{summary.certifications.create}</td><td className="px-4 py-2.5 text-right">{summary.certifications.update}</td><td className="px-4 py-2.5 text-right text-slate-400">—</td></tr>
        <tr><td className="px-4 py-2.5 font-sans text-slate-900">Training records</td><td className="px-4 py-2.5 text-right">{summary.training.create}</td><td className="px-4 py-2.5 text-right">{summary.training.update}</td><td className="px-4 py-2.5 text-right">{summary.training.unchanged}</td></tr>
      </tbody>
    </table>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-semibold text-slate-900">Import from Excel</h1>
        <p className="mt-1 text-sm text-slate-500">
          Add or update personnel, the certification list and training records from an .xlsx file. Nothing is saved until you confirm the import.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">1. Prepare the file</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Use sheets named <strong>Personnel</strong>, <strong>Certifications</strong> and <strong>Training</strong>. Fill only the sheets you need. Existing people are matched by Employee ID, then NIK, then name, certifications by Competency Code. Certificate files are not imported.
          </p>
          <a href="/api/import/template" download className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <Download className="h-4 w-4" /> Download template
          </a>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">2. Check and import</h2>
          <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-slate-300 px-4 py-3 text-sm text-slate-600 hover:bg-slate-50">
            <FileSpreadsheet className="h-5 w-5 shrink-0 text-[#8A640B]" />
            <span className="truncate">{file ? file.name : 'Choose an .xlsx file'}</span>
            <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={chooseFile} />
          </label>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" disabled={!file || busy !== null} onClick={() => void run(true)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              {busy === 'check' ? 'Checking…' : 'Check file'}
            </button>
            <button
              type="button"
              disabled={!file || !preview || preview.errorCount > 0 || changes(preview.summary) === 0 || busy !== null}
              onClick={() => void run(false)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#E6AF2E] px-4 py-2 text-xs font-semibold text-[#282F44] hover:bg-[#F5D061] disabled:opacity-50"
            >
              <Upload className="h-4 w-4" /> {busy === 'import' ? 'Importing…' : 'Import'}
            </button>
          </div>
          {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
        </div>
      </div>

      {done && (
        <div className="overflow-hidden rounded-xl border border-emerald-200 bg-white">
          <div className="flex items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-5 py-3 text-sm font-semibold text-emerald-900">
            <CheckCircle2 className="h-4 w-4" /> Import completed
          </div>
          <SummaryTable summary={done.summary} />
        </div>
      )}

      {preview && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3">
            <h2 className="text-sm font-semibold text-slate-900">Preview</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {preview.errorCount > 0
                ? `${preview.errorCount} row(s) need fixing. Correct them in Excel, then choose the file and check it again.`
                : changes(preview.summary) === 0
                ? 'Everything in this file is already in the system.'
                : 'No problems found. Press Import to save these changes.'}
            </p>
          </div>
          <SummaryTable summary={preview.summary} />
          {preview.errorCount > 0 && (
            <div className="border-t border-slate-200">
              <div className="flex items-center gap-2 px-5 py-3 text-sm font-semibold text-red-700">
                <AlertCircle className="h-4 w-4" /> Rows to fix
                {preview.errorCount > preview.errors.length && <span className="font-normal text-slate-500">(first {preview.errors.length} of {preview.errorCount})</span>}
              </div>
              <div className="max-h-96 overflow-auto">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-2.5">Sheet</th><th className="px-4 py-2.5">Row</th><th className="px-4 py-2.5">Problem</th></tr></thead>
                  <tbody className="divide-y divide-slate-200">
                    {preview.errors.map((item, index) => (
                      <tr key={index}><td className="px-4 py-2.5 text-slate-700">{item.sheet}</td><td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">{item.row || '—'}</td><td className="px-4 py-2.5 text-slate-700">{item.message}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
