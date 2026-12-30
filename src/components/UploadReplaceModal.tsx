import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, FileCheck2, Upload, UserPlus, X } from 'lucide-react';
import {
  CertificationCatalogItem,
  DocumentCategory,
  PersonnelMember,
  StoragePolicyConfig,
  TrainingRecord,
  UserRole,
} from '../types/training';
import { getToday } from '../../shared/certificate-status.js';
import {
  buildPrivateStoragePath,
  calculateValidUntilDate,
  canUserPerformAction,
  CURRENT_USER_BY_ROLE,
  formatDisplayDate,
  formatFileSize,
  formatValidityDuration,
  validateUploadFile,
} from '../utils/fileHelpers';

interface NewPersonDraft {
  name: string;
  nik: string;
  role: string;
  department: string;
  location: string;
  email: string;
}

interface UploadReplaceModalProps {
  isOpen: boolean;
  mode: 'upload' | 'replace';
  records: TrainingRecord[];
  personnel: PersonnelMember[];
  catalog: CertificationCatalogItem[];
  initialRecordId: string | null;
  initialPersonnelId?: string | null;
  initialCertificationId?: string | null;
  policy: StoragePolicyConfig;
  currentRole: UserRole;
  onClose: () => void;
  onSubmit: (payload: {
    recordId: string | null;
    personnelId: string;
    newPerson?: NewPersonDraft;
    certification: CertificationCatalogItem;
    completedDate: string;
    expiryDate: string | null;
    file: File;
    category: DocumentCategory;
    certificateNumber?: string;
    issuingBody?: string;
    notes?: string;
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

export function UploadReplaceModal({
  isOpen,
  mode,
  records,
  personnel,
  catalog,
  initialRecordId,
  initialPersonnelId,
  initialCertificationId,
  policy,
  currentRole,
  onClose,
  onSubmit,
}: UploadReplaceModalProps) {
  const lockedRecord = initialRecordId
    ? records.find((r) => r.id === initialRecordId) ?? null
    : null;

  const [isAddingNewPerson, setIsAddingNewPerson] = useState(false);
  const [selectedPersonnelId, setSelectedPersonnelId] = useState<string>(
    personnel[0]?.id ?? ''
  );
  const [newPersonName, setNewPersonName] = useState('');
  const [newPersonNik, setNewPersonNik] = useState('');
  const [newPersonRole, setNewPersonRole] = useState('');
  const [newPersonDept, setNewPersonDept] = useState('Field Operations');
  const [newPersonLocation, setNewPersonLocation] = useState('Jakarta Site');

  const [selectedCertId, setSelectedCertId] = useState<string>(catalog[0]?.id ?? '');
  const [completedDate, setCompletedDate] = useState<string>(() => getToday());

  const [category, setCategory] = useState<DocumentCategory>('Training Certificate');
  const [certificateNumber, setCertificateNumber] = useState('');
  const [issuingBody, setIssuingBody] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    if (lockedRecord) {
      setIsAddingNewPerson(false);
      setSelectedPersonnelId(lockedRecord.personnel_id);
      const matchedCert = catalog.find(
        (c) => c.competency_code === lockedRecord.competency_code
      );
      setSelectedCertId(matchedCert?.id ?? catalog[0]?.id ?? '');
      setCompletedDate(lockedRecord.completed_date.slice(0, 10));
      if (lockedRecord.document) {
        setCategory(lockedRecord.document.category);
        setCertificateNumber(lockedRecord.document.certificate_number ?? '');
        setIssuingBody(
          lockedRecord.document.issuing_body ?? lockedRecord.training_provider
        );
      } else {
        setCategory(matchedCert?.default_category ?? 'Training Certificate');
        setCertificateNumber('');
        setIssuingBody(lockedRecord.training_provider);
      }
    } else {
      setIsAddingNewPerson(false);
      const defaultPersonId =
        initialPersonnelId ??
        (currentRole === 'employee_self'
          ? CURRENT_USER_BY_ROLE.employee_self.employeeId ?? personnel[0]?.id ?? ''
          : personnel[0]?.id ?? '');
      setSelectedPersonnelId(defaultPersonId);
      const preselectedCert =
        (initialCertificationId
          ? catalog.find((c) => c.id === initialCertificationId)
          : undefined) ?? catalog[0];
      setSelectedCertId(preselectedCert?.id ?? '');
      setCompletedDate(getToday());
      setCategory(preselectedCert?.default_category ?? 'Training Certificate');
      setCertificateNumber('');
      setIssuingBody(preselectedCert?.provider ?? '');
    }

    setNewPersonName('');
    setNewPersonNik('');
    setNewPersonRole('');
    setNewPersonDept('Field Operations');
    setNewPersonLocation('Jakarta Site');
    setNotes('');
    setSelectedFile(null);
    setValidationError(null);
  }, [
    isOpen,
    lockedRecord,
    initialPersonnelId,
    initialCertificationId,
    personnel,
    catalog,
    currentRole,
  ]);

  const activeCertification: CertificationCatalogItem | undefined = useMemo(() => {
    if (lockedRecord) {
      const fromCatalog = catalog.find(
        (c) => c.competency_code === lockedRecord.competency_code
      );
      if (fromCatalog) return fromCatalog;
      return {
        id: `CRT-${lockedRecord.competency_code}`,
        competency_code: lockedRecord.competency_code,
        title: lockedRecord.training_title,
        provider: lockedRecord.training_provider,
        default_category: 'Training Certificate',
        validity_months: 36,
        created_at: lockedRecord.completed_date,
      };
    }
    return catalog.find((c) => c.id === selectedCertId) ?? catalog[0];
  }, [lockedRecord, catalog, selectedCertId]);

  const matchedExistingRecord = useMemo(() => {
    if (lockedRecord) return lockedRecord;
    if (isAddingNewPerson || !activeCertification) return null;
    return (
      records.find(
        (r) =>
          r.personnel_id === selectedPersonnelId &&
          r.competency_code === activeCertification.competency_code
      ) ?? null
    );
  }, [lockedRecord, isAddingNewPerson, selectedPersonnelId, activeCertification, records]);

  const calculatedExpiryIso = useMemo(() => {
    if (!activeCertification) return null;
    const baseIso = `${completedDate}T00:00:00Z`;
    return calculateValidUntilDate(baseIso, activeCertification.validity_months);
  }, [completedDate, activeCertification]);

  if (!isOpen) return null;

  const effectivePersonId = isAddingNewPerson
    ? 'EMP-NEW'
    : selectedPersonnelId;
  const effectiveDepartment = isAddingNewPerson
    ? newPersonDept
    : personnel.find((p) => p.id === selectedPersonnelId)?.department ?? 'Field Operations';

  const syntheticRecordForAuth: TrainingRecord | undefined = matchedExistingRecord ?? {
    id: 'TRN-NEW',
    personnel_id: effectivePersonId,
    employee_name: isAddingNewPerson ? newPersonName : 'Personnel',
    employee_role: newPersonRole || 'Staff',
    department: effectiveDepartment,
    training_title: activeCertification?.title ?? '',
    training_provider: activeCertification?.provider ?? '',
    competency_code: activeCertification?.competency_code ?? '',
    completed_date: `${completedDate}T00:00:00Z`,
    expiry_date: calculatedExpiryIso,
    document: null,
    previous_versions: [],
  };

  const hasPermission = isAddingNewPerson
    ? currentRole === 'hr_admin' || currentRole === 'supervisor'
    : canUserPerformAction(
        currentRole,
        mode === 'replace' || matchedExistingRecord?.document ? 'replace' : 'upload',
        syntheticRecordForAuth
      );

  const previewPath = selectedFile
    ? buildPrivateStoragePath(
        effectivePersonId,
        matchedExistingRecord?.id ?? 'TRN-NEW',
        selectedFile.name
      )
    : `/personnel/${effectivePersonId}/training/${
        matchedExistingRecord?.id ?? 'TRN-NEW'
      }/{unique_filename}`;

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    const check = validateUploadFile(
      file,
      policy.allowedExtensions,
      policy.maxFileSizeMb
    );
    if (!check.valid) {
      setSelectedFile(null);
      setValidationError(check.error);
      return;
    }
    setValidationError(null);
    setSelectedFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    handleFilePick(file);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCertification) {
      setValidationError('Please select a certification type.');
      return;
    }
    if (isAddingNewPerson) {
      if (!newPersonName.trim() || !newPersonRole.trim()) {
        setValidationError('Please enter the new personnel name and role.');
        return;
      }
    } else if (!selectedPersonnelId) {
      setValidationError('Please select an employee.');
      return;
    }

