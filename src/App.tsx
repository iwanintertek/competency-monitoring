import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Download,
  Eye,
  FileText,
  Lock,
  LogOut,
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
import { LoginView } from './components/LoginView';
import { StoragePolicyView } from './components/StoragePolicyView';
import { TrainingParticipantsView } from './components/TrainingParticipantsView';
import { UploadHistoryView } from './components/UploadHistoryView';
import { UserManagementView } from './components/UserManagementView';
import { ExcelImportView } from './components/ExcelImportView';
import { BulkUploadView } from './components/BulkUploadView';
import { UploadReplaceModal } from './components/UploadReplaceModal';
import { INITIAL_STORAGE_POLICY } from './data/mockTrainingData';
import {
  AppNotification,
  AppUser,
  CertificationCatalogItem,
  DocumentAuditEntry,
  DocumentCategory,
  NavSection,
  PersonnelMember,
  PersonnelStatus,
  StoragePolicyConfig,
  TrainingRecord,
  UserRole,
} from './types/training';
import {
  DOCUMENT_LABELS,
  EXPIRING_DAYS,
  getDocumentStatus,
  getToday,
  getValidityStatus,
  VALIDITY_LABELS,
  type DocumentStatus,
  type ValidityStatus,
} from '../shared/certificate-status.js';
import { isActivePersonnel } from '../shared/personnel.js';
import { DocumentBadge, InactiveBadge, ValidityBadge } from './components/StatusBadges';
import {
  canUserPerformAction,
  formatDisplayDate,
  formatFileSize,
  getValidUntilDetail,
} from './utils/fileHelpers';

