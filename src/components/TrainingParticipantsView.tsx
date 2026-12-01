import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  Plus,
  Search,
  UserCheck,
  UserX,
} from 'lucide-react';
import {
  CertificationCatalogItem,
  PersonnelMember,
  TrainingRecord,
  UserRole,
} from '../types/training';
import {
  calculateValidUntilDate,
  canUserPerformAction,
  formatDisplayDate,
  getTrainingComplianceState,
  getValidUntilDetail,
} from '../utils/fileHelpers';

interface TrainingParticipantsViewProps {
  catalog: CertificationCatalogItem[];
  records: TrainingRecord[];
  personnel: PersonnelMember[];
  currentRole: UserRole;
  onViewDocument: (record: TrainingRecord) => void;
  onInspectEmployee: (employeeId: string) => void;
  onAssignMissingTraining: (payload: {
    certification: CertificationCatalogItem;
    personnelId: string;
    completedDate: string;
    expiryDate: string | null;
  }) => void;
}

interface TrainingOption {
  competency_code: string;
  title: string;
  provider: string;
  participantCount: number;
  missingCount: number;
  catalogItem?: CertificationCatalogItem;
}

const PERSON_ROW_THEMES = [
  {
    rowBg: 'bg-[#F5D061]/18',
    avatarBg: 'bg-[#282F44] text-[#F5D061]',
    listBg: 'bg-white/80',
  },
  {
    rowBg: 'bg-sky-50/75',
    avatarBg: 'bg-sky-800 text-white',
    listBg: 'bg-white/85',
  },
  {
    rowBg: 'bg-emerald-50/65',
    avatarBg: 'bg-emerald-800 text-white',
    listBg: 'bg-white/85',
  },
  {
    rowBg: 'bg-indigo-50/65',
    avatarBg: 'bg-indigo-800 text-white',
    listBg: 'bg-white/85',
  },
  {
    rowBg: 'bg-amber-50/75',
    avatarBg: 'bg-[#8A640B] text-white',
    listBg: 'bg-white/85',
  },
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function TrainingParticipantsView({
  catalog,
  records,
  personnel,
  currentRole,
  onViewDocument,
  onInspectEmployee,
  onAssignMissingTraining,
}: TrainingParticipantsViewProps) {
  const [selectedCodes, setSelectedCodes] = useState<string[]>([
    catalog[0]?.competency_code ?? 'HSE-K3-401',
  ]);
  const [matchMode, setMatchMode] = useState<'any' | 'all'>('any');
  const [panelTab, setPanelTab] = useState<'attended' | 'gap'>('attended');
  const [trainingQuery, setTrainingQuery] = useState('');
  const [personnelQuery, setPersonnelQuery] = useState('');

  const canAssign = currentRole === 'hr_admin' || currentRole === 'supervisor';

  const trainingOptions: TrainingOption[] = useMemo(() => {
    const map = new Map<string, TrainingOption>();

    for (const item of catalog) {
      map.set(item.competency_code, {
        competency_code: item.competency_code,
        title: item.title,
        provider: item.provider,
        participantCount: 0,
        missingCount: personnel.length,
        catalogItem: item,
      });
    }

    for (const rec of records) {
      if (!map.has(rec.competency_code)) {
        map.set(rec.competency_code, {
          competency_code: rec.competency_code,
          title: rec.training_title,
          provider: rec.training_provider,
          participantCount: 0,
          missingCount: personnel.length,
        });
      }
    }

    for (const [code, opt] of map.entries()) {
      const uniquePeople = new Set(
        records
          .filter((r) => r.competency_code === code)
          .map((r) => r.personnel_id)
      );
      opt.participantCount = uniquePeople.size;
      opt.missingCount = Math.max(0, personnel.length - uniquePeople.size);
    }

    return Array.from(map.values());
  }, [catalog, records, personnel.length]);

  const filteredTrainings = useMemo(() => {
    const q = trainingQuery.trim().toLowerCase();
    if (!q) return trainingOptions;
    return trainingOptions.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.competency_code.toLowerCase().includes(q) ||
        t.provider.toLowerCase().includes(q)
    );
  }, [trainingOptions, trainingQuery]);

  const toggleCode = (code: string) => {
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const { attendedAll, gapAll } = useMemo(() => {
    if (selectedCodes.length === 0) {
      return {
        attendedAll: [] as { person: PersonnelMember; matchedRecords: TrainingRecord[] }[],
        gapAll: [] as { person: PersonnelMember; missingTrainings: TrainingOption[] }[],
      };
    }

    const attendedList: { person: PersonnelMember; matchedRecords: TrainingRecord[] }[] = [];
    const gapList: { person: PersonnelMember; missingTrainings: TrainingOption[] }[] = [];

    for (const person of personnel) {
      const personRecords = records.filter(
        (r) =>
          r.personnel_id === person.id &&
          selectedCodes.includes(r.competency_code)
      );
      const matchedCodes = new Set(personRecords.map((r) => r.competency_code));

      const qualifiesAttended =
        matchMode === 'any'
          ? matchedCodes.size > 0
          : selectedCodes.every((code) => matchedCodes.has(code));

      if (qualifiesAttended) {
        attendedList.push({ person, matchedRecords: personRecords });
      } else {
        const missingCodes = selectedCodes.filter((code) => !matchedCodes.has(code));
        const missingTrainings = missingCodes
          .map((code) => trainingOptions.find((t) => t.competency_code === code))
          .filter((t): t is TrainingOption => Boolean(t));
        gapList.push({ person, missingTrainings });
      }
    }

    return { attendedAll: attendedList, gapAll: gapList };
  }, [personnel, records, selectedCodes, matchMode, trainingOptions]);

  const filteredAttended = useMemo(() => {
    const pq = personnelQuery.trim().toLowerCase();
    if (!pq) return attendedAll;
    return attendedAll.filter(
      ({ person }) =>
        person.name.toLowerCase().includes(pq) ||
        person.id.toLowerCase().includes(pq) ||
        person.department.toLowerCase().includes(pq) ||
        person.role.toLowerCase().includes(pq)
    );
  }, [attendedAll, personnelQuery]);

  const filteredGap = useMemo(() => {
    const pq = personnelQuery.trim().toLowerCase();
    if (!pq) return gapAll;
    return gapAll.filter(
      ({ person }) =>
        person.name.toLowerCase().includes(pq) ||
        person.id.toLowerCase().includes(pq) ||
        person.department.toLowerCase().includes(pq) ||
        person.role.toLowerCase().includes(pq)
    );
  }, [gapAll, personnelQuery]);

  const handleQuickAssign = (person: PersonnelMember, option: TrainingOption) => {
    const cert: CertificationCatalogItem = option.catalogItem ?? {
      id: `CRT-${option.competency_code}`,
      competency_code: option.competency_code,
      title: option.title,
      provider: option.provider,
      default_category: 'Training Certificate',
      validity_months: 36,
      created_at: new Date().toISOString(),
    };
    const completedIso = '2026-11-29T00:00:00Z';
    const expiryIso = calculateValidUntilDate(completedIso, cert.validity_months);
    onAssignMissingTraining({
      certification: cert,
      personnelId: person.id,
      completedDate: completedIso,
      expiryDate: expiryIso,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#282F44]">
          Training Participants & Coverage Gap
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Check trainings on the left to inspect how many personnel have completed them and
          identify who still needs training.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Total Personnel</p>
          <p className="font-display text-2xl font-bold tabular-nums text-slate-900 mt-1">
            {personnel.length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Active workforce</p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Total Trainings</p>
          <p className="font-display text-2xl font-bold tabular-nums text-slate-900 mt-1">
            {trainingOptions.length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            {selectedCodes.length} checked now
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Attended (Checked)</p>
          <p className="font-display text-2xl font-bold tabular-nums text-emerald-700 mt-1">
            {selectedCodes.length === 0 ? 0 : attendedAll.length}
            <span className="text-sm font-normal text-slate-400">
              {' '}
              / {personnel.length}
            </span>
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Personnel meeting selection</p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Not Yet Attended (Gap)</p>
          <p
            className={`font-display text-2xl font-bold tabular-nums mt-1 ${
              selectedCodes.length === 0
                ? 'text-slate-400'
                : gapAll.length > 0
                ? 'text-amber-700'
                : 'text-emerald-700'
            }`}
          >
            {selectedCodes.length === 0 ? 0 : gapAll.length}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Personnel lacking training</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section
          aria-label="Training checklist"
          className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Training Checklist ({selectedCodes.length} / {trainingOptions.length})
              </h2>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedCodes(trainingOptions.map((t) => t.competency_code))
                  }
                  className="font-medium text-[#282F44] hover:text-[#8A640B] whitespace-nowrap"
                >
                  Select All
                </button>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedCodes([])}
                  className="font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={trainingQuery}
                onChange={(e) => setTrainingQuery(e.target.value)}
                placeholder="Filter training list..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
              />
            </div>

            {selectedCodes.length > 1 && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-xs text-slate-500">Multi-selection mode:</span>
                <div className="flex items-center gap-1 p-0.5 bg-[#E0E0E0] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setMatchMode('any')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      matchMode === 'any'
                        ? 'bg-[#282F44] text-white shadow-xs'
                        : 'text-[#282F44]/75 hover:text-[#282F44]'
                    }`}
                  >
                    Any Selected
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatchMode('all')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      matchMode === 'all'
                        ? 'bg-[#282F44] text-white shadow-xs'
                        : 'text-[#282F44]/75 hover:text-[#282F44]'
                    }`}
                  >
                    All Selected
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="divide-y divide-slate-200 max-h-[600px] overflow-y-auto">
            {filteredTrainings.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No trainings match your filter.
              </div>
            ) : (
              filteredTrainings.map((item) => {
                const checked = selectedCodes.includes(item.competency_code);
                return (
                  <label
                    key={item.competency_code}
                    className={`flex items-start gap-3 p-4 cursor-pointer transition-colors ${
                      checked ? 'bg-[#F5D061]/20' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCode(item.competency_code)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#282F44] focus:ring-[#E6AF2E]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-medium text-slate-900 leading-snug">
                          {item.title}
                        </span>
                        <span className="font-mono text-xs tabular-nums text-slate-700 shrink-0">
                          {item.participantCount}/{personnel.length}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        <span className="font-mono">{item.competency_code}</span> ·{' '}
                        {item.provider}
                      </p>
                      <p className="text-xs mt-1 font-mono tabular-nums">
                        <span className="text-emerald-700">
                          {item.participantCount} attended
                        </span>
                        <span className="text-slate-300 mx-1.5" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={
                            item.missingCount > 0 ? 'text-amber-700' : 'text-slate-500'
                          }
                        >
                          {item.missingCount} missing
                        </span>
                      </p>
                    </div>
                  </label>
                );
              })
            )}
          </div>
        </section>

        <section
          aria-label="Matching personnel and gaps"
          className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-[#E0E0E0] rounded-lg self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setPanelTab('attended')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  panelTab === 'attended'
                    ? 'bg-[#282F44] text-white shadow-xs'
                    : 'text-[#282F44]/75 hover:text-[#282F44]'
                }`}
              >
                <UserCheck
                  className={`h-3.5 w-3.5 ${
                    panelTab === 'attended' ? 'text-[#F5D061]' : 'text-emerald-700'
                  }`}
                />
                Attended
                <span className="font-mono tabular-nums opacity-80">
                  ({selectedCodes.length === 0 ? 0 : attendedAll.length})
                </span>
              </button>

              <button
                type="button"
                onClick={() => setPanelTab('gap')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  panelTab === 'gap'
                    ? 'bg-[#282F44] text-white shadow-xs'
                    : 'text-[#282F44]/75 hover:text-[#282F44]'
                }`}
              >
                <UserX
                  className={`h-3.5 w-3.5 ${
                    panelTab === 'gap' ? 'text-[#F5D061]' : 'text-[#8A640B]'
                  }`}
                />
                Not Yet Attended
                <span className="font-mono tabular-nums opacity-80">
                  ({selectedCodes.length === 0 ? 0 : gapAll.length})
                </span>
              </button>
            </div>

            <div className="relative sm:w-60">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={personnelQuery}
                onChange={(e) => setPersonnelQuery(e.target.value)}
                placeholder="Search employee or dept..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#282F44] focus:outline-none focus:ring-2 focus:ring-[#E6AF2E]/35"
              />
            </div>
          </div>

          {selectedCodes.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm font-medium text-slate-800">No training selected</p>
              <p className="text-xs text-slate-500 mt-1">
                Tick one or more trainings on the checklist to view participating personnel and
                missing coverage gaps.
              </p>
            </div>
          ) : panelTab === 'attended' ? (
            filteredAttended.length === 0 ? (
              <div className="p-12 text-center">
                <p className="text-sm font-medium text-slate-800">
                  No matching attended personnel
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {matchMode === 'all' && selectedCodes.length > 1
                    ? 'No single employee has completed all selected trainings yet. Switch to "Any Selected" or check the Not Yet Attended tab.'
                    : 'No employees have completed the selected training yet.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {filteredAttended.map(({ person, matchedRecords }, idx) => {
                  const theme = PERSON_ROW_THEMES[idx % PERSON_ROW_THEMES.length];
                  return (
                    <div key={person.id} className={`p-4 sm:p-5 space-y-3 ${theme.rowBg}`}>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`h-9 w-9 rounded-lg flex items-center justify-center font-display text-xs font-bold shrink-0 ${theme.avatarBg}`}
                            aria-hidden="true"
                          >
                            {getInitials(person.name)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h3 className="font-display text-sm font-semibold text-[#282F44] truncate">
                                {person.name}
                              </h3>
                              <span className="font-mono text-xs text-slate-600 shrink-0">
                                {person.id}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 mt-0.5 truncate">
                              {person.role} · {person.department} · {person.location}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onInspectEmployee(person.id)}
                          className="text-xs font-medium text-[#282F44] hover:text-[#8A640B] underline decoration-[#E6AF2E] decoration-2 underline-offset-4 self-start sm:self-auto whitespace-nowrap shrink-0"
                        >
                          View all records
                        </button>
                      </div>

                      <div className={`rounded-lg px-3.5 py-1 divide-y divide-slate-200/75 ${theme.listBg}`}>
                        {matchedRecords.map((rec) => {
                          const compliance = getTrainingComplianceState(rec);
                          const validDetail = getValidUntilDetail(rec.expiry_date);
                          const allowView = canUserPerformAction(currentRole, 'view', rec);

                          return (
                            <div
                              key={rec.id}
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs py-2"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-[#282F44] truncate">
                                  {rec.training_title}
                                </p>
                                <p className="text-slate-500 font-mono tabular-nums mt-0.5">
                                  Completed {formatDisplayDate(rec.completed_date)} · Valid until{' '}
                                  <span
                                    className={
                                      validDetail.tone === 'expired'
                                        ? 'text-red-700 font-medium'
                                        : validDetail.tone === 'warning'
                                        ? 'text-[#8A640B] font-medium'
                                        : 'text-slate-700'
                                    }
                                  >
                                    {validDetail.dateLabel}
                                  </span>
                                </p>
                              </div>

                              <div className="flex items-center gap-3 shrink-0">
                                {compliance.tone === 'valid' && (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Verified
                                  </span>
                                )}
                                {compliance.tone === 'warning' && (
                                  <span className="inline-flex items-center gap-1 text-[#8A640B] font-medium">
                                    <Clock className="h-3.5 w-3.5" />
                                    {compliance.label}
                                  </span>
                                )}
                                {compliance.tone === 'missing' && (
                                  <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                                    <AlertCircle className="h-3.5 w-3.5" />
                                    {compliance.label}
                                  </span>
                                )}

                                {rec.document && allowView && (
                                  <button
                                    type="button"
                                    onClick={() => onViewDocument(rec)}
                                    className="inline-flex items-center gap-1 text-[#282F44] hover:text-[#8A640B] font-medium whitespace-nowrap"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                    Certificate
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : filteredGap.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm font-medium text-emerald-700">
                Full coverage achieved
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Every employee in the directory has attended the selected training(s).
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {filteredGap.map(({ person, missingTrainings }, idx) => {
                const theme = PERSON_ROW_THEMES[idx % PERSON_ROW_THEMES.length];
                return (
                  <div key={person.id} className={`p-4 sm:p-5 space-y-3 ${theme.rowBg}`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`h-9 w-9 rounded-lg flex items-center justify-center font-display text-xs font-bold shrink-0 ${theme.avatarBg}`}
                          aria-hidden="true"
                        >
                          {getInitials(person.name)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="font-display text-sm font-semibold text-[#282F44] truncate">
                              {person.name}
                            </h3>
                            <span className="font-mono text-xs text-slate-600 shrink-0">
                              {person.id}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 mt-0.5 truncate">
                            {person.role} · {person.department} · {person.location}
                          </p>
                        </div>
                      </div>

                      <span className="text-xs font-medium text-[#8A640B] font-mono tabular-nums shrink-0">
                        Missing {missingTrainings.length} checked training
                        {missingTrainings.length > 1 ? 's' : ''}
                      </span>
                    </div>

                    <div className={`rounded-lg px-3.5 py-1 divide-y divide-slate-200/75 ${theme.listBg}`}>
                      {missingTrainings.map((opt) => (
                        <div
                          key={opt.competency_code}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs py-2"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-[#282F44] truncate">
                              {opt.title}
                            </p>
                            <p className="text-slate-500 font-mono mt-0.5">
                              {opt.competency_code} · {opt.provider}
                            </p>
                          </div>

                          {canAssign && (
                            <button
                              type="button"
                              onClick={() => handleQuickAssign(person, opt)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#E6AF2E] text-xs font-semibold text-[#282F44] hover:bg-[#F5D061] shrink-0 self-start sm:self-auto whitespace-nowrap"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Enroll Personnel
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
