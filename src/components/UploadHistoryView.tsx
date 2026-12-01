import { useMemo, useState } from 'react';
import {
  Download,
  Eye,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { AuditActionType, DocumentAuditEntry } from '../types/training';
import {
  CURRENT_USER_BY_ROLE,
  formatDisplayDateTime,
  formatFileSize,
} from '../utils/fileHelpers';

interface UploadHistoryViewProps {
  logs: DocumentAuditEntry[];
}

const ACTION_FILTERS: { id: 'all' | AuditActionType; label: string }[] = [
  { id: 'all', label: 'All Events' },
  { id: 'upload', label: 'Uploads' },
  { id: 'replace', label: 'Replacements' },
  { id: 'download', label: 'Downloads' },
  { id: 'view', label: 'Views' },
  { id: 'delete', label: 'Deletions' },
];

function renderActionLabel(action: AuditActionType) {
  switch (action) {
    case 'upload':
      return (
        <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
          <Upload className="h-3.5 w-3.5" />
          Uploaded
        </span>
      );
    case 'replace':
      return (
        <span className="inline-flex items-center gap-1.5 text-[#8A640B] font-medium">
          <RefreshCw className="h-3.5 w-3.5" />
          Replaced
        </span>
      );
    case 'download':
      return (
        <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
          <Download className="h-3.5 w-3.5" />
          Downloaded
        </span>
      );
    case 'view':
      return (
        <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
          <Eye className="h-3.5 w-3.5" />
          Viewed
        </span>
      );
    case 'delete':
      return (
        <span className="inline-flex items-center gap-1.5 text-red-700 font-medium">
          <Trash2 className="h-3.5 w-3.5" />
          Deleted
        </span>
      );
  }
}

export function UploadHistoryView({ logs }: UploadHistoryViewProps) {
  const [actionFilter, setActionFilter] = useState<'all' | AuditActionType>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (actionFilter !== 'all' && entry.action !== actionFilter) return false;
      if (!q) return true;
      return (
        entry.original_filename.toLowerCase().includes(q) ||
        entry.employee_name.toLowerCase().includes(q) ||
        entry.training_title.toLowerCase().includes(q) ||
        entry.actor_name.toLowerCase().includes(q) ||
        entry.personnel_id.toLowerCase().includes(q)
      );
    });
  }, [logs, actionFilter, query]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-[#282F44]">
            Upload History & Document Audit Log
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Chronological record of certificate uploads, replacements, downloads, views, and deletions.
          </p>
        </div>
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#E0E0E0] rounded-lg overflow-x-auto">
          {ACTION_FILTERS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActionFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                actionFilter === tab.id
                  ? 'bg-[#282F44] text-white shadow-xs'
                  : 'text-[#282F44]/75 hover:text-[#282F44]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search filename, employee, actor..."
            className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-[#282F44] placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Document</th>
                <th className="py-3 px-4">Personnel & Training</th>
                <th className="py-3 px-4">Performed By</th>
                <th className="py-3 px-4">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center text-slate-500">
                    No matching document history events found.
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDisplayDateTime(entry.timestamp)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {renderActionLabel(entry.action)}
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      <p className="font-medium text-slate-900 truncate">
                        {entry.original_filename}
                      </p>
                      <p className="text-slate-500 font-mono tabular-nums mt-0.5">
                        {entry.file_extension} · {formatFileSize(entry.file_size)}
                      </p>
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      <p className="font-medium text-slate-900 truncate">
                        {entry.employee_name} ·{' '}
                        <span className="font-mono text-slate-500">{entry.personnel_id}</span>
                      </p>
                      <p className="text-slate-500 truncate mt-0.5">{entry.training_title}</p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-medium text-slate-900">{entry.actor_name}</p>
                      <p className="text-slate-500">
                        {CURRENT_USER_BY_ROLE[entry.actor_role].label}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs">
                      <span className="line-clamp-2">{entry.notes ?? '—'}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
