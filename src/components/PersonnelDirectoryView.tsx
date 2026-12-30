import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, FileWarning, Trash2, UserPlus, X } from 'lucide-react';
import {
  CertificationCatalogItem,
  PersonnelMember,
  TrainingRecord,
  UserRole,
} from '../types/training';
import { canManageRecords } from '../../shared/permissions.js';
import { formatFileSize } from '../utils/fileHelpers';

interface PersonnelDirectoryViewProps {
  personnel: PersonnelMember[];
  records: TrainingRecord[];
  catalog: CertificationCatalogItem[];
  currentRole: UserRole;
  onAddPersonnel: (person: Omit<PersonnelMember, 'id'>) => void;
  onDeletePersonnel: (id: string) => Promise<void>;
  onInspectEmployeeRecords: (employeeId: string) => void;
}

export function PersonnelDirectoryView({
  personnel,
  records,
  catalog,
  currentRole,
  onAddPersonnel,
  onDeletePersonnel,
  onInspectEmployeeRecords,
}: PersonnelDirectoryViewProps) {
  const canAdd = canManageRecords(currentRole);
  const [showAddModal, setShowAddModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PersonnelMember | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [department, setDepartment] = useState('Field Operations');
  const [location, setLocation] = useState('Jakarta Site');
  const [email, setEmail] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const totalPersonnel = personnel.length;
  const totalTrainings = catalog.length;
  const totalAssignments = records.length;
  const employeesWithMissingDocs = personnel.filter((person) => {
    const empRecords = records.filter((r) => r.personnel_id === person.id);
    return empRecords.some((r) => r.document === null);
  }).length;

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !role.trim()) {
      setFormError('Full name and role are required.');
      return;
    }
    onAddPersonnel({
      name: name.trim(),
      role: role.trim(),
      department: department.trim() || 'Field Operations',
      location: location.trim() || 'Jakarta Site',
      email:
        email.trim() ||
        `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '.')}@company.co.id`,
    });
    setName('');
    setRole('');
    setEmail('');
    setFormError(null);
    setShowAddModal(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-slate-900">
            Personnel Competency Directory
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Inspect training participation, document coverage, and register new personnel.
          </p>
        </div>

        {canAdd && (
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E6AF2E] text-xs font-semibold text-[#282F44] hover:bg-[#F5D061] whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Add Personnel
          </button>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Total Personnel</p>
          <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
            {totalPersonnel}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Master Trainings</p>
          <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
            {totalTrainings}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Completed / Enrolled</p>
          <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
            {totalAssignments}
            <span className="text-sm font-normal text-slate-400">
              {' '}
              / {totalPersonnel * totalTrainings}
            </span>
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Personnel Missing Docs</p>
          <p className="font-display text-2xl font-bold tabular-nums text-amber-700 mt-1">
            {employeesWithMissingDocs}
          </p>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Department & Location</th>
                <th className="py-3 px-4 text-right">Trainings Taken</th>
                <th className="py-3 px-4 text-right">Docs Attached</th>
                <th className="py-3 px-4 text-right">Stored Size</th>
                <th className="py-3 px-4">Document Coverage</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {personnel.map((person) => {
                const empRecords = records.filter((r) => r.personnel_id === person.id);
                const uniqueTaken = new Set(empRecords.map((r) => r.competency_code)).size;
                const remainingTrainings = Math.max(0, totalTrainings - uniqueTaken);
                const attached = empRecords.filter((r) => r.document !== null);
                const missingDocs = empRecords.length - attached.length;
                const totalBytes = attached.reduce(
                  (sum, r) => sum + (r.document?.file_size ?? 0),
                  0
                );

                return (
                  <tr key={person.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-slate-900 text-sm">{person.name}</p>
                      <p className="text-slate-500 mt-0.5">
                        <span className="font-mono">{person.id}</span> · {person.role}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="text-slate-900 font-medium">{person.department || '—'}</p>
                      <p className="text-slate-500 mt-0.5">{person.location}</p>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                      <span className="text-slate-900 font-medium">
                        {uniqueTaken} / {totalTrainings}
                      </span>
                      {remainingTrainings > 0 && (
                        <span className="block text-slate-500 mt-0.5">
                          {remainingTrainings} not taken
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {attached.length} / {empRecords.length}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {formatFileSize(totalBytes)}
                    </td>
                    <td className="py-3.5 px-4">
                      {empRecords.length === 0 ? (
                        <span className="text-slate-400">No trainings assigned yet</span>
                      ) : missingDocs === 0 ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Complete
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
                          <FileWarning className="h-3.5 w-3.5" />
                          {missingDocs} missing document{missingDocs > 1 ? 's' : ''}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onInspectEmployeeRecords(person.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#282F44] hover:text-[#8A640B] underline decoration-[#E6AF2E] decoration-2 underline-offset-4 whitespace-nowrap"
                        >
                          View Records <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                        {currentRole === 'hr_admin' && (
                          <button type="button" onClick={() => setDeleteTarget(person)} className="rounded-md p-1.5 text-red-700 hover:bg-red-50" title={`Delete ${person.name} and related records`} aria-label={`Delete ${person.name}`}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-person-title"
        >
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2
                id="add-person-title"
                className="font-display text-base font-semibold text-slate-900"
              >
                Add New Personnel
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Andi Setiawan"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Role / Position
                  </label>
                  <input
                    type="text"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    placeholder="e.g. Mechanical Technician"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Department
                  </label>
                  <input
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="e.g. Field Operations"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Work Location
                  </label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Balikpapan Plant"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Email (Optional)
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="andi.setiawan@company.co.id"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                  />
                </div>
              </div>

              {formError && <p className="text-xs text-red-700">{formError}</p>}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#E6AF2E] text-xs font-semibold text-[#282F44] hover:bg-[#F5D061]"
                >
                  Save Personnel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="delete-personnel-title">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="delete-personnel-title" className="font-display text-base font-semibold text-slate-900">Delete personnel and related data?</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">This permanently removes <strong>{deleteTarget.name}</strong>, their training records, and attached files from RustFS. Upload history is retained.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={deleting} onClick={() => setDeleteTarget(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="button" disabled={deleting} onClick={async () => { setDeleting(true); try { await onDeletePersonnel(deleteTarget.id); setDeleteTarget(null); } catch (error) { setFormError(error instanceof Error ? error.message : 'Could not delete personnel.'); } finally { setDeleting(false); } }} className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60">{deleting ? 'Deleting…' : 'Delete personnel'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
