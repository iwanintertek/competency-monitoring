import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  Layers,
  Lock,
  Plus,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  CertificationCatalogItem,
  DocumentCategory,
  PersonnelMember,
  TrainingRecord,
  UserRole,
} from '../types/training';
import { canManageRecords } from '../../shared/permissions.js';
import { getToday } from '../../shared/certificate-status.js';
import {
  calculateValidUntilDate,
  formatDisplayDate,
  formatValidityDuration,
} from '../utils/fileHelpers';

interface CertificationCatalogViewProps {
  catalog: CertificationCatalogItem[];
  personnel: PersonnelMember[];
  records: TrainingRecord[];
  currentRole: UserRole;
  onAddCertification: (item: Omit<CertificationCatalogItem, 'id' | 'created_at'>) => void;
  onDeleteCertification: (item: CertificationCatalogItem) => Promise<void>;
  onAssignToPersonnel: (payload: {
    certification: CertificationCatalogItem;
    personnelId: string;
    completedDate: string;
    expiryDate: string | null;
  }) => void;
}

const CATEGORIES: DocumentCategory[] = [
  'Training Certificate',
  'Professional Certification',
  'Training Attendance Evidence',
  'Technical Competency Assessment',
  'Supporting Competency Record',
  'Other Personnel Document',
];

const DURATION_PRESETS = [
  { label: '1 Year', months: 12 },
  { label: '2 Years', months: 24 },
  { label: '3 Years', months: 36 },
  { label: '5 Years', months: 60 },
];

