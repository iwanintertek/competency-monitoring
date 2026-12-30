import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Infinity as InfinityIcon,
  Minus,
  Search,
} from 'lucide-react';
import {
  CertificationCatalogItem,
  PersonnelMember,
  PersonnelStatus,
  TrainingRecord,
  UserRole,
} from '../types/training';
import { SELF_EMPLOYEE_ID } from '../../shared/permissions.js';
import {
  DOCUMENT_LABELS,
  EXPIRING_DAYS,
  getDocumentStatus,
  getToday,
  getValidityStatus,
  VALIDITY_LABELS,
} from '../../shared/certificate-status.js';
import { isActivePersonnel, PERSONNEL_STATUS_LABELS } from '../../shared/personnel.js';
import { DocumentBadge, InactiveBadge, ValidityBadge } from './StatusBadges';
import {
  canUserPerformAction,
  formatValidityDuration,
  getValidUntilDetail,
} from '../utils/fileHelpers';

interface CompetencyMatrixViewProps {
  personnel: PersonnelMember[];
  catalog: CertificationCatalogItem[];
  records: TrainingRecord[];
  currentRole: UserRole;
  onViewDocument: (record: TrainingRecord) => void;
  onUploadForRecord: (recordId: string) => void;
  onUploadNewCell: (personnelId: string, certificationId: string) => void;
  onInspectEmployee: (employeeId: string) => void;
}

type MatrixRowFilter = 'all' | 'gaps' | 'expiring' | 'expired' | 'missing';

interface MatrixColumn {
  id: string;
  competency_code: string;
  title: string;
  provider: string;
  validity_months: number | null;
  isCatalogItem: boolean;
}

const CELL_BACKGROUND = {
  valid: 'bg-emerald-50/35',
  no_expiration: 'bg-emerald-50/35',
  expiring: 'bg-[#F5D061]/25',
  expired: 'bg-red-50/50',
};

/** Counts towards coverage: a certificate file is attached and it has not expired. */
function isCovered(rec: TrainingRecord | undefined, today: string): boolean {
  return Boolean(rec?.document) && getValidityStatus(rec?.expiry_date, today) !== 'expired';
}