async function apiRequest(path: string, init: RequestInit = {}) {
  const response = await fetch(path, { ...init, credentials: 'same-origin' });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${response.status}).`);
  }
  if (response.status === 204) return null;
  return response.json();
}

type ValidityFilter = 'all' | ValidityStatus;
type DocumentFilter = 'all' | DocumentStatus;

const VALIDITY_TABS: { id: ValidityFilter; label: string }[] = [
  { id: 'all', label: 'All Validity' },
  { id: 'valid', label: VALIDITY_LABELS.valid },
  { id: 'expiring', label: VALIDITY_LABELS.expiring },
  { id: 'expired', label: VALIDITY_LABELS.expired },
  { id: 'no_expiration', label: VALIDITY_LABELS.no_expiration },
];

const DOCUMENT_TABS: { id: DocumentFilter; label: string }[] = [
  { id: 'all', label: 'All Documents' },
  { id: 'attached', label: DOCUMENT_LABELS.attached },
  { id: 'missing', label: DOCUMENT_LABELS.missing },
];

const SECTION_BREADCRUMBS: Record<NavSection, string> = {
  training: 'Training & Certification',
  matrix: 'Competency Matrix',
  certifications: 'Certification List',
  participants: 'Training Participants',
  personnel: 'Personnel Directory',
  history: 'Upload History',
  policy: 'Storage & Access Policy',
  users: 'User Management',
  import: 'Import from Excel',
  bulk: 'Bulk Upload Certificates',
};

function FilterTabs<T extends string>({ label, tabs, value, onChange }: {
  label: string;
  tabs: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1 p-1 bg-[#E0E0E0] rounded-lg overflow-x-auto max-w-full">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          aria-pressed={value === tab.id}
          onClick={() => onChange(tab.id)}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            value === tab.id
              ? 'bg-[#282F44] text-white shadow-xs'
              : 'text-[#282F44]/75 hover:text-[#282F44]'
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export default function App() {
  const [authenticated, setAuthenticated] = useState(false);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authError, setAuthError] = useState('');
  const [activeSection, setActiveSection] = useState<NavSection>('training');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [personnelList, setPersonnelList] = useState<PersonnelMember[]>([]);
  const [records, setRecords] = useState<TrainingRecord[]>([]);
  const [certificationCatalog, setCertificationCatalog] = useState<
    CertificationCatalogItem[]
  >([]);
  const [auditLogs, setAuditLogs] = useState<DocumentAuditEntry[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [policy, setPolicy] = useState<StoragePolicyConfig>(INITIAL_STORAGE_POLICY);
  const [appUsers, setAppUsers] = useState<AppUser[]>([]);
  const currentRole: UserRole = currentUser?.role ?? 'employee_self';

  const [searchQuery, setSearchQuery] = useState('');
  const [validityFilter, setValidityFilter] = useState<ValidityFilter>('all');
  const [documentFilter, setDocumentFilter] = useState<DocumentFilter>('all');
  const [employeeFilter, setEmployeeFilter] = useState<string>('all');
  const [personnelStatusFilter, setPersonnelStatusFilter] = useState<'all' | PersonnelStatus>('active');

  const [uploadModalState, setUploadModalState] = useState<{
    isOpen: boolean;
    mode: 'upload' | 'replace';
    recordId: string | null;
    personnelId?: string | null;
    certificationId?: string | null;
  }>({ isOpen: false, mode: 'upload', recordId: null });

  const [viewerRecordId, setViewerRecordId] = useState<string | null>(null);
  const [deleteTargetRecord, setDeleteTargetRecord] = useState<TrainingRecord | null>(null);
  const [deleteTrainingTarget, setDeleteTrainingTarget] = useState<TrainingRecord | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const [toast, setToast] = useState<{
    message: string;
    tone: 'success' | 'info' | 'error';
  } | null>(null);

  const loadData = async () => {
    const data = await apiRequest('/api/bootstrap') as {
      personnel: PersonnelMember[];
      records: TrainingRecord[];
      certificationCatalog: CertificationCatalogItem[];
      auditLogs: DocumentAuditEntry[];
      notifications: AppNotification[];
      policy: StoragePolicyConfig;
    };
    setPersonnelList(data.personnel);
    setRecords(data.records);
    setCertificationCatalog(data.certificationCatalog);
    setAuditLogs(data.auditLogs);
    setNotifications(data.notifications);
    setPolicy(data.policy);
  };

  const loadUsers = async () => {
    const users = await apiRequest('/api/users') as AppUser[];
    setAppUsers(users);
  };

  useEffect(() => {
    void apiRequest('/api/auth/session')
      .then(async (session: { user: AppUser }) => {
        setCurrentUser(session.user);
        setAuthenticated(true);
        await loadData();
        if (session.user.role === 'hr_admin') await loadUsers();
      })
      .catch(() => setAuthenticated(false))
      .finally(() => setAuthChecking(false));
  }, []);

  const handleLogin = async (username: string, password: string) => {
    setAuthError('');
    try {
      const session = await apiRequest('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const user = (session as { user: AppUser }).user;
      setCurrentUser(user);
      setAuthenticated(true);
      await loadData();
      if (user.role === 'hr_admin') await loadUsers();
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Unable to sign in.');
      throw error;
    }
  };

  const handleLogout = async () => {
    try { await apiRequest('/api/auth/logout', { method: 'POST' }); } catch { /* Clear local view even if the session expired. */ }
    setAuthenticated(false);
    setCurrentUser(null);
    setAppUsers([]);
    setPersonnelList([]);
    setRecords([]);
    setCertificationCatalog([]);
    setAuditLogs([]);
    setNotifications([]);
  };

  const showToast = (message: string, tone: 'success' | 'info' | 'error' = 'success') => {
    setToast({ message, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3600);
  };


  const today = getToday();
  // Inactive people keep their data but are left out of every summary.
  const activePersonnel = useMemo(() => personnelList.filter(isActivePersonnel), [personnelList]);
  const activeRecords = useMemo(() => records.filter((rec) => rec.personnel_status !== 'inactive'), [records]);
  const summary = useMemo(() => {
    const total = activeRecords.length;
    const validity = { valid: 0, expiring: 0, expired: 0, no_expiration: 0 };
    const documents = { attached: 0, missing: 0 };
    for (const rec of activeRecords) {
      validity[getValidityStatus(rec.expiry_date, today)] += 1;
      documents[getDocumentStatus(rec)] += 1;
    }
    return { total, validity, documents };
  }, [activeRecords, today]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((rec) => {
      if (employeeFilter !== 'all' && rec.personnel_id !== employeeFilter) {
        return false;
      }
      if (personnelStatusFilter !== 'all' && (rec.personnel_status ?? 'active') !== personnelStatusFilter) return false;
      if (validityFilter !== 'all' && getValidityStatus(rec.expiry_date, today) !== validityFilter) return false;
      if (documentFilter !== 'all' && getDocumentStatus(rec) !== documentFilter) return false;

      if (!q) return true;
      return (
        rec.employee_name.toLowerCase().includes(q) ||
        rec.personnel_id.toLowerCase().includes(q) ||
        (rec.employee_nik ?? '').toLowerCase().includes(q) ||
        rec.training_title.toLowerCase().includes(q) ||
        rec.competency_code.toLowerCase().includes(q) ||
        rec.id.toLowerCase().includes(q) ||
        (rec.document?.original_filename.toLowerCase().includes(q) ?? false)
      );
    });
  }, [records, employeeFilter, personnelStatusFilter, validityFilter, documentFilter, searchQuery, today]);

  const viewerRecord = useMemo(
    () => records.find((r) => r.id === viewerRecordId) ?? null,
    [records, viewerRecordId]
  );

  const unreadNotificationCount = notifications.filter((n) => !n.read).length;

  const inspectEmployee = (employeeId: string) => {
    setEmployeeFilter(employeeId);
    setPersonnelStatusFilter('all');
    setValidityFilter('all');
    setDocumentFilter('all');
    setActiveSection('training');
  };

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

  const handleUploadSubmit = async (payload: {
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
    try {
      const form = new FormData();
      form.append('file', payload.file);
      form.append('payload', JSON.stringify({
        recordId: payload.recordId,
        personnelId: payload.personnelId,
        newPerson: payload.newPerson,
        certification: payload.certification,
        completedDate: payload.completedDate,
        expiryDate: payload.expiryDate,
        category: payload.category,
        certificateNumber: payload.certificateNumber,
        issuingBody: payload.issuingBody,
        notes: payload.notes,
      }));
      await apiRequest('/api/documents/upload', { method: 'POST', body: form });
      await loadData();
      setUploadModalState({ isOpen: false, mode: 'upload', recordId: null });
      showToast(`Uploaded ${payload.file.name} to private storage.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Upload failed.', 'error');
    }
  };

  const handleViewDocument = async (record: TrainingRecord) => {
    if (!record.document) return;
    if (!canUserPerformAction(currentRole, 'view', record)) {
      showToast('Access denied: You can only view your own training documents.', 'error');
      return;
    }
    setViewerRecordId(record.id);
    try {
      await apiRequest(`/api/audit/view/${encodeURIComponent(record.document.id)}`, { method: 'POST' });
      await loadData();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not open the document.', 'error');
    }
  };

  const handleDownloadDocument = async (record: TrainingRecord) => {
    if (!record.document) return;
    if (!canUserPerformAction(currentRole, 'download', record)) {
      showToast('Access denied: You are not authorized to download this document.', 'error');
      return;
    }

    const doc = record.document;
    try {
      const response = await fetch(`/api/documents/${encodeURIComponent(doc.id)}/download`, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Document download failed.');
      const blob = await response.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = doc.original_filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      await loadData();
      showToast(`Downloaded ${doc.original_filename}`, 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Download failed.', 'error');
    }
  };

  const handleConfirmDelete = async (record: TrainingRecord) => {
    if (!record.document) return;
    if (!canUserPerformAction(currentRole, 'delete', record)) {
      showToast('Access denied: Your role cannot delete certificate documents.', 'error');
      return;
    }

    const deletedDoc = record.document;
    try {
      await apiRequest(`/api/documents/${encodeURIComponent(deletedDoc.id)}`, { method: 'DELETE' });
      await loadData();
      setDeleteTargetRecord(null);
      if (viewerRecordId === record.id) setViewerRecordId(null);
      showToast(`Deleted ${deletedDoc.original_filename}.`, 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Delete failed.', 'error');
    }
  };

  const handleConfirmDeleteTraining = async (record: TrainingRecord) => {
    try {
      await apiRequest(`/api/training-records/${encodeURIComponent(record.id)}`, { method: 'DELETE' });
      await loadData();
      setDeleteTrainingTarget(null);
      if (viewerRecordId === record.id) setViewerRecordId(null);
      showToast(`Deleted training record ${record.id}.`, 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not delete the training record.', 'error');
    }
  };

  const handleAddUser = async (input: { username: string; name: string; password: string; role: UserRole }) => {
    await apiRequest('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    await loadUsers();
    showToast(`Added ${input.name} as ${input.username}.`, 'success');
  };

  if (authChecking) {
    return <div className="min-h-screen flex items-center justify-center bg-[#ECECEC] text-sm text-slate-600">Loading secure workspace…</div>;
  }
  if (!authenticated) {
    return <LoginView onLogin={handleLogin} error={authError} />;
  }

  return (
    <div className="min-h-screen flex bg-[#ECECEC] text-[#282F44]">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={(section) => {
          setActiveSection(section);
          if (section === 'users') {
            void loadUsers().catch((error) => showToast(error instanceof Error ? error.message : 'Could not load users.', 'error'));
          }
        }}
        currentRole={currentRole}
        userName={currentUser?.name || ''}
        isOpenMobile={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        missingCount={summary.documents.missing}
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
            <button type="button" onClick={handleLogout} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50" aria-label="Sign out">
              <LogOut className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Sign out</span>
            </button>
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

                <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-[#282F44]">Signed in · {currentUser?.name || 'User'}</span>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden">
                <div className="bg-white p-4 sm:p-5">
                  <p className="text-xs font-medium text-slate-500">Active Personnel</p>
                  <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
                    {activePersonnel.length}
                  </p>
                </div>
                <div className="bg-white p-4 sm:p-5">
                  <p className="text-xs font-medium text-slate-500">Total Trainings</p>
                  <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
                    {certificationCatalog.length}
                    <span className="text-xs font-normal text-slate-500">
                      {' '}
                      ({summary.total} records)
                    </span>
                  </p>
                </div>
                {[
                  { label: 'Document Attached', value: summary.documents.attached, color: 'text-emerald-700' },
                  { label: 'Document Missing', value: summary.documents.missing, color: 'text-red-700' },
                  { label: VALIDITY_LABELS.valid, value: summary.validity.valid, color: 'text-emerald-700' },
                  { label: `${VALIDITY_LABELS.expiring} (0–${EXPIRING_DAYS} Days)`, value: summary.validity.expiring, color: 'text-[#8A640B]' },
                  { label: VALIDITY_LABELS.expired, value: summary.validity.expired, color: 'text-red-700' },
                  { label: VALIDITY_LABELS.no_expiration, value: summary.validity.no_expiration, color: 'text-[#282F44]' },
                ].map((card) => (
                  <div key={card.label} className="bg-white p-4 sm:p-5">
                    <p className="text-xs font-medium text-slate-500">{card.label}</p>
                    <p className={`font-display text-2xl font-bold tabular-nums mt-1 ${card.color}`}>
                      {card.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <FilterTabs label="Filter by validity" tabs={VALIDITY_TABS} value={validityFilter} onChange={setValidityFilter} />
                  <FilterTabs label="Filter by document" tabs={DOCUMENT_TABS} value={documentFilter} onChange={setDocumentFilter} />
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <select
                    aria-label="Filter by personnel status"
                    value={personnelStatusFilter}
                    onChange={(e) => setPersonnelStatusFilter(e.target.value as 'all' | PersonnelStatus)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#282F44] focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
                  >
                    <option value="active">Active only</option>
                    <option value="inactive">Inactive only</option>
                    <option value="all">Active & inactive</option>
                  </select>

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
                      placeholder="Search course, employee, NIK, filename..."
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
                        <th className="py-3 px-4">Validity</th>
                        <th className="py-3 px-4">Document</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs">
                      {filteredRecords.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-12 px-4 text-center">
                            <p className="text-sm font-medium text-slate-700">
                              No training records match the selected filters
                            </p>
                            <p className="text-xs text-slate-500 mt-1">
                              Reset the search query or select different validity and document filters.
                            </p>
                          </td>
                        </tr>
                      ) : (
                        filteredRecords.map((rec) => {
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
                                  {rec.personnel_status === 'inactive' && <InactiveBadge />}
                                </p>
                                <p className="text-slate-500 mt-0.5">
                                  <span className="font-mono">{rec.personnel_id}</span> ·{' '}
                                  {rec.employee_nik && <>NIK <span className="font-mono">{rec.employee_nik}</span> · </>}
                                  {rec.department || 'No department'}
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
                                <ValidityBadge expiryDate={rec.expiry_date} />
                              </td>

                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <DocumentBadge record={rec} />
                              </td>

                              <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                {!doc ? (
                                  <div className="inline-flex items-center justify-end gap-1">
                                    {allowUpload ? (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenUploadModal('upload', rec.id)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E6AF2E] text-xs font-semibold text-[#282F44] hover:bg-[#F5D061] whitespace-nowrap"
                                      >
                                        <Upload className="h-3.5 w-3.5" />
                                        Upload Certificate
                                      </button>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-slate-400">
                                        <Lock className="h-3.5 w-3.5" /> Restricted
                                      </span>
                                    )}
                                    {currentRole === 'hr_admin' && (
                                      <button type="button" onClick={() => setDeleteTrainingTarget(rec)} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-red-700 hover:bg-red-50" title="Delete training record" aria-label={`Delete training record ${rec.id}`}>
                                        <Trash2 className="h-4 w-4" />
                                      </button>
                                    )}
                                  </div>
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
                                    {currentRole === 'hr_admin' && (
                                      <button type="button" onClick={() => setDeleteTrainingTarget(rec)} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-red-700 hover:bg-red-50" title="Delete training record and attached files" aria-label={`Delete training record ${rec.id}`}>
                                        <Trash2 className="h-4 w-4" />
                                        <span>Record</span>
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
              onInspectEmployee={inspectEmployee}
            />
          )}

          {activeSection === 'certifications' && (
            <CertificationCatalogView
              catalog={certificationCatalog}
              personnel={activePersonnel}
              records={records}
              currentRole={currentRole}
              onAddCertification={async (item) => {
                try {
                  const newItem = await apiRequest('/api/certifications', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item),
                  }) as CertificationCatalogItem;
                  await loadData();
                  showToast(`Added "${newItem.title}" to certification list.`, 'success');
                } catch (error) { showToast(error instanceof Error ? error.message : 'Could not save certification.', 'error'); }
              }}
              onDeleteCertification={async (item) => {
                try {
                  await apiRequest(`/api/certifications/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
                  await loadData();
                  showToast(`Deleted "${item.title}" and its linked records.`, 'success');
                } catch (error) { throw error instanceof Error ? error : new Error('Could not delete certification.'); }
              }}
              onAssignToPersonnel={async ({
                certification,
                personnelId,
                completedDate,
                expiryDate,
              }) => {
                const employee = personnelList.find((p) => p.id === personnelId);
                if (!employee) return;
                try {
                  await apiRequest('/api/training-records', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personnelId, certificationId: certification.id, completedDate, expiryDate }) });
                  await loadData();
                  setActiveSection('training');
                  showToast(`Assigned ${certification.title} to ${employee.name} (Valid until ${expiryDate ? formatDisplayDate(expiryDate) : 'Permanent'}).`, 'success');
                } catch (error) { showToast(error instanceof Error ? error.message : 'Could not assign training.', 'error'); }
              }}
            />
          )}

          {activeSection === 'participants' && (
            <TrainingParticipantsView
              catalog={certificationCatalog}
              records={activeRecords}
              personnel={activePersonnel}
              currentRole={currentRole}
              onViewDocument={handleViewDocument}
              onInspectEmployee={inspectEmployee}
              onAssignMissingTraining={async ({
                certification,
                personnelId,
                completedDate,
                expiryDate,
              }) => {
                const employee = personnelList.find((p) => p.id === personnelId);
                if (!employee) return;
                try {
                  await apiRequest('/api/training-records', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personnelId, certificationId: certification.id, completedDate, expiryDate }) });
                  await loadData();
                  showToast(`Enrolled ${employee.name} in ${certification.title}.`, 'success');
                } catch (error) { showToast(error instanceof Error ? error.message : 'Could not assign training.', 'error'); }
              }}
            />
          )}

          {activeSection === 'personnel' && (
            <PersonnelDirectoryView
              personnel={personnelList}
              records={records}
              catalog={certificationCatalog}
              currentRole={currentRole}
              onAddPersonnel={async (draft) => {
                const created = await apiRequest('/api/personnel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) }) as PersonnelMember;
                await loadData();
                showToast(`Added ${created.name} (${created.id}) to Personnel Directory.`, 'success');
              }}
              onUpdatePersonnel={async (personId, draft) => {
                const updated = await apiRequest(`/api/personnel/${encodeURIComponent(personId)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) }) as PersonnelMember;
                await loadData();
                showToast(`Updated ${updated.name} (${updated.id}).`, 'success');
              }}
              onDeletePersonnel={async (personId) => {
                try {
                  await apiRequest(`/api/personnel/${encodeURIComponent(personId)}`, { method: 'DELETE' });
                  await loadData();
                  showToast(`Deleted personnel and related records (${personId}).`, 'info');
                } catch (error) {
                  showToast(error instanceof Error ? error.message : 'Could not delete personnel.', 'error');
                  throw error;
                }
              }}
              onInspectEmployeeRecords={inspectEmployee}
            />
          )}

          {activeSection === 'history' && <UploadHistoryView logs={auditLogs} />}

          {activeSection === 'policy' && (
            <StoragePolicyView
              policy={policy}
              currentRole={currentRole}
              onUpdatePolicy={async (next) => {
                try {
                  await apiRequest('/api/policy', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) });
                  setPolicy(next);
                  showToast(`Updated storage policy (Max size: ${next.maxFileSizeMb} MB).`, 'success');
                } catch (error) { showToast(error instanceof Error ? error.message : 'Could not save policy.', 'error'); }
              }}
            />
          )}

          {activeSection === 'users' && currentRole === 'hr_admin' && (
            <UserManagementView users={appUsers} onAddUser={handleAddUser} />
          )}

          {activeSection === 'import' && currentRole === 'hr_admin' && (
            <ExcelImportView onImported={async () => { await loadData(); showToast('Excel import completed.', 'success'); }} />
          )}

          {/* Stays mounted so a running upload and its report survive switching pages. */}
          {currentRole === 'hr_admin' && (
            <div className={activeSection === 'bulk' ? '' : 'hidden'}>
              <BulkUploadView onUploaded={loadData} />
            </div>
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

      {deleteTrainingTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="delete-training-title">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="delete-training-title" className="font-display text-base font-semibold text-slate-900">Delete training record?</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">This permanently deletes <strong>{deleteTrainingTarget.training_title}</strong> for {deleteTrainingTarget.employee_name} ({deleteTrainingTarget.id}) and all attached document versions from RustFS. Upload history is retained.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteTrainingTarget(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={() => void handleConfirmDeleteTraining(deleteTrainingTarget)} className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700">Delete training record</button>
            </div>
          </div>
        </div>
      )}

      <NotificationsDrawer
        isOpen={notificationsOpen}
        notifications={notifications}
        onClose={() => setNotificationsOpen(false)}
        onMarkAllRead={async () => {
          try {
            await apiRequest('/api/notifications/read-all', { method: 'POST' });
            setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
          } catch (error) { showToast(error instanceof Error ? error.message : 'Could not update notifications.', 'error'); }
        }}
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
