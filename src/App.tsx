import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  Lock,
  Menu,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { CertificationCatalogView } from './components/CertificationCatalogView';
import { CompetencyMatrixView } from './components/CompetencyMatrixView';
import { DocumentViewerModal } from './components/DocumentViewerModal';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { PersonnelDirectoryView } from './components/PersonnelDirectoryView';
import { Sidebar } from './components/Sidebar';
import { StoragePolicyView } from './components/StoragePolicyView';
import { TrainingParticipantsView } from './components/TrainingParticipantsView';
import { UploadHistoryView } from './components/UploadHistoryView';
import { UploadReplaceModal } from './components/UploadReplaceModal';
import {
  INITIAL_AUDIT_LOGS,
  INITIAL_CERTIFICATION_CATALOG,
  INITIAL_NOTIFICATIONS,
  INITIAL_STORAGE_POLICY,
  INITIAL_TRAINING_RECORDS,
  PERSONNEL_DIRECTORY,
} from './data/mockTrainingData';
import {
  AppNotification,
  AuditActionType,
  CertificationCatalogItem,
  DocumentAuditEntry,
  DocumentCategory,
  NavSection,
  PersonnelDocumentRecord,
  PersonnelMember,
  StoragePolicyConfig,
  TrainingRecord,
  UserRole,
} from './types/training';
import {
  buildPrivateStoragePath,
  canUserPerformAction,
  CURRENT_USER_BY_ROLE,
  formatDisplayDate,
  formatFileSize,
  generateSampleCertificateImageBlob,
  getExtensionFromFilename,
  getTrainingComplianceState,
  getValidUntilDetail,
} from './utils/fileHelpers';

type StatusFilter = 'all' | 'attached' | 'missing' | 'expiring';

const STATUS_TABS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'All Records' },
  { id: 'attached', label: 'Attached' },
  { id: 'missing', label: 'Missing Document' },
  { id: 'expiring', label: 'Expiring Soon' },
];