export function CompetencyMatrixView({
  personnel,
  catalog,
  records,
  currentRole,
  onViewDocument,
  onUploadForRecord,
  onUploadNewCell,
  onInspectEmployee,
}: CompetencyMatrixViewProps) {
  const today = getToday();
  const [searchQuery, setSearchQuery] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | PersonnelStatus>('active');
  const [rowFilter, setRowFilter] = useState<MatrixRowFilter>('all');

  const columns: MatrixColumn[] = useMemo(() => {
    const map = new Map<string, MatrixColumn>();
    for (const item of catalog) {
      map.set(item.competency_code, {
        id: item.id,
        competency_code: item.competency_code,
        title: item.title,
        provider: item.provider,
        validity_months: item.validity_months,
        isCatalogItem: true,
      });
    }
    for (const rec of records) {
      if (!map.has(rec.competency_code)) {
        map.set(rec.competency_code, {
          id: `CRT-${rec.competency_code}`,
          competency_code: rec.competency_code,
          title: rec.training_title,
          provider: rec.training_provider,
          validity_months: null,
          isCatalogItem: false,
        });
      }
    }
    return Array.from(map.values());
  }, [catalog, records]);

  const departments = useMemo(() => {
    const set = new Set(personnel.map((p) => p.department));
    return Array.from(set).sort();
  }, [personnel]);

  const recordLookup = useMemo(() => {
    const lookup = new Map<string, TrainingRecord>();
    for (const rec of records) {
      const key = `${rec.personnel_id}::${rec.competency_code}`;
      const existing = lookup.get(key);
      if (
        !existing ||
        new Date(rec.completed_date).getTime() > new Date(existing.completed_date).getTime()
      ) {
        lookup.set(key, rec);
      }
    }
    return lookup;
  }, [records]);

  const activePersonnel = useMemo(() => personnel.filter(isActivePersonnel), [personnel]);

  const matrixStats = useMemo(() => {
    const totalCells = activePersonnel.length * columns.length;
    const validity = { valid: 0, expiring: 0, expired: 0, no_expiration: 0 };
    const documents = { attached: 0, missing: 0 };
    let covered = 0;
    let notTaken = 0;

    for (const person of activePersonnel) {
      for (const col of columns) {
        const rec = recordLookup.get(`${person.id}::${col.competency_code}`);
        if (!rec) {
          notTaken += 1;
          continue;
        }
        validity[getValidityStatus(rec.expiry_date, today)] += 1;
        documents[getDocumentStatus(rec)] += 1;
        if (isCovered(rec, today)) covered += 1;
      }
    }

    const coveragePercent = totalCells > 0 ? Math.round((covered / totalCells) * 100) : 0;

    return { totalCells, validity, documents, covered, notTaken, coveragePercent };
  }, [activePersonnel, columns, recordLookup, today]);

  const filteredPersonnel = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return personnel.filter((person) => {
      if (statusFilter !== 'all' && isActivePersonnel(person) !== (statusFilter === 'active')) return false;
      if (departmentFilter !== 'all' && person.department !== departmentFilter) {
        return false;
      }
      if (q) {
        const matchesQuery =
          person.name.toLowerCase().includes(q) ||
          person.id.toLowerCase().includes(q) ||
          (person.nik ?? '').toLowerCase().includes(q) ||
          person.role.toLowerCase().includes(q) ||
          person.department.toLowerCase().includes(q);
        if (!matchesQuery) return false;
      }

      if (rowFilter !== 'all') {
        return columns.some((col) => {
          const rec = recordLookup.get(`${person.id}::${col.competency_code}`);
          if (rowFilter === 'gaps') return !isCovered(rec, today);
          if (!rec) return false;
          if (rowFilter === 'missing') return getDocumentStatus(rec) === 'missing';
          return getValidityStatus(rec.expiry_date, today) === rowFilter;
        });
      }

      return true;
    });
  }, [personnel, columns, recordLookup, searchQuery, departmentFilter, statusFilter, rowFilter, today]);

  const columnCoverage = useMemo(() => {
    return columns.map((col) => {
      let activeCount = 0;
      for (const person of filteredPersonnel) {
        const rec = recordLookup.get(`${person.id}::${col.competency_code}`);
        if (isCovered(rec, today)) activeCount += 1;
      }
      return activeCount;
    });
  }, [columns, filteredPersonnel, recordLookup, today]);

  const handleExportCsv = () => {
    const escapeCsv = (value: string) => `"${value.replace(/"/g, '""')}"`;
    // Excel drops leading zeros from plain digits in a CSV; a text formula keeps 070050 as is.
    const nikCell = (nik = '') => (/^\d+$/.test(nik) ? `="${nik}"` : nik);
    const headers = [
      'Employee ID',
      'NIK',
      'Personnel Name',
      'Role',
      'Department',
      'Status',
      ...columns.flatMap((c) => [
        `${c.competency_code} - ${c.title} (Validity)`,
        `${c.competency_code} - ${c.title} (Valid Until)`,
        `${c.competency_code} - ${c.title} (Document)`,
      ]),
    ];

    const rows = filteredPersonnel.map((person) => {
      const cells = columns.flatMap((col) => {
        const rec = recordLookup.get(`${person.id}::${col.competency_code}`);
        if (!rec) return ['Not Taken', '', ''];
        return [
          VALIDITY_LABELS[getValidityStatus(rec.expiry_date, today)],
          rec.expiry_date ? getValidUntilDetail(rec.expiry_date).dateLabel : '',
          DOCUMENT_LABELS[getDocumentStatus(rec)],
        ];
      });
      const status = PERSONNEL_STATUS_LABELS[isActivePersonnel(person) ? 'active' : 'inactive'];
      return [person.id, nikCell(person.nik), person.name, person.role, person.department, status, ...cells]
        .map(escapeCsv)
        .join(',');
    });

    const csvContent = [headers.map(escapeCsv).join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `competency-matrix-${today}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#282F44]">
            Competency Matrix
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Cross-reference every worker (Y-axis) against required certifications (X-axis) to spot
            gaps, expiring certificates, and overall coverage at a glance.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-[#282F44] hover:bg-[#F5D061]/30 transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-200 grid grid-cols-2 lg:grid-cols-5 gap-px overflow-hidden">
        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Personnel (Y-Axis)</p>
          <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
            {activePersonnel.length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Active workforce rows</p>
        </div>

        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Certifications (X-Axis)</p>
          <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
            {columns.length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Tracked competency columns</p>
        </div>

        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Active Matrix Coverage</p>
          <p className="font-display text-2xl font-bold tabular-nums text-emerald-700 mt-1">
            {matrixStats.coveragePercent}%
            <span className="text-xs font-normal text-slate-500 ml-1.5">
              ({matrixStats.covered}/{matrixStats.totalCells})
            </span>
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Attached and not expired</p>
        </div>

        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Validity</p>
          <p className="font-display text-2xl font-bold tabular-nums text-red-700 mt-1">
            {matrixStats.validity.expired}
            <span className="text-xs font-normal text-slate-500 ml-1.5">expired</span>
          </p>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            {matrixStats.validity.expiring} expiring · {matrixStats.validity.valid} valid ·{' '}
            {matrixStats.validity.no_expiration} no expiration
          </p>
        </div>

        <div className="bg-white col-span-2 lg:col-span-1 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Documents</p>
          <p className="font-display text-2xl font-bold tabular-nums text-red-700 mt-1">
            {matrixStats.documents.missing}
            <span className="text-xs font-normal text-slate-500 ml-1.5">missing</span>
          </p>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            {matrixStats.documents.attached} attached · {matrixStats.notTaken} not taken
          </p>
        </div>
      </div>

      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#E0E0E0] rounded-lg overflow-x-auto self-start xl:self-auto">
          {(
            [
              { id: 'all', label: 'All Personnel' },
              { id: 'gaps', label: 'Has Gap' },
              { id: 'expiring', label: VALIDITY_LABELS.expiring },
              { id: 'expired', label: VALIDITY_LABELS.expired },
              { id: 'missing', label: 'Missing Document' },
            ] as { id: MatrixRowFilter; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setRowFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                rowFilter === tab.id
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
            aria-label="Filter by personnel status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | PersonnelStatus)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#282F44] focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
          >
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
            <option value="all">Active & inactive</option>
          </select>

          <select
            aria-label="Filter by department"
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#282F44] focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
          >
            <option value="all">All Departments</option>
            {departments.map((dept) => (
              <option key={dept} value={dept}>
                {dept || 'No department'}
              </option>
            ))}
          </select>

          <div className="relative sm:w-72">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search worker name, ID, NIK, role..."
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-[#282F44] placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
          Valid
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 text-[#8A640B]" />
          Expiring (0–{EXPIRING_DAYS} days left)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <AlertCircle className="h-3.5 w-3.5 text-red-700" />
          Expired
        </span>
        <span className="inline-flex items-center gap-1.5">
          <InfinityIcon className="h-3.5 w-3.5 text-slate-600" />
          No Expiration
        </span>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <span>Attached: click to view</span>
        <span>Missing: click to upload</span>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Minus className="h-3.5 w-3.5 text-slate-400" />
          Not Taken (click to assign & upload)
        </span>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#282F44] text-white border-b border-[#1F2537] text-xs">
                <th className="sticky left-0 z-20 bg-[#282F44] py-3.5 px-4 min-w-[230px] border-r border-white/10 align-bottom">
                  <p className="font-display font-semibold text-white">Personnel Name</p>
                  <p className="text-[11px] font-normal text-[#F5D061] mt-0.5">
                    Y-Axis · Role & Readiness
                  </p>
                </th>

                {columns.map((col) => (
                  <th
                    key={col.competency_code}
                    className="py-3.5 px-3 min-w-[165px] max-w-[200px] border-r border-white/10 last:border-r-0 align-top"
                  >
                    <p className="font-mono text-[11px] font-semibold text-[#F5D061] whitespace-nowrap">
                      {col.competency_code}
                    </p>
                    <p className="font-medium text-white text-xs leading-snug mt-0.5 line-clamp-2">
                      {col.title}
                    </p>
                    <p className="text-[11px] font-normal text-slate-300 mt-1 whitespace-nowrap">
                      {col.validity_months
                        ? formatValidityDuration(col.validity_months)
                        : 'Custom validity'}
                    </p>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredPersonnel.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length + 1}
                    className="py-12 px-4 text-center text-slate-500"
                  >
                    <p className="text-sm font-medium text-[#282F44]">
                      No personnel match the selected matrix filter
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Try clearing the search query or switching back to All Personnel.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredPersonnel.map((person) => {
                  const rowActiveCount = columns.reduce((acc, col) => {
                    const rec = recordLookup.get(`${person.id}::${col.competency_code}`);
                    return isCovered(rec, today) ? acc + 1 : acc;
                  }, 0);

                  return (
                    <tr key={person.id} className="group hover:bg-[#ECECEC]/40 transition-colors">
                      <td className="sticky left-0 z-10 bg-white group-hover:bg-[#F5F5F5] py-3 px-4 border-r border-slate-200 align-middle">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => onInspectEmployee(person.id)}
                              className="font-semibold text-sm text-[#282F44] hover:text-[#8A640B] text-left truncate block"
                            >
                              {person.name}
                              {!isActivePersonnel(person) && <InactiveBadge />}
                            </button>
                            {person.nik && (
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                NIK <span className="font-mono">{person.nik}</span>
                              </p>
                            )}
                            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                              <span className="font-mono">{person.id}</span> · {person.department || 'No department'}
                            </p>
                          </div>
                          <span className="font-mono tabular-nums text-[11px] font-semibold text-[#282F44] shrink-0 pt-0.5">
                            {rowActiveCount}/{columns.length}
                          </span>
                        </div>
                      </td>

                      {columns.map((col) => {
                        const rec = recordLookup.get(`${person.id}::${col.competency_code}`);

                        if (!rec) {
                          const canCreateForPerson =
                            currentRole === 'hr_admin' ||
                            currentRole === 'supervisor' ||
                            (currentRole === 'employee_self' && person.id === SELF_EMPLOYEE_ID);

                          return (
                            <td
                              key={col.competency_code}
                              className="py-2.5 px-3 border-r border-slate-200 last:border-r-0 align-middle"
                            >
                              {canCreateForPerson && col.isCatalogItem ? (
                                <button
                                  type="button"
                                  onClick={() => onUploadNewCell(person.id, col.id)}
                                  className="w-full rounded-lg border border-dashed border-slate-200 px-2.5 py-2 text-left hover:border-[#282F44]/50 hover:bg-[#F5D061]/20 transition-colors group/cell"
                                >
                                  <span className="inline-flex items-center gap-1 text-slate-400 group-hover/cell:text-[#282F44] font-medium">
                                    <Minus className="h-3.5 w-3.5" />
                                    Not Taken
                                  </span>
                                  <span className="block text-[11px] text-slate-400 group-hover/cell:text-[#8A640B] mt-0.5">
                                    + Upload cert
                                  </span>
                                </button>
                              ) : (
                                <div className="px-2.5 py-2 text-slate-400">
                                  <span className="inline-flex items-center gap-1">
                                    <Minus className="h-3.5 w-3.5" />
                                    Not Taken
                                  </span>
                                </div>
                              )}
                            </td>
                          );
                        }

                        const validDetail = getValidUntilDetail(rec.expiry_date);
                        const hasDocument = rec.document !== null;
                        const allowed = canUserPerformAction(currentRole, hasDocument ? 'view' : 'upload', rec);

                        return (
                          <td
                            key={col.competency_code}
                            className={`py-2.5 px-3 border-r border-slate-200 last:border-r-0 align-middle ${
                              CELL_BACKGROUND[getValidityStatus(rec.expiry_date, today)]
                            }`}
                          >
                            <button
                              type="button"
                              disabled={!allowed}
                              onClick={() => (hasDocument ? onViewDocument(rec) : onUploadForRecord(rec.id))}
                              title={hasDocument ? 'View certificate' : 'Upload certificate'}
                              className="w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-[#F5D061]/35 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                            >
                              <ValidityBadge expiryDate={rec.expiry_date} />
                              {rec.expiry_date && (
                                <span className="block font-mono tabular-nums text-[11px] text-slate-600 mt-0.5">
                                  {validDetail.dateLabel}
                                </span>
                              )}
                              <span className="block text-[11px] mt-0.5">
                                <DocumentBadge record={rec} />
                              </span>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>

            {filteredPersonnel.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 text-xs font-medium text-[#282F44]">
                  <td className="sticky left-0 z-10 bg-slate-50 py-3 px-4 border-r border-slate-200">
                    Certification Coverage ({filteredPersonnel.length} personnel)
                  </td>
                  {columns.map((col, idx) => {
                    const held = columnCoverage[idx] ?? 0;
                    const pct =
                      filteredPersonnel.length > 0
                        ? Math.round((held / filteredPersonnel.length) * 100)
                        : 0;
                    return (
                      <td
                        key={col.competency_code}
                        className="py-3 px-3 border-r border-slate-200 last:border-r-0 font-mono tabular-nums"
                      >
                        <span className="font-semibold text-[#282F44]">
                          {held}/{filteredPersonnel.length}
                        </span>
                        <span className="text-slate-500 ml-1.5">({pct}%)</span>
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