export function CertificationCatalogView({
  catalog,
  personnel,
  records,
  currentRole,
  onAddCertification,
  onDeleteCertification,
  onAssignToPersonnel,
}: CertificationCatalogViewProps) {
  const canManageCatalog = canManageRecords(currentRole);
  const canDeleteCatalog = currentRole === 'hr_admin';

  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [provider, setProvider] = useState('');
  const [defaultCategory, setDefaultCategory] =
    useState<DocumentCategory>('Training Certificate');
  const [validityMode, setValidityMode] = useState<'fixed' | 'permanent'>('fixed');
  const [durationValue, setDurationValue] = useState<number>(36);
  const [durationUnit, setDurationUnit] = useState<'months' | 'years'>('months');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CertificationCatalogItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [assignModalCert, setAssignModalCert] =
    useState<CertificationCatalogItem | null>(null);
  const [assignPersonnelId, setAssignPersonnelId] = useState<string>(
    personnel[0]?.id ?? ''
  );
  const [assignCompletedDate, setAssignCompletedDate] = useState<string>(() => getToday());

  const computedMonths = useMemo(() => {
    if (validityMode === 'permanent') return null;
    const raw = Math.max(1, Math.round(Number(durationValue) || 1));
    return durationUnit === 'years' ? raw * 12 : raw;
  }, [validityMode, durationValue, durationUnit]);

  const sampleValidUntil = useMemo(() => {
    return calculateValidUntilDate(`${getToday()}T00:00:00Z`, computedMonths);
  }, [computedMonths]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.competency_code.toLowerCase().includes(q) ||
        item.provider.toLowerCase().includes(q)
    );
  }, [catalog, search]);

  const assignedValidUntil = useMemo(() => {
    if (!assignModalCert) return null;
    const iso = `${assignCompletedDate}T00:00:00Z`;
    return calculateValidUntilDate(iso, assignModalCert.validity_months);
  }, [assignModalCert, assignCompletedDate]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageCatalog) {
      setFormError('Your current role cannot add new master certifications.');
      return;
    }
    if (!title.trim() || !code.trim() || !provider.trim()) {
      setFormError('Certification title, competency code, and provider are required.');
      return;
    }
    if (validityMode === 'fixed' && (!durationValue || durationValue <= 0)) {
      setFormError('Valid duration must be greater than 0.');
      return;
    }

    onAddCertification({
      title: title.trim(),
      competency_code: code.trim().toUpperCase(),
      provider: provider.trim(),
      default_category: defaultCategory,
      validity_months: computedMonths,
      description: description.trim() || undefined,
    });

    setTitle('');
    setCode('');
    setProvider('');
    setDescription('');
    setValidityMode('fixed');
    setDurationValue(36);
    setDurationUnit('months');
    setFormError(null);
  };

  const handleAssignConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalCert || !assignPersonnelId) return;
    const completedIso = `${assignCompletedDate}T00:00:00Z`;
    const expiryIso = calculateValidUntilDate(
      completedIso,
      assignModalCert.validity_months
    );
    onAssignToPersonnel({
      certification: assignModalCert,
      personnelId: assignPersonnelId,
      completedDate: completedIso,
      expiryDate: expiryIso,
    });
    setAssignModalCert(null);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#282F44]">
          Certification Master List
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Register standard certifications with their required validity duration so expiration
          dates are calculated automatically when assigned to personnel.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[#E6AF2E]" />
            <h2 className="font-display text-base font-semibold text-[#282F44]">
              Add New Certification
            </h2>
          </div>
          {!canManageCatalog && (
            <span className="inline-flex items-center gap-1.5 text-xs text-amber-700">
              <Lock className="h-3.5 w-3.5" />
              Switch to HR Admin or Supervisor to add items
            </span>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label
                htmlFor="cert-title"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Certification / Training Name
              </label>
              <input
                id="cert-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                disabled={!canManageCatalog}
                placeholder="e.g. Certified Forklift & Overhead Crane Operator (SIO)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35 disabled:bg-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="cert-code"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Competency Code
              </label>
              <input
                id="cert-code"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={!canManageCatalog}
                placeholder="e.g. HSE-SIO-310"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono uppercase text-slate-900 placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35 disabled:bg-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="cert-provider"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Issuing Institution / Training Provider
              </label>
              <input
                id="cert-provider"
                type="text"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                disabled={!canManageCatalog}
                placeholder="e.g. Kemnaker RI / TWI / BNSP"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35 disabled:bg-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="cert-category"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Default Document Category
              </label>
              <select
                id="cert-category"
                value={defaultCategory}
                onChange={(e) => setDefaultCategory(e.target.value as DocumentCategory)}
                disabled={!canManageCatalog}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35 disabled:bg-slate-100"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-slate-600" />
                <span className="text-xs font-semibold text-slate-800">
                  Validity Duration (Durasi Valid)
                </span>
              </div>

              <div className="flex items-center gap-1 p-1 bg-[#E0E0E0] rounded-lg self-start sm:self-auto">
                <button
                  type="button"
                  disabled={!canManageCatalog}
                  onClick={() => setValidityMode('fixed')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    validityMode === 'fixed'
                      ? 'bg-[#282F44] text-white shadow-xs'
                      : 'text-[#282F44]/75 hover:text-[#282F44]'
                  }`}
                >
                  Fixed Duration
                </button>
                <button
                  type="button"
                  disabled={!canManageCatalog}
                  onClick={() => setValidityMode('permanent')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    validityMode === 'permanent'
                      ? 'bg-[#282F44] text-white shadow-xs'
                      : 'text-[#282F44]/75 hover:text-[#282F44]'
                  }`}
                >
                  Permanent (No Expiration)
                </button>
              </div>
            </div>

            {validityMode === 'fixed' ? (
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-2">
                    <input
                      aria-label="Validity duration value"
                      type="number"
                      min={1}
                      max={240}
                      disabled={!canManageCatalog}
                      value={durationValue}
                      onChange={(e) =>
                        setDurationValue(Math.max(1, Number(e.target.value) || 1))
                      }
                      className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono tabular-nums text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35 disabled:bg-slate-100"
                    />
                    <select
                      aria-label="Validity duration unit"
                      disabled={!canManageCatalog}
                      value={durationUnit}
                      onChange={(e) => {
                        const nextUnit = e.target.value as 'months' | 'years';
                        setDurationUnit(nextUnit);
                        if (nextUnit === 'years' && durationValue >= 12) {
                          setDurationValue(Math.max(1, Math.round(durationValue / 12)));
                        } else if (nextUnit === 'months' && durationValue <= 10) {
                          setDurationValue(durationValue * 12);
                        }
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35 disabled:bg-slate-100"
                    >
                      <option value="months">Months</option>
                      <option value="years">Years</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {DURATION_PRESETS.map((preset) => (
                      <button
                        key={preset.months}
                        type="button"
                        disabled={!canManageCatalog}
                        onClick={() => {
                          setDurationUnit('months');
                          setDurationValue(preset.months);
                        }}
                        className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                          computedMonths === preset.months
                            ? 'border-[#282F44] bg-[#F5D061]/35 text-[#282F44]'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-[#ECECEC]'
                        } disabled:opacity-60`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-xs text-slate-600">
                  Example: Completed{' '}
                  <span className="font-mono tabular-nums">{formatDisplayDate(getToday())}</span> → Valid until{' '}
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {sampleValidUntil ? formatDisplayDate(sampleValidUntil) : '—'}
                  </span>
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                Certifications assigned from this template will remain valid indefinitely with
                no expiration date.
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="flex-1">
              <label
                htmlFor="cert-description"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Notes / Scope (Optional)
              </label>
              <input
                id="cert-description"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={!canManageCatalog}
                placeholder="Regulatory or internal competency notes"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35 disabled:bg-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={!canManageCatalog}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#E6AF2E] text-xs font-semibold text-[#282F44] hover:bg-[#F5D061] disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              Add to Certification List
            </button>
          </div>

          {formError && <p className="text-xs text-red-700">{formError}</p>}
        </form>
      </div>

      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Registered Certifications ({filteredCatalog.length})
          </h2>

          <div className="relative sm:w-72">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, title, provider..."
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Certification & Provider</th>
                  <th className="py-3 px-4">Default Category</th>
                  <th className="py-3 px-4">Valid Duration</th>
                  <th className="py-3 px-4">Created</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filteredCatalog.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 px-4 text-center text-slate-500">
                      No certifications match your search.
                    </td>
                  </tr>
                ) : (
                  filteredCatalog.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-4 font-mono font-medium text-slate-700 whitespace-nowrap">
                        {item.competency_code}
                      </td>
                      <td className="py-3.5 px-4 max-w-md">
                        <p className="font-semibold text-slate-900 text-sm">{item.title}</p>
                        <p className="text-slate-500 mt-0.5">
                          {item.provider}
                          {item.description ? ` · ${item.description}` : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 whitespace-nowrap">
                        {item.default_category}
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums whitespace-nowrap">
                        <span
                          className={
                            item.validity_months === null
                              ? 'text-slate-600'
                              : 'text-[#282F44] font-semibold'
                          }
                        >
                          {formatValidityDuration(item.validity_months)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDisplayDate(item.created_at)}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                          type="button"
                          disabled={!canManageCatalog}
                          onClick={() => {
                            setAssignModalCert(item);
                            setAssignPersonnelId(personnel[0]?.id ?? '');
                            setAssignCompletedDate(getToday());
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Assign to Personnel
                          </button>
                          {canDeleteCatalog && (
                            <button
                              type="button"
                              onClick={() => { setDeleteError(null); setDeleteTarget(item); }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                              title={`Delete ${item.title} and linked records`}
                              aria-label={`Delete ${item.title}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {assignModalCert && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assign-cert-title"
        >
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3
                  id="assign-cert-title"
                  className="font-display text-base font-semibold text-slate-900"
                >
                  Assign Certification to Personnel
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {assignModalCert.competency_code} · {assignModalCert.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalCert(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                aria-label="Close assign modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAssignConfirm} className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="assign-personnel"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Select Employee
                </label>
                <select
                  id="assign-personnel"
                  value={assignPersonnelId}
                  onChange={(e) => setAssignPersonnelId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                >
                  {personnel.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name} ({person.id}) — {person.department || 'No department'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="assign-completed-date"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Completion / Issue Date
                  </label>
                  <input
                    id="assign-completed-date"
                    type="date"
                    value={assignCompletedDate}
                    onChange={(e) => setAssignCompletedDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                  />
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">
                    Calculated Valid Until
                  </span>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-mono tabular-nums text-slate-900">
                    {assignedValidUntil
                      ? formatDisplayDate(assignedValidUntil)
                      : 'Permanent (No Expiration)'}
                  </div>
                </div>
              </div>

              <p className="text-xs text-slate-500">
                Valid duration rule:{' '}
                <strong className="text-slate-700">
                  {formatValidityDuration(assignModalCert.validity_months)}
                </strong>
                . The record will appear in Training & Certifications ready for certificate upload.
              </p>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setAssignModalCert(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#E6AF2E] text-xs font-semibold text-[#282F44] hover:bg-[#F5D061]"
                >
                  Create Training Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="delete-cert-title">
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 id="delete-cert-title" className="font-display text-base font-semibold text-slate-900">Delete certification and linked data?</h3>
              <p className="text-xs text-slate-500 mt-1">{deleteTarget.competency_code} · {deleteTarget.title}</p>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-slate-600">
                This will permanently remove this certification from the list, along with {records.filter((record) => record.competency_code === deleteTarget.competency_code).length} linked training record(s) and their stored certificate files. Audit history will be retained.
              </p>
              {deleteError && <p className="text-xs text-red-700">{deleteError}</p>}
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button type="button" disabled={deleting} onClick={() => setDeleteTarget(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">Cancel</button>
                <button type="button" disabled={deleting} onClick={async () => {
                  setDeleting(true);
                  try { await onDeleteCertification(deleteTarget); setDeleteTarget(null); }
                  catch (error) { setDeleteError(error instanceof Error ? error.message : 'Could not delete certification.'); }
                  finally { setDeleting(false); }
                }} className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60">
                  <Trash2 className="h-3.5 w-3.5" />{deleting ? 'Deleting…' : 'Delete certification'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
