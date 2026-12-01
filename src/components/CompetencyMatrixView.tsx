import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Minus,
  Search,
  Upload,
} from 'lucide-react';
import {
  CertificationCatalogItem,
  PersonnelMember,
  TrainingRecord,
  UserRole,
} from '../types/training';
import {
  canUserPerformAction,
  formatValidityDuration,
  getTrainingComplianceState,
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

type MatrixRowFilter = 'all' | 'gaps' | 'expiring';

interface MatrixColumn {
  id: string;
  competency_code: string;
  title: string;
  provider: string;
  validity_months: number | null;
  isCatalogItem: boolean;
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
  const [searchQuery, setSearchQuery] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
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

  const matrixStats = useMemo(() => {
    const totalCells = personnel.length * columns.length;
    let verified = 0;
    let expiring = 0;
    let missingFileOrExpired = 0;
    let notTaken = 0;

    for (const person of personnel) {
      for (const col of columns) {
        const rec = recordLookup.get(`${person.id}::${col.competency_code}`);
        if (!rec) {
          notTaken += 1;
          continue;
        }
        const compliance = getTrainingComplianceState(rec);
        if (compliance.tone === 'valid') verified += 1;
        else if (compliance.tone === 'warning') expiring += 1;
        else missingFileOrExpired += 1;
      }
    }

    const coveragePercent =
      totalCells > 0 ? Math.round(((verified + expiring) / totalCells) * 100) : 0;

    return {
      totalCells,
      verified,
      expiring,
      missingFileOrExpired,
      notTaken,
      coveragePercent,
    };
  }, [personnel, columns, recordLookup]);

  const filteredPersonnel = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return personnel.filter((person) => {
      if (departmentFilter !== 'all' && person.department !== departmentFilter) {
        return false;
      }
      if (q) {
        const matchesQuery =
          person.name.toLowerCase().includes(q) ||
          person.id.toLowerCase().includes(q) ||
          person.role.toLowerCase().includes(q) ||
          person.department.toLowerCase().includes(q);
        if (!matchesQuery) return false;
      }

      if (rowFilter === 'gaps') {
        return columns.some((col) => {
          const rec = recordLookup.get(`${person.id}::${col.competency_code}`);
          if (!rec) return true;
          return getTrainingComplianceState(rec).tone === 'missing';
        });
      }

      if (rowFilter === 'expiring') {
        return columns.some((col) => {
          const rec = recordLookup.get(`${person.id}::${col.competency_code}`);
          if (!rec) return false;
          return getTrainingComplianceState(rec).tone === 'warning';
        });
      }

      return true;
    });
  }, [personnel, columns, recordLookup, searchQuery, departmentFilter, rowFilter]);

  const columnCoverage = useMemo(() => {
    return columns.map((col) => {
      let activeCount = 0;
      for (const person of filteredPersonnel) {
        const rec = recordLookup.get(`${person.id}::${col.competency_code}`);
        if (rec && rec.document) {
          const state = getTrainingComplianceState(rec);
          if (state.tone === 'valid' || state.tone === 'warning') {
            activeCount += 1;
          }
        }
      }
      return activeCount;
    });
  }, [columns, filteredPersonnel, recordLookup]);

  const handleExportCsv = () => {
    const escapeCsv = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const headers = [
      'Employee ID',
      'Personnel Name',
      'Role',
      'Department',
      ...columns.map((c) => `${c.competency_code} - ${c.title}`),
    ];

    const rows = filteredPersonnel.map((person) => {
      const cells = columns.map((col) => {
        const rec = recordLookup.get(`${person.id}::${col.competency_code}`);
        if (!rec) return 'Not Taken';
        const state = getTrainingComplianceState(rec);
        const validDetail = getValidUntilDetail(rec.expiry_date);
        if (!rec.document) return 'Missing Document';
        return `${state.label} (${validDetail.dateLabel})`;
      });
      return [person.id, person.name, person.role, person.department, ...cells]
        .map(escapeCsv)
        .join(',');
    });

    const csvContent = [headers.map(escapeCsv).join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'competency-matrix-2026-11-29.csv';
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

      <div className="rounded-xl border border-slate-200 bg-white grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Personnel (Y-Axis)</p>
          <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
            {personnel.length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Active workforce rows</p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Certifications (X-Axis)</p>
          <p className="font-display text-2xl font-bold tabular-nums text-[#282F44] mt-1">
            {columns.length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Tracked competency columns</p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Active Matrix Coverage</p>
          <p className="font-display text-2xl font-bold tabular-nums text-emerald-700 mt-1">
            {matrixStats.coveragePercent}%
            <span className="text-xs font-normal text-slate-500 ml-1.5">
              ({matrixStats.verified + matrixStats.expiring}/{matrixStats.totalCells})
            </span>
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Verified + active certifications</p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Gaps & Expiring</p>
          <p className="font-display text-2xl font-bold tabular-nums text-[#8A640B] mt-1">
            {matrixStats.expiring + matrixStats.missingFileOrExpired + matrixStats.notTaken}
          </p>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            {matrixStats.expiring} exp · {matrixStats.missingFileOrExpired} missing ·{' '}
            {matrixStats.notTaken} not taken
          </p>
        </div>
      </div>

      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#E0E0E0] rounded-lg overflow-x-auto self-start xl:self-auto">
          {(
            [
              { id: 'all', label: 'All Personnel' },
              { id: 'gaps', label: 'Has Missing / Gap' },
              { id: 'expiring', label: 'Expiring Soon' },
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
            aria-label="Filter by department"
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#282F44] focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
          >
            <option value="all">All Departments</option>
            {departments.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>

          <div className="relative sm:w-72">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search worker name, ID, role..."
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-[#282F44] placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
          Verified & Active (click to view)
        </span>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 text-[#8A640B]" />
          Expiring within 45d
        </span>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <span className="inline-flex items-center gap-1.5">
          <AlertCircle className="h-3.5 w-3.5 text-red-700" />
          Missing Document / Expired (click to upload)
        </span>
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
                    if (!rec || !rec.document) return acc;
                    const state = getTrainingComplianceState(rec);
                    return state.tone === 'valid' || state.tone === 'warning' ? acc + 1 : acc;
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
                            </button>
                            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                              <span className="font-mono">{person.id}</span> · {person.department}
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
                            (currentRole === 'employee_self' && person.id === 'EMP-1042');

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

                        const compliance = getTrainingComplianceState(rec);
                        const validDetail = getValidUntilDetail(rec.expiry_date);
                        const allowView = canUserPerformAction(currentRole, 'view', rec);
                        const allowUpload = canUserPerformAction(
                          currentRole,
                          rec.document ? 'replace' : 'upload',
                          rec
                        );

                        if (!rec.document) {
                          return (
                            <td
                              key={col.competency_code}
                              className="py-2.5 px-3 border-r border-slate-200 last:border-r-0 align-middle bg-red-50/40"
                            >
                              {allowUpload ? (
                                <button
                                  type="button"
                                  onClick={() => onUploadForRecord(rec.id)}
                                  className="w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-[#F5D061]/35 transition-colors"
                                >
                                  <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                                    <Upload className="h-3.5 w-3.5 shrink-0" />
                                    No File
                                  </span>
                                  <span className="block text-[11px] text-slate-600 mt-0.5">
                                    Click to upload
                                  </span>
                                </button>
                              ) : (
                                <div className="px-2.5 py-1.5">
                                  <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                    No File
                                  </span>
                                </div>
                              )}
                            </td>
                          );
                        }

                        if (compliance.tone === 'missing') {
                          return (
                            <td
                              key={col.competency_code}
                              className="py-2.5 px-3 border-r border-slate-200 last:border-r-0 align-middle bg-red-50/50"
                            >
                              <button
                                type="button"
                                disabled={!allowView}
                                onClick={() => allowView && onViewDocument(rec)}
                                className="w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-red-100/60 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                              >
                                <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                  Expired
                                </span>
                                <span className="block font-mono tabular-nums text-[11px] text-red-700 mt-0.5">
                                  {validDetail.dateLabel}
                                </span>
                              </button>
                            </td>
                          );
                        }

                        if (compliance.tone === 'warning') {
                          return (
                            <td
                              key={col.competency_code}
                              className="py-2.5 px-3 border-r border-slate-200 last:border-r-0 align-middle bg-[#F5D061]/25"
                            >
                              <button
                                type="button"
                                disabled={!allowView}
                                onClick={() => allowView && onViewDocument(rec)}
                                className="w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-[#F5D061]/45 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                              >
                                <span className="inline-flex items-center gap-1 text-[#8A640B] font-semibold">
                                  <Clock className="h-3.5 w-3.5 shrink-0" />
                                  {compliance.label}
                                </span>
                                <span className="block font-mono tabular-nums text-[11px] text-[#282F44] mt-0.5">
                                  {validDetail.dateLabel}
                                </span>
                              </button>
                            </td>
                          );
                        }

                        return (
                          <td
                            key={col.competency_code}
                            className="py-2.5 px-3 border-r border-slate-200 last:border-r-0 align-middle bg-emerald-50/35"
                          >
                            <button
                              type="button"
                              disabled={!allowView}
                              onClick={() => allowView && onViewDocument(rec)}
                              className="w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-emerald-100/50 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                            >
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                Valid
                              </span>
                              <span className="block font-mono tabular-nums text-[11px] text-slate-600 mt-0.5">
                                {validDetail.dateLabel}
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