    if (!hasPermission) {
      setValidationError(
        'Your current role does not have permission to upload or modify this record.'
      );
      return;
    }
    if (!selectedFile) {
      setValidationError('Please select a document file to upload.');
      return;
    }

    const completedIso = `${completedDate}T00:00:00Z`;
    const expiryIso = calculateValidUntilDate(
      completedIso,
      activeCertification.validity_months
    );

    onSubmit({
      recordId: matchedExistingRecord?.id ?? null,
      personnelId: selectedPersonnelId,
      newPerson: isAddingNewPerson
        ? {
            name: newPersonName.trim(),
            nik: newPersonNik.trim(),
            role: newPersonRole.trim(),
            department: newPersonDept.trim() || 'Field Operations',
            location: newPersonLocation.trim() || 'Jakarta Site',
            email: `${newPersonName
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '.')}@company.co.id`,
          }
        : undefined,
      certification: activeCertification,
      completedDate: completedIso,
      expiryDate: expiryIso,
      file: selectedFile,
      category,
      certificateNumber: certificateNumber.trim() || undefined,
      issuingBody: issuingBody.trim() || activeCertification.provider,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
    >
      <div className="w-full max-w-2xl rounded-xl bg-white border border-slate-200 shadow-lg overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-[#282F44] text-white">
          <div>
            <h2
              id="upload-modal-title"
              className="font-display text-lg font-semibold text-white"
            >
              {mode === 'replace' || matchedExistingRecord?.document
                ? 'Replace Certificate Document'
                : 'Upload Certificate Document'}
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Allowed formats: {policy.allowedExtensions.join(', ')} · Max size:{' '}
              <span className="font-mono tabular-nums text-[#F5D061]">
                {policy.maxFileSizeMb} MB
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="upload-personnel-select"
                  className="block text-xs font-medium text-slate-700"
                >
                  Personnel Name
                </label>
                {!lockedRecord && (currentRole === 'hr_admin' || currentRole === 'supervisor') && (
                  <button
                    type="button"
                    onClick={() => setIsAddingNewPerson((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#282F44] hover:text-[#8A640B]"
                  >
                    <UserPlus className="h-3 w-3" />
                    {isAddingNewPerson ? 'Choose Existing' : '+ New Name'}
                  </button>
                )}
              </div>

              {!isAddingNewPerson ? (
                <select
                  id="upload-personnel-select"
                  value={selectedPersonnelId}
                  onChange={(e) => setSelectedPersonnelId(e.target.value)}
                  disabled={Boolean(lockedRecord)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#282F44] focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35 disabled:bg-[#ECECEC] disabled:text-slate-600"
                >
                  {personnel.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name} ({person.id}) — {person.department || 'No department'}{person.status === 'inactive' ? ' (Inactive)' : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={newPersonName}
                  onChange={(e) => setNewPersonName(e.target.value)}
                  placeholder="Enter new employee full name"
                  className="w-full rounded-lg border border-[#E6AF2E] bg-[#F5D061]/15 px-3 py-2 text-sm text-[#282F44] placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                />
              )}
            </div>

            <div>
              <label
                htmlFor="upload-cert-select"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Certification Type
              </label>
              <select
                id="upload-cert-select"
                value={activeCertification?.id ?? ''}
                onChange={(e) => {
                  setSelectedCertId(e.target.value);
                  const nextCert = catalog.find((c) => c.id === e.target.value);
                  if (nextCert) {
                    setCategory(nextCert.default_category);
                    setIssuingBody(nextCert.provider);
                  }
                }}
                disabled={Boolean(lockedRecord)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#282F44] focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35 disabled:bg-[#ECECEC] disabled:text-slate-600"
              >
                {catalog.map((cert) => (
                  <option key={cert.id} value={cert.id}>
                    {cert.title} ({cert.competency_code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {isAddingNewPerson && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-[#E6AF2E] bg-[#F5D061]/15 p-3.5">
              <div>
                <label htmlFor="upload-new-nik" className="block text-xs font-medium text-[#282F44] mb-1">
                  NIK (Optional)
                </label>
                <input
                  id="upload-new-nik"
                  type="text"
                  maxLength={50}
                  value={newPersonNik}
                  onChange={(e) => setNewPersonNik(e.target.value)}
                  placeholder="e.g. 070050"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#282F44] focus:border-[#282F44] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#282F44] mb-1">
                  Role / Position
                </label>
                <input
                  type="text"
                  value={newPersonRole}
                  onChange={(e) => setNewPersonRole(e.target.value)}
                  placeholder="e.g. Safety Officer"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#282F44] focus:border-[#282F44] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#282F44] mb-1">
                  Department
                </label>
                <input
                  type="text"
                  value={newPersonDept}
                  onChange={(e) => setNewPersonDept(e.target.value)}
                  placeholder="e.g. Health & Safety"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#282F44] focus:border-[#282F44] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#282F44] mb-1">
                  Location
                </label>
                <input
                  type="text"
                  value={newPersonLocation}
                  onChange={(e) => setNewPersonLocation(e.target.value)}
                  placeholder="e.g. Jakarta Site"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#282F44] focus:border-[#282F44] focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="upload-completed-date"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Completion / Issue Date
              </label>
              <input
                id="upload-completed-date"
                type="date"
                value={completedDate}
                onChange={(e) => setCompletedDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">
                Valid Until ({formatValidityDuration(activeCertification?.validity_months ?? null)})
              </span>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-mono tabular-nums text-slate-900">
                {calculatedExpiryIso
                  ? formatDisplayDate(calculatedExpiryIso)
                  : 'Permanent (No Expiration)'}
              </div>
            </div>
          </div>

          {matchedExistingRecord?.document ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900">
              <p className="font-medium">
                Existing active document will be archived in Upload History:
              </p>
              <p className="mt-1 text-amber-800">
                {matchedExistingRecord.document.original_filename} ·{' '}
                {matchedExistingRecord.document.file_extension} ·{' '}
                <span className="font-mono tabular-nums">
                  {formatFileSize(matchedExistingRecord.document.file_size)}
                </span>
              </p>
            </div>
          ) : (
            !lockedRecord && (
              <p className="text-xs text-slate-500">
                {matchedExistingRecord
                  ? `Attaching certificate to existing record ${matchedExistingRecord.id}.`
                  : 'A new training & certification record will be created automatically for this personnel.'}
              </p>
            )
          )}

          {!hasPermission && (
            <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
              <span>
                Your active role does not allow uploading or replacing certificates for this
                personnel/record. Switch to an authorized role in the toolbar to test this
                action.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="document-category"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Document Category
              </label>
              <select
                id="document-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as DocumentCategory)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="certificate-number"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Certificate / Reference Number (Optional)
              </label>
              <input
                id="certificate-number"
                type="text"
                value={certificateNumber}
                onChange={(e) => setCertificateNumber(e.target.value)}
                placeholder="e.g. SER-K3/2026/00192"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="issuing-body"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Issuing Institution
              </label>
              <input
                id="issuing-body"
                type="text"
                value={issuingBody}
                onChange={(e) => setIssuingBody(e.target.value)}
                placeholder="e.g. Kemnaker RI / BSI"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
              />
            </div>

            <div>
              <label
                htmlFor="upload-notes"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Audit Note (Optional)
              </label>
              <input
                id="upload-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Reason for upload or replacement"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
              />
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-700 mb-1.5">
              Select Document File
            </span>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => inputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
              className={`cursor-pointer rounded-xl border border-dashed p-6 text-center transition-colors ${
                isDragging
                  ? 'border-[#282F44] bg-[#F5D061]/25'
                  : 'border-slate-300 bg-[#ECECEC]/45 hover:border-[#282F44]/50 hover:bg-[#ECECEC]/70'
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx"
                className="hidden"
                onChange={(e) => handleFilePick(e.target.files?.[0])}
              />

              {selectedFile ? (
                <div className="flex flex-col items-center gap-1.5">
                  <FileCheck2 className="h-7 w-7 text-emerald-600" />
                  <p className="text-sm font-medium text-slate-900 break-all">
                    {selectedFile.name}
                  </p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {formatFileSize(selectedFile.size)} · Click to choose a different file
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1.5">
                  <Upload className="h-6 w-6 text-slate-400" />
                  <p className="text-sm font-medium text-slate-700">
                    Drop certificate file here, or click to browse
                  </p>
                  <p className="text-xs text-slate-500">
                    {policy.allowedExtensions.join(', ')} up to {policy.maxFileSizeMb} MB
                  </p>
                </div>
              )}
            </div>
          </div>

          {validationError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{validationError}</span>
            </div>
          )}

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <p className="text-xs font-medium text-slate-600">
              Target Private Storage Path
            </p>
            <p className="mt-1 font-mono text-xs text-slate-800 break-all">
              {previewPath}
            </p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!hasPermission || !selectedFile}
              className="px-4 py-2 rounded-lg bg-[#E6AF2E] text-sm font-semibold text-[#282F44] hover:bg-[#F5D061] disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              {mode === 'replace' || matchedExistingRecord?.document
                ? 'Save Replacement'
                : 'Upload Document'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
