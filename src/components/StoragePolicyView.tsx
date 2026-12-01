import { Lock, Shield } from 'lucide-react';
import { StoragePolicyConfig, SupportedExtension, UserRole } from '../types/training';
import { ALL_SUPPORTED_EXTENSIONS, canUserPerformAction } from '../utils/fileHelpers';

interface StoragePolicyViewProps {
  policy: StoragePolicyConfig;
  currentRole: UserRole;
  onUpdatePolicy: (next: StoragePolicyConfig) => void;
}

const SIZE_PRESETS = [5, 10, 20, 25, 50];

export function StoragePolicyView({
  policy,
  currentRole,
  onUpdatePolicy,
}: StoragePolicyViewProps) {
  const canEdit = canUserPerformAction(currentRole, 'policy');

  const toggleExtension = (ext: SupportedExtension) => {
    if (!canEdit) return;
    const exists = policy.allowedExtensions.includes(ext);
    if (exists && policy.allowedExtensions.length === 1) return;
    const next = exists
      ? policy.allowedExtensions.filter((e) => e !== ext)
      : [...policy.allowedExtensions, ext];
    onUpdatePolicy({ ...policy, allowedExtensions: next });
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-xl font-semibold text-[#282F44]">
          Document Storage & Access Policy
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Configure upload size constraints, allowed certificate formats, and review role permissions.
        </p>
      </div>

      {!canEdit && (
        <div className="flex items-center gap-2.5 rounded-lg border border-[#E6AF2E] bg-[#F5D061]/20 px-4 py-3 text-xs text-[#282F44]">
          <Lock className="h-4 w-4 text-[#8A640B] shrink-0" />
          <span>
            Policy settings are read-only for your current role. Switch to{' '}
            <strong>HR & Training Admin</strong> in the top toolbar to modify upload limits.
          </span>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-200">
        <div className="p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#282F44]">
                Maximum Upload File Size
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Default limit is 10 MB. Applied immediately to Upload & Replace validation.
              </p>
            </div>
            <span className="font-mono text-sm font-semibold text-[#282F44] tabular-nums">
              {policy.maxFileSizeMb} MB
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {SIZE_PRESETS.map((mb) => (
              <button
                key={mb}
                type="button"
                disabled={!canEdit}
                onClick={() => onUpdatePolicy({ ...policy, maxFileSizeMb: mb })}
                className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium border transition-colors ${
                  policy.maxFileSizeMb === mb
                    ? 'border-[#282F44] bg-[#E6AF2E] text-[#282F44] font-semibold'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-[#ECECEC]'
                } disabled:opacity-60 disabled:cursor-not-allowed`}
              >
                {mb} MB
              </button>
            ))}

            <div className="flex items-center gap-2 ml-auto">
              <label htmlFor="custom-max-mb" className="text-xs text-slate-500">
                Custom (MB):
              </label>
              <input
                id="custom-max-mb"
                type="number"
                min={1}
                max={100}
                disabled={!canEdit}
                value={policy.maxFileSizeMb}
                onChange={(e) => {
                  const val = Math.max(1, Math.min(100, Number(e.target.value) || 10));
                  onUpdatePolicy({ ...policy, maxFileSizeMb: val });
                }}
                className="w-20 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#282F44] focus:border-[#282F44] focus:outline-none disabled:bg-[#ECECEC]"
              />
            </div>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#282F44]">
              Allowed Document Formats
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Supported certificate, attendance, and competency evidence formats.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {ALL_SUPPORTED_EXTENSIONS.map((ext) => {
              const active = policy.allowedExtensions.includes(ext);
              return (
                <button
                  key={ext}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleExtension(ext)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium border transition-colors ${
                    active
                      ? 'border-[#282F44] bg-[#282F44] text-[#F5D061]'
                      : 'border-slate-200 bg-white text-slate-400 hover:text-slate-600'
                  } disabled:opacity-60 disabled:cursor-not-allowed`}
                >
                  .{ext.toLowerCase()}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-6 space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Private Directory Structure Convention
          </h2>
          <p className="text-xs text-slate-500">
            Every uploaded document receives a unique identifier while preserving the original
            filename in metadata. Files are never exposed publicly.
          </p>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 font-mono text-xs text-slate-800 break-all">
            {policy.privatePathTemplate}
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-slate-500" />
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Role-Based Document Permissions
            </h2>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-medium">
                  <th className="py-2 pr-4">Role</th>
                  <th className="py-2 px-3">View</th>
                  <th className="py-2 px-3">Download</th>
                  <th className="py-2 px-3">Upload</th>
                  <th className="py-2 px-3">Replace</th>
                  <th className="py-2 pl-3">Delete</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                <tr>
                  <td className="py-2.5 pr-4 font-medium text-slate-900">
                    HR & Training Admin
                  </td>
                  <td className="py-2.5 px-3 text-emerald-700">All</td>
                  <td className="py-2.5 px-3 text-emerald-700">All</td>
                  <td className="py-2.5 px-3 text-emerald-700">All</td>
                  <td className="py-2.5 px-3 text-emerald-700">All</td>
                  <td className="py-2.5 pl-3 text-emerald-700">All</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-medium text-slate-900">
                    Operations Supervisor
                  </td>
                  <td className="py-2.5 px-3 text-emerald-700">All</td>
                  <td className="py-2.5 px-3 text-emerald-700">All</td>
                  <td className="py-2.5 px-3 text-slate-700">Team only</td>
                  <td className="py-2.5 px-3 text-slate-700">Team only</td>
                  <td className="py-2.5 pl-3 text-slate-400">Restricted</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-medium text-slate-900">
                    Employee (Self)
                  </td>
                  <td className="py-2.5 px-3 text-slate-700">Own only</td>
                  <td className="py-2.5 px-3 text-slate-700">Own only</td>
                  <td className="py-2.5 px-3 text-slate-700">Own missing</td>
                  <td className="py-2.5 px-3 text-slate-400">Restricted</td>
                  <td className="py-2.5 pl-3 text-slate-400">Restricted</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-medium text-slate-900">
                    Compliance Auditor
                  </td>
                  <td className="py-2.5 px-3 text-emerald-700">All</td>
                  <td className="py-2.5 px-3 text-emerald-700">All</td>
                  <td className="py-2.5 px-3 text-slate-400">Restricted</td>
                  <td className="py-2.5 px-3 text-slate-400">Restricted</td>
                  <td className="py-2.5 pl-3 text-slate-400">Restricted</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
