import { useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { TrainingRecord, UserRole } from '../types/training';
import {
  canUserPerformAction,
  formatDisplayDate,
  formatDisplayDateTime,
  formatFileSize,
  getValidUntilDetail,
} from '../utils/fileHelpers';

interface DocumentViewerModalProps {
  record: TrainingRecord | null;
  currentRole: UserRole;
  onClose: () => void;
  onDownload: (record: TrainingRecord) => void;
  onRequestReplace: (record: TrainingRecord) => void;
  onConfirmDelete: (record: TrainingRecord) => void;
}

export function DocumentViewerModal({
  record,
  currentRole,
  onClose,
  onDownload,
  onRequestReplace,
  onConfirmDelete,
}: DocumentViewerModalProps) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (!record || !record.document) return null;

  const doc = record.document;
  const canDownload = canUserPerformAction(currentRole, 'download', record);
  const canReplace = canUserPerformAction(currentRole, 'replace', record);
  const canDelete = canUserPerformAction(currentRole, 'delete', record);

  const isUploadedImage =
    Boolean(doc.object_url) &&
    (doc.file_extension === 'JPG' ||
      doc.file_extension === 'JPEG' ||
      doc.file_extension === 'PNG');
  const isUploadedPdf =
    Boolean(doc.object_url) && doc.file_extension === 'PDF';
  const isOfficeDoc =
    doc.file_extension === 'DOCX' || doc.file_extension === 'XLSX';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="viewer-modal-title"
    >
      <div className="w-full max-w-5xl rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-200 bg-[#282F44] text-white shrink-0">
          <div className="min-w-0">
            <h2
              id="viewer-modal-title"
              className="font-display text-base font-semibold text-white truncate"
            >
              {doc.original_filename}
            </h2>
            <p className="text-xs text-slate-300 mt-0.5 truncate">
              {record.employee_name} ({record.personnel_id}) · {record.training_title} ·{' '}
              {doc.category}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canDownload && (
              <button
                type="button"
                onClick={() => onDownload(record)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E6AF2E] text-xs font-semibold text-[#282F44] hover:bg-[#F5D061] whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
            )}
            {canReplace && (
              <button
                type="button"
                onClick={() => {
                  setConfirmingDelete(false);
                  onRequestReplace(record);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Replace
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
              aria-label="Close document viewer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {confirmingDelete && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 bg-red-50 border-b border-red-200 text-xs text-red-900">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
              <span>
                Delete <strong>{doc.original_filename}</strong> from private storage and mark
                this training record as missing evidence?
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className="px-3 py-1 rounded-md border border-red-200 bg-white font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmingDelete(false);
                  onConfirmDelete(record);
                }}
                className="px-3 py-1 rounded-md bg-red-600 font-medium text-white hover:bg-red-700"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 min-h-0 overflow-y-auto">
          <div className="lg:col-span-7 bg-[#ECECEC] p-6 flex items-center justify-center border-b lg:border-b-0 lg:border-r border-slate-200 min-h-[380px]">
            {isUploadedImage && doc.object_url ? (
              <img
                src={doc.object_url}
                alt={doc.original_filename}
                referrerPolicy="no-referrer"
                className="max-h-[60vh] w-auto rounded-lg border border-slate-200 bg-white shadow-sm object-contain"
              />
            ) : isUploadedPdf && doc.object_url ? (
              <iframe
                src={doc.object_url}
                title={doc.original_filename}
                className="w-full h-[60vh] rounded-lg border border-slate-200 bg-white"
              />
            ) : isOfficeDoc ? (
              <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-[#ECECEC] text-[#282F44]">
                  {doc.file_extension === 'XLSX' ? (
                    <FileSpreadsheet className="h-6 w-6 text-emerald-700" />
                  ) : (
                    <FileText className="h-6 w-6 text-[#282F44]" />
                  )}
                </div>
                <h3 className="mt-4 font-display text-base font-semibold text-[#282F44] break-all">
                  {doc.original_filename}
                </h3>
                <p className="mt-1.5 text-xs text-slate-500">
                  {doc.file_extension} document ·{' '}
                  <span className="font-mono tabular-nums">
                    {formatFileSize(doc.file_size)}
                  </span>
                </p>
                <p className="mt-4 text-xs text-slate-600 leading-relaxed">
                  Office spreadsheets and Word records are stored privately and delivered via
                  authenticated download rather than inline browser rendering.
                </p>
                {canDownload && (
                  <button
                    type="button"
                    onClick={() => onDownload(record)}
                    className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E6AF2E] text-xs font-semibold text-[#282F44] hover:bg-[#F5D061]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download {doc.file_extension} File
                  </button>
                )}
              </div>
            ) : (
              <div className="w-full max-w-lg rounded-lg border-2 border-[#282F44] bg-white p-8 shadow-sm">
                <div className="border border-[#E6AF2E]/70 p-6">
                  <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
                    <div>
                      <p className="text-xs font-semibold tracking-wide text-[#282F44] uppercase">
                        Certificate Verification Preview
                      </p>
                      <p className="font-mono text-xs text-slate-500 mt-1">
                        {doc.certificate_number ?? record.competency_code}
                      </p>
                    </div>
                    <span className="font-mono text-xs text-slate-500">
                      {doc.file_extension}
                    </span>
                  </div>

                  <div className="py-6">
                    <p className="text-xs text-slate-500">Awarded to</p>
                    <h3 className="font-display text-2xl font-bold text-slate-900 mt-1">
                      {record.employee_name}
                    </h3>
                    <p className="text-sm text-slate-600 mt-0.5">
                      {record.employee_role} · {record.department || 'No department'} · {record.personnel_id}
                    </p>

                    <p className="text-xs text-slate-500 mt-6">Training & Competency</p>
                    <p className="font-display text-lg font-semibold text-slate-900 mt-1">
                      {record.training_title}
                    </p>
                    <p className="text-xs text-slate-600 mt-1">
                      Issued by {doc.issuing_body ?? record.training_provider}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-4 border-t border-slate-200 pt-4 text-xs">
                    <div>
                      <p className="text-slate-500">Completed</p>
                      <p className="font-mono tabular-nums text-slate-900 mt-0.5">
                        {formatDisplayDate(record.completed_date)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Valid Until</p>
                      <p className="font-mono tabular-nums text-slate-900 mt-0.5">
                        {record.expiry_date
                          ? formatDisplayDate(record.expiry_date)
                          : 'No Expiration'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Record ID</p>
                      <p className="font-mono tabular-nums text-slate-900 mt-0.5">
                        {record.id}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-5 p-6 space-y-6 bg-white overflow-y-auto">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Document Metadata
                </h3>
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <Lock className="h-3.5 w-3.5 text-slate-400" />
                  Private Access
                </span>
              </div>

              <dl className="mt-3 divide-y divide-slate-100 border-t border-b border-slate-200 text-xs">
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500 shrink-0">Original Filename</dt>
                  <dd className="text-slate-900 font-medium text-right break-all">
                    {doc.original_filename}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500 shrink-0">Category</dt>
                  <dd className="text-slate-900 text-right">{doc.category}</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500 shrink-0">Format & Size</dt>
                  <dd className="text-slate-900 font-mono tabular-nums text-right">
                    {doc.file_extension} · {formatFileSize(doc.file_size)}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500 shrink-0">Completed Date</dt>
                  <dd className="text-slate-900 font-mono tabular-nums text-right">
                    {formatDisplayDate(record.completed_date)}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500 shrink-0">Valid Until</dt>
                  <dd className="text-right">
                    {(() => {
                      const validDetail = getValidUntilDetail(record.expiry_date);
                      const toneColor =
                        validDetail.tone === 'expired'
                          ? 'text-red-700'
                          : validDetail.tone === 'warning'
                          ? 'text-amber-700'
                          : 'text-slate-900';
                      return (
                        <div>
                          <span className={`font-mono tabular-nums font-medium ${toneColor}`}>
                            {validDetail.dateLabel}
                          </span>
                          <span className="block text-slate-500 mt-0.5">
                            {validDetail.remainingLabel}
                          </span>
                        </div>
                      );
                    })()}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500 shrink-0">Uploaded By</dt>
                  <dd className="text-slate-900 text-right">{doc.uploaded_by}</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500 shrink-0">Upload Date</dt>
                  <dd className="text-slate-900 font-mono tabular-nums text-right">
                    {formatDisplayDateTime(doc.uploaded_at)}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500 shrink-0">Storage Reference</dt>
                  <dd className="text-slate-700 font-mono text-right break-all">
                    {doc.storage_file_id}
                  </dd>
                </div>
              </dl>
            </div>

            <div>
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-slate-400" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Document Version History
                </h3>
              </div>

              <div className="mt-3 space-y-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900 truncate">
                      v{doc.version} · {doc.original_filename}
                    </span>
                    <span className="text-emerald-700 font-medium shrink-0">Active</span>
                  </div>
                  <p className="text-slate-500 mt-1 font-mono tabular-nums">
                    {doc.file_extension} · {formatFileSize(doc.file_size)} ·{' '}
                    {formatDisplayDateTime(doc.uploaded_at)}
                  </p>
                  <p className="text-slate-500 mt-0.5">Uploaded by {doc.uploaded_by}</p>
                </div>

                {record.previous_versions.map((prev) => (
                  <div
                    key={prev.id}
                    className="rounded-lg border border-slate-200 bg-white p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-700 truncate">
                        v{prev.version} · {prev.original_filename}
                      </span>
                      <span className="text-slate-500 shrink-0">Archived</span>
                    </div>
                    <p className="text-slate-500 mt-1 font-mono tabular-nums">
                      {prev.file_extension} · {formatFileSize(prev.file_size)} ·{' '}
                      {formatDisplayDateTime(prev.uploaded_at)}
                    </p>
                    <p className="text-slate-500 mt-0.5">Uploaded by {prev.uploaded_by}</p>
                  </div>
                ))}

                {record.previous_versions.length === 0 && (
                  <p className="text-xs text-slate-500">
                    No prior versions. Replacing this certificate preserves earlier files in
                    version history.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