const SECTION_BREADCRUMBS: Record<NavSection, string> = {
  training: 'Training & Certification',
  matrix: 'Competency Matrix',
  certifications: 'Certification List',
  participants: 'Training Participants',
  personnel: 'Personnel Directory',
  history: 'Upload History',
  policy: 'Storage & Access Policy',
};

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('training');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [personnelList, setPersonnelList] = useState<PersonnelMember[]>(PERSONNEL_DIRECTORY);
  const [records, setRecords] = useState<TrainingRecord[]>(INITIAL_TRAINING_RECORDS);
  const [certificationCatalog, setCertificationCatalog] = useState<
    CertificationCatalogItem[]
  >(INITIAL_CERTIFICATION_CATALOG);
  const [auditLogs, setAuditLogs] = useState<DocumentAuditEntry[]>(INITIAL_AUDIT_LOGS);
  const [notifications, setNotifications] = useState<AppNotification[]>(INITIAL_NOTIFICATIONS);
  const [policy, setPolicy] = useState<StoragePolicyConfig>(INITIAL_STORAGE_POLICY);
  const [currentRole, setCurrentRole] = useState<UserRole>('hr_admin');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [employeeFilter, setEmployeeFilter] = useState<string>('all');

  const [uploadModalState, setUploadModalState] = useState<{
    isOpen: boolean;
    mode: 'upload' | 'replace';
    recordId: string | null;
    personnelId?: string | null;
    certificationId?: string | null;
  }>({ isOpen: false, mode: 'upload', recordId: null });

  const [viewerRecordId, setViewerRecordId] = useState<string | null>(null);
  const [deleteTargetRecord, setDeleteTargetRecord] = useState<TrainingRecord | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const [toast, setToast] = useState<{
    message: string;
    tone: 'success' | 'info' | 'error';
  } | null>(null);

  const showToast = (message: string, tone: 'success' | 'info' | 'error' = 'success') => {
    setToast({ message, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3600);
  };

  const pushAuditAndNotification = (
    action: AuditActionType,
    record: TrainingRecord,
    doc: PersonnelDocumentRecord,
    notes?: string,
    notifyTitle?: string,
    notifyMessage?: string
  ) => {
    const nowIso = new Date().toISOString();
    const actor = CURRENT_USER_BY_ROLE[currentRole];
    const newAudit: DocumentAuditEntry = {
      id: `AUD-${Date.now().toString().slice(-5)}`,
      document_id: doc.id,
      personnel_id: record.personnel_id,
      employee_name: record.employee_name,
      training_record_id: record.id,
      training_title: record.training_title,
      original_filename: doc.original_filename,
      file_extension: doc.file_extension,
      file_size: doc.file_size,
      storage_file_id: doc.storage_file_id,
      action,
      actor_name: actor.name,
      actor_role: currentRole,
      timestamp: nowIso,
      notes,
    };
    setAuditLogs((prev) => [newAudit, ...prev]);

    if (notifyTitle && notifyMessage) {
      setNotifications((prev) => [
        {
          id: `NTF-${Date.now()}`,
          title: notifyTitle,
          message: notifyMessage,
          timestamp: nowIso,
          kind: action === 'delete' ? 'warning' : 'success',
          read: false,
        },
        ...prev,
      ]);
    }
  };

  const summary = useMemo(() => {
    const total = records.length;
    let verified = 0;
    let missing = 0;
    let expiring = 0;
    for (const rec of records) {
      const state = getTrainingComplianceState(rec);
      if (state.tone === 'valid') verified += 1;
      else if (state.tone === 'missing') missing += 1;
      else if (state.tone === 'warning') expiring += 1;
    }
    return { total, verified, missing, expiring };
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((rec) => {
      if (employeeFilter !== 'all' && rec.personnel_id !== employeeFilter) {
        return false;
      }
      const state = getTrainingComplianceState(rec);
      if (statusFilter === 'attached' && !rec.document) return false;
      if (statusFilter === 'missing' && rec.document !== null) return false;
      if (statusFilter === 'expiring' && state.tone !== 'warning') return false;

      if (!q) return true;
      return (
        rec.employee_name.toLowerCase().includes(q) ||
        rec.personnel_id.toLowerCase().includes(q) ||
        rec.training_title.toLowerCase().includes(q) ||
        rec.competency_code.toLowerCase().includes(q) ||
        rec.id.toLowerCase().includes(q) ||
        (rec.document?.original_filename.toLowerCase().includes(q) ?? false)
      );
    });
  }, [records, employeeFilter, statusFilter, searchQuery]);

  const viewerRecord = useMemo(
    () => records.find((r) => r.id === viewerRecordId) ?? null,
    [records, viewerRecordId]
  );

  const unreadNotificationCount = notifications.filter((n) => !n.read).length;

  const handleOpenUploadModal = (
    mode: 'upload' | 'replace',
    recordId: string | null,
    personnelId?: string | null,
    certificationId?: string | null
  ) => {
    setUploadModalState({
      isOpen: true,
      mode,
      recordId,
      personnelId,
      certificationId,
    });
  };

  const createNewPersonnelMember = (
    draft: Omit<PersonnelMember, 'id'>
  ): PersonnelMember => {
    const nextNum = 1200 + personnelList.length + 1;
    const newMember: PersonnelMember = {
      id: `EMP-${nextNum}`,
      ...draft,
    };
    setPersonnelList((prev) => [newMember, ...prev]);
    return newMember;
  };

  const handleUploadSubmit = (payload: {
    recordId: string | null;
    personnelId: string;
    newPerson?: Omit<PersonnelMember, 'id'>;
    certification: CertificationCatalogItem;
    completedDate: string;
    expiryDate: string | null;
    file: File;
    category: DocumentCategory;
    certificateNumber?: string;
    issuingBody?: string;
    notes?: string;
  }) => {
    const ext = getExtensionFromFilename(payload.file.name) ?? 'PDF';
    const objectUrl = URL.createObjectURL(payload.file);
    const nowIso = new Date().toISOString();
    const actor = CURRENT_USER_BY_ROLE[currentRole];

    let resolvedEmployee = personnelList.find((p) => p.id === payload.personnelId);
    if (payload.newPerson) {
      resolvedEmployee = createNewPersonnelMember(payload.newPerson);
    }
    if (!resolvedEmployee) return;

    const existingRecord = payload.recordId
      ? records.find((r) => r.id === payload.recordId) ?? null
      : null;

    const targetRecordId =
      existingRecord?.id ??
      `TRN-2026-${(records.length + 1).toString().padStart(3, '0')}`;

    const isReplacing = Boolean(existingRecord?.document);
    const nextVersion = existingRecord?.document
      ? existingRecord.document.version + 1
      : 1;

    const newDoc: PersonnelDocumentRecord = {
      id: `DOC-${Date.now().toString().slice(-4)}`,
      personnel_id: resolvedEmployee.id,
      training_record_id: targetRecordId,
      original_filename: payload.file.name,
      file_extension: ext,
      category: payload.category,
      storage_provider: 'sumopod_vps',
      storage_file_id: buildPrivateStoragePath(
        resolvedEmployee.id,
        targetRecordId,
        payload.file.name
      ),
      mime_type: payload.file.type || 'application/octet-stream',
      file_size: payload.file.size,
      uploaded_by: actor.name,
      uploaded_at: nowIso,
      is_active: true,
      version: nextVersion,
      object_url: objectUrl,
      certificate_number: payload.certificateNumber,
      issuing_body: payload.issuingBody ?? payload.certification.provider,
    };

    let finalRecord: TrainingRecord;

    if (existingRecord) {
      finalRecord = {
        ...existingRecord,
        completed_date: payload.completedDate,
        expiry_date: payload.expiryDate,
        document: newDoc,
        previous_versions: existingRecord.document
          ? [{ ...existingRecord.document, is_active: false }, ...existingRecord.previous_versions]
          : existingRecord.previous_versions,
      };
      setRecords((prev) =>
        prev.map((rec) => (rec.id === existingRecord.id ? finalRecord : rec))
      );
    } else {
      finalRecord = {
        id: targetRecordId,
        personnel_id: resolvedEmployee.id,
        employee_name: resolvedEmployee.name,
        employee_role: resolvedEmployee.role,
        department: resolvedEmployee.department,
        training_title: payload.certification.title,
        training_provider: payload.certification.provider,
        competency_code: payload.certification.competency_code,
        completed_date: payload.completedDate,
        expiry_date: payload.expiryDate,
        document: newDoc,
        previous_versions: [],
      };
      setRecords((prev) => [finalRecord, ...prev]);
    }

    pushAuditAndNotification(
      isReplacing ? 'replace' : 'upload',
      finalRecord,
      newDoc,
      payload.notes ??
        (isReplacing
          ? `Replaced certificate with ${payload.file.name}`
          : `Uploaded ${payload.file.name}`),
      isReplacing ? 'Certificate Replaced' : 'Certificate Uploaded',
      `${resolvedEmployee.name} (${finalRecord.id}): ${payload.file.name} saved.`
    );

    setUploadModalState({ isOpen: false, mode: 'upload', recordId: null });
    showToast(
      isReplacing
        ? `Replaced certificate for ${resolvedEmployee.name}.`
        : `Uploaded ${payload.file.name} for ${resolvedEmployee.name}.`,
      'success'
    );
  };

  const handleViewDocument = (record: TrainingRecord) => {
    if (!record.document) return;
    if (!canUserPerformAction(currentRole, 'view', record)) {
      showToast('Access denied: You can only view your own training documents.', 'error');
      return;
    }
    setViewerRecordId(record.id);
    pushAuditAndNotification(
      'view',
      record,
      record.document,
      'Opened private document preview.'
    );
  };

  const handleDownloadDocument = async (record: TrainingRecord) => {
    if (!record.document) return;
    if (!canUserPerformAction(currentRole, 'download', record)) {
      showToast('Access denied: You are not authorized to download this document.', 'error');
      return;
    }

    const doc = record.document;
    let downloadUrl = doc.object_url;
    let shouldRevoke = false;
    let downloadFilename = doc.original_filename;

    if (!downloadUrl) {
      if (doc.file_extension === 'DOCX' || doc.file_extension === 'XLSX') {
        const textSummary = [
          `Personnel Competency Record: ${record.id}`,
          `Employee: ${record.employee_name} (${record.personnel_id})`,
          `Training: ${record.training_title}`,
          `Document: ${doc.original_filename}`,
          `Category: ${doc.category}`,
          `Storage Key: ${doc.storage_file_id}`,
        ].join('\n');
        const blob = new Blob([textSummary], { type: 'text/plain;charset=utf-8' });
        downloadUrl = URL.createObjectURL(blob);
        downloadFilename = `${doc.original_filename}.txt`;
        shouldRevoke = true;
      } else {
        const pngBlob = await generateSampleCertificateImageBlob(record);
        if (pngBlob) {
          downloadUrl = URL.createObjectURL(pngBlob);
          downloadFilename = doc.original_filename.replace(/\.[^/.]+$/, '') + '.png';
          shouldRevoke = true;
        }
      }
    }

    if (downloadUrl) {
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = downloadFilename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      if (shouldRevoke) {
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl!), 1000);
      }
    }

    pushAuditAndNotification(
      'download',
      record,
      doc,
      `Authenticated download of ${doc.original_filename}.`
    );
    showToast(`Downloaded ${doc.original_filename}`, 'info');
  };

  const handleConfirmDelete = (record: TrainingRecord) => {
    if (!record.document) return;
    if (!canUserPerformAction(currentRole, 'delete', record)) {
      showToast('Access denied: Your role cannot delete certificate documents.', 'error');
      return;
    }

    const deletedDoc = record.document;
    setRecords((prev) =>
      prev.map((rec) =>
        rec.id === record.id
          ? {
              ...rec,
              document: null,
              previous_versions: [
                { ...deletedDoc, is_active: false },
                ...rec.previous_versions,
              ],
            }
          : rec
      )
    );

    pushAuditAndNotification(
      'delete',
      record,
      deletedDoc,
      `Deleted active document ${deletedDoc.original_filename}.`,
      'Certificate Deleted',
      `${deletedDoc.original_filename} was removed from ${record.employee_name} (${record.id}).`
    );

    setDeleteTargetRecord(null);
    if (viewerRecordId === record.id) {
      setViewerRecordId(null);
    }
    showToast(`Deleted ${deletedDoc.original_filename}.`, 'info');
  };

  return (
    <div className="min-h-screen flex bg-[#ECECEC] text-[#282F44]">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        currentRole={currentRole}
        isOpenMobile={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        missingCount={summary.missing}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-[#ECECEC] hover:text-[#282F44]"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
                Competency Management
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-display font-semibold text-[#282F44] truncate">
                {SECTION_BREADCRUMBS[activeSection]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setNotificationsOpen(true)}
              className="relative inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-[#282F44] hover:bg-[#ECECEC]/70 whitespace-nowrap shrink-0"
              aria-label="Open notifications"
            >
              <Bell className="h-4 w-4 text-[#282F44]" />
              <span className="hidden sm:inline">Notifications</span>
              {unreadNotificationCount > 0 && (
                <span className="font-mono tabular-nums text-xs font-semibold text-[#8A640B]">
                  {unreadNotificationCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleOpenUploadModal('upload', null)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E6AF2E] text-xs font-semibold text-[#282F44] hover:bg-[#F5D061] transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload Certificate
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeSection === 'training' && (
            <div className="space-y-6">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[#282F44]">
                    Training & Certification Documents
                  </h1>
                  <p className="text-sm text-slate-600 mt-1">
                    Manage personnel training certificates, attendance evidence, and competency
                    records with private access controls.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <label
                    htmlFor="role-preview-select"
                    className="text-xs font-medium text-slate-600 whitespace-nowrap"
                  >
                    Access Role:
                  </label>
                  <select
                    id="role-preview-select"
                    value={currentRole}
                    onChange={(e) => {
                      const nextRole = e.target.value as UserRole;
                      setCurrentRole(nextRole);
                      showToast(
                        `Switched active role to ${CURRENT_USER_BY_ROLE[nextRole].label}`,
                        'info'
                      );
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#282F44] focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                  >
                    <option value="hr_admin">HR & Training Admin (Full Access)</option>
                    <option value="supervisor">Operations Supervisor (Team)</option>
                    <option value="employee_self">Employee — Budi Santoso (Own Only)</option>
                    <option value="auditor">Compliance Auditor (Read Only)</option>
                  </select>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                <div className="p-4 sm:p-5">
                  <p className="text-xs font-medium text-slate-500">Total Personnel</p>
                  <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
                    {personnelList.length}
                  </p>
                </div>
                <div className="p-4 sm:p-5">
                  <p className="text-xs font-medium text-slate-500">Total Trainings</p>
                  <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
                    {certificationCatalog.length}
                    <span className="text-xs font-normal text-slate-500">
                      {' '}
                      ({summary.total} records)
                    </span>
                  </p>
                </div>
                <div className="p-4 sm:p-5">
                  <p className="text-xs font-medium text-slate-500">Verified Documents</p>
                  <p className="font-display text-2xl font-bold tabular-nums text-emerald-700 mt-1">
                    {summary.verified}
                  </p>
                </div>
                <div className="p-4 sm:p-5">
                  <p className="text-xs font-medium text-slate-500">Missing Evidence</p>
                  <p className="font-display text-2xl font-bold tabular-nums text-red-700 mt-1">
                    {summary.missing}
                  </p>
                </div>
                <div className="p-4 sm:p-5">
                  <p className="text-xs font-medium text-slate-500">Expiring Within 45 Days</p>
                  <p className="font-display text-2xl font-bold tabular-nums text-[#8A640B] mt-1">
                    {summary.expiring}
                  </p>
                </div>
              </div>

              <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-[#E0E0E0] rounded-lg overflow-x-auto">
                  {STATUS_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStatusFilter(tab.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        statusFilter === tab.id
                          ? 'bg-[#282F44] text-white shadow-xs'
                          : 'text-[#282F44]/75 hover:text-[#282F44]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <select
                    aria-label="Filter by employee"
                    value={employeeFilter}
                    onChange={(e) => setEmployeeFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#282F44] focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                  >
                    <option value="all">All Personnel</option>
                    {personnelList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.id})
                      </option>
                    ))}
                  </select>

                  <div className="relative sm:w-72">
                    <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search course, employee, filename..."
                      className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-[#282F44] placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                        <th className="py-3 px-4">Personnel</th>
                        <th className="py-3 px-4">Training & Competency</th>
                        <th className="py-3 px-4">Document File</th>
                        <th className="py-3 px-4">Valid Until</th>
                        <th className="py-3 px-4">Upload Date</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs">
                      {filteredRecords.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-12 px-4 text-center">
                            <p className="text-sm font-medium text-slate-700">
                              No training records match the selected filters
                            </p>
                            <p className="text-xs text-slate-500 mt-1">
                              Reset the search query or select a different status filter.
                            </p>
                          </td>
                        </tr>
                      ) : (
                        filteredRecords.map((rec) => {
                          const compliance = getTrainingComplianceState(rec);
                          const doc = rec.document;
                          const allowView = canUserPerformAction(currentRole, 'view', rec);
                          const allowDownload = canUserPerformAction(
                            currentRole,
                            'download',
                            rec
                          );
                          const allowUpload = canUserPerformAction(
                            currentRole,
                            doc ? 'replace' : 'upload',
                            rec
                          );
                          const allowDelete = canUserPerformAction(
                            currentRole,
                            'delete',
                            rec
                          );

                          return (
                            <tr
                              key={rec.id}
                              className="hover:bg-slate-50/70 transition-colors align-top"
                            >
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <p className="font-semibold text-slate-900 text-sm">
                                  {rec.employee_name}
                                </p>
                                <p className="text-slate-500 mt-0.5">
                                  <span className="font-mono">{rec.personnel_id}</span> ·{' '}
                                  {rec.department}
                                </p>
                              </td>

                              <td className="py-3.5 px-4 max-w-xs">
                                <p className="font-medium text-slate-900 text-sm">
                                  {rec.training_title}
                                </p>
                                <p className="text-slate-500 mt-0.5">
                                  <span className="font-mono">{rec.competency_code}</span> ·{' '}
                                  {rec.training_provider}
                                </p>
                              </td>

                              <td className="py-3.5 px-4 max-w-xs">
                                {doc ? (
                                  <div>
                                    <button
                                      type="button"
                                      onClick={() => handleViewDocument(rec)}
                                      className="inline-flex items-center gap-1.5 font-medium text-[#282F44] hover:text-[#8A640B] text-left break-all"
                                    >
                                      <FileText className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                      <span>{doc.original_filename}</span>
                                    </button>
                                    <p className="text-slate-500 mt-0.5 font-mono tabular-nums">
                                      {doc.file_extension} · {formatFileSize(doc.file_size)} ·{' '}
                                      <span className="font-sans">{doc.category}</span>
                                    </p>
                                  </div>
                                ) : (
                                  <span className="text-slate-400">No file attached</span>
                                )}
                              </td>

                              <td className="py-3.5 px-4 whitespace-nowrap">
                                {(() => {
                                  const validDetail = getValidUntilDetail(rec.expiry_date);
                                  const dateColor =
                                    validDetail.tone === 'expired'
                                      ? 'text-red-700 font-medium'
                                      : validDetail.tone === 'warning'
                                      ? 'text-[#8A640B] font-medium'
                                      : 'text-[#282F44]';
                                  return (
                                    <div>
                                      <p className={`font-mono tabular-nums ${dateColor}`}>
                                        {validDetail.dateLabel}
                                      </p>
                                      <p className="text-slate-500 mt-0.5">
                                        {validDetail.remainingLabel}
                                      </p>
                                    </div>
                                  );
                                })()}
                              </td>

                              <td className="py-3.5 px-4 whitespace-nowrap">
                                {doc ? (
                                  <div>
                                    <p className="font-mono tabular-nums text-[#282F44]">
                                      {formatDisplayDate(doc.uploaded_at)}
                                    </p>
                                    <p className="text-slate-500 mt-0.5">
                                      by {doc.uploaded_by}
                                    </p>
                                  </div>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>

                              <td className="py-3.5 px-4 whitespace-nowrap">
                                {compliance.tone === 'valid' && (
                                  <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    {compliance.label}
                                  </span>
                                )}
                                {compliance.tone === 'warning' && (
                                  <span className="inline-flex items-center gap-1.5 text-[#8A640B] font-medium">
                                    <Clock className="h-3.5 w-3.5" />
                                    {compliance.label}
                                  </span>
                                )}
                                {compliance.tone === 'missing' && (
                                  <span className="inline-flex items-center gap-1.5 text-red-700 font-medium">
                                    <AlertCircle className="h-3.5 w-3.5" />
                                    {compliance.label}
                                  </span>
                                )}
                              </td>

                              <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                {!doc ? (
                                  allowUpload ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleOpenUploadModal('upload', rec.id)
                                      }
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E6AF2E] text-xs font-semibold text-[#282F44] hover:bg-[#F5D061] whitespace-nowrap"
                                    >
                                      <Upload className="h-3.5 w-3.5" />
                                      Upload Certificate
                                    </button>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-slate-400">
                                      <Lock className="h-3.5 w-3.5" />
                                      Restricted
                                    </span>
                                  )
                                ) : !allowView ? (
                                  <span className="inline-flex items-center gap-1 text-slate-400">
                                    <Lock className="h-3.5 w-3.5" />
                                    Private
                                  </span>
                                ) : (
                                  <div className="inline-flex items-center justify-end gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleViewDocument(rec)}
                                      className="p-1.5 rounded-md text-[#282F44]/75 hover:text-[#282F44] hover:bg-[#F5D061]/30"
                                      title="View certificate"
                                      aria-label={`View ${doc.original_filename}`}
                                    >
                                      <Eye className="h-4 w-4" />
                                    </button>
                                    {allowDownload && (
                                      <button
                                        type="button"
                                        onClick={() => handleDownloadDocument(rec)}
                                        className="p-1.5 rounded-md text-[#282F44]/75 hover:text-[#282F44] hover:bg-[#F5D061]/30"
                                        title="Download certificate"
                                        aria-label={`Download ${doc.original_filename}`}
                                      >
                                        <Download className="h-4 w-4" />
                                      </button>
                                    )}
                                    {allowUpload && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleOpenUploadModal('replace', rec.id)
                                        }
                                        className="p-1.5 rounded-md text-[#282F44]/75 hover:text-[#282F44] hover:bg-[#F5D061]/30"
                                        title="Replace certificate"
                                        aria-label={`Replace ${doc.original_filename}`}
                                      >
                                        <RefreshCw className="h-4 w-4" />
                                      </button>
                                    )}
                                    {allowDelete && (
                                      <button
                                        type="button"
                                        onClick={() => setDeleteTargetRecord(rec)}
                                        className="p-1.5 rounded-md text-[#282F44]/75 hover:text-red-700 hover:bg-red-50"
                                        title="Delete certificate"
                                        aria-label={`Delete ${doc.original_filename}`}
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeSection === 'matrix' && (
            <CompetencyMatrixView
              personnel={personnelList}
              catalog={certificationCatalog}
              records={records}
              currentRole={currentRole}
              onViewDocument={handleViewDocument}
              onUploadForRecord={(recordId) => handleOpenUploadModal('upload', recordId)}
              onUploadNewCell={(personnelId, certificationId) =>
                handleOpenUploadModal('upload', null, personnelId, certificationId)
              }
              onInspectEmployee={(employeeId) => {
                setEmployeeFilter(employeeId);
                setStatusFilter('all');
                setActiveSection('training');
              }}
            />
          )}

          {activeSection === 'certifications' && (
            <CertificationCatalogView
              catalog={certificationCatalog}
              personnel={personnelList}
              currentRole={currentRole}
              onAddCertification={(item) => {
                const newItem: CertificationCatalogItem = {
                  ...item,
                  id: `CRT-${Date.now().toString().slice(-4)}`,
                  created_at: new Date().toISOString(),
                };
                setCertificationCatalog((prev) => [newItem, ...prev]);
                showToast(`Added "${newItem.title}" to certification list.`, 'success');
              }}
              onAssignToPersonnel={({
                certification,
                personnelId,
                completedDate,
                expiryDate,
              }) => {
                const employee = personnelList.find((p) => p.id === personnelId);
                if (!employee) return;
                const newRecord: TrainingRecord = {
                  id: `TRN-2026-${(records.length + 1).toString().padStart(3, '0')}`,
                  personnel_id: employee.id,
                  employee_name: employee.name,
                  employee_role: employee.role,
                  department: employee.department,
                  training_title: certification.title,
                  training_provider: certification.provider,
                  competency_code: certification.competency_code,
                  completed_date: completedDate,
                  expiry_date: expiryDate,
                  document: null,
                  previous_versions: [],
                };
                setRecords((prev) => [newRecord, ...prev]);
                setActiveSection('training');
                showToast(
                  `Assigned ${certification.title} to ${employee.name} (Valid until ${
                    expiryDate ? formatDisplayDate(expiryDate) : 'Permanent'
                  }).`,
                  'success'
                );
              }}
            />
          )}

          {activeSection === 'participants' && (
            <TrainingParticipantsView
              catalog={certificationCatalog}
              records={records}
              personnel={personnelList}
              currentRole={currentRole}
              onViewDocument={handleViewDocument}
              onInspectEmployee={(employeeId) => {
                setEmployeeFilter(employeeId);
                setStatusFilter('all');
                setActiveSection('training');
              }}
              onAssignMissingTraining={({
                certification,
                personnelId,
                completedDate,
                expiryDate,
              }) => {
                const employee = personnelList.find((p) => p.id === personnelId);
                if (!employee) return;
                const newRecord: TrainingRecord = {
                  id: `TRN-2026-${(records.length + 1).toString().padStart(3, '0')}`,
                  personnel_id: employee.id,
                  employee_name: employee.name,
                  employee_role: employee.role,
                  department: employee.department,
                  training_title: certification.title,
                  training_provider: certification.provider,
                  competency_code: certification.competency_code,
                  completed_date: completedDate,
                  expiry_date: expiryDate,
                  document: null,
                  previous_versions: [],
                };
                setRecords((prev) => [newRecord, ...prev]);
                showToast(
                  `Enrolled ${employee.name} in ${certification.title}.`,
                  'success'
                );
              }}
            />
          )}

          {activeSection === 'personnel' && (
            <PersonnelDirectoryView
              personnel={personnelList}
              records={records}
              catalog={certificationCatalog}
              currentRole={currentRole}
              onAddPersonnel={(draft) => {
                const created = createNewPersonnelMember(draft);
                showToast(`Added ${created.name} (${created.id}) to Personnel Directory.`, 'success');
              }}
              onInspectEmployeeRecords={(employeeId) => {
                setEmployeeFilter(employeeId);
                setStatusFilter('all');
                setActiveSection('training');
              }}
            />
          )}

          {activeSection === 'history' && <UploadHistoryView logs={auditLogs} />}

          {activeSection === 'policy' && (
            <StoragePolicyView
              policy={policy}
              currentRole={currentRole}
              onUpdatePolicy={(next) => {
                setPolicy(next);
                showToast(
                  `Updated storage policy (Max size: ${next.maxFileSizeMb} MB).`,
                  'success'
                );
              }}
            />
          )}
        </main>
      </div>

      <UploadReplaceModal
        isOpen={uploadModalState.isOpen}
        mode={uploadModalState.mode}
        records={records}
        personnel={personnelList}
        catalog={certificationCatalog}
        initialRecordId={uploadModalState.recordId}
        initialPersonnelId={uploadModalState.personnelId}
        initialCertificationId={uploadModalState.certificationId}
        policy={policy}
        currentRole={currentRole}
        onClose={() =>
          setUploadModalState({ isOpen: false, mode: 'upload', recordId: null })
        }
        onSubmit={handleUploadSubmit}
      />

      <DocumentViewerModal
        record={viewerRecord}
        currentRole={currentRole}
        onClose={() => setViewerRecordId(null)}
        onDownload={handleDownloadDocument}
        onRequestReplace={(rec) => {
          setViewerRecordId(null);
          handleOpenUploadModal('replace', rec.id);
        }}
        onConfirmDelete={handleConfirmDelete}
      />

      {deleteTargetRecord && deleteTargetRecord.document && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-confirm-title"
        >
          <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-6 shadow-xl">
            <h2
              id="delete-confirm-title"
              className="font-display text-base font-semibold text-slate-900"
            >
              Delete Certificate Document
            </h2>
            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
              Remove{' '}
              <strong className="text-slate-900">
                {deleteTargetRecord.document.original_filename}
              </strong>{' '}
              from {deleteTargetRecord.employee_name} ({deleteTargetRecord.id})? The deletion
              will be recorded in Upload History.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteTargetRecord(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleConfirmDelete(deleteTargetRecord)}
                className="px-4 py-2 rounded-lg bg-red-600 text-xs font-medium text-white hover:bg-red-700"
              >
                Delete Document
              </button>
            </div>
          </div>
        </div>
      )}

      <NotificationsDrawer
        isOpen={notificationsOpen}
        notifications={notifications}
        onClose={() => setNotificationsOpen(false)}
        onMarkAllRead={() =>
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
        }
      />

      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 rounded-lg border px-4 py-3 text-xs font-medium shadow-md ${
            toast.tone === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : toast.tone === 'info'
              ? 'border-slate-200 bg-white text-slate-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
