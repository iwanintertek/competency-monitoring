import { AlertCircle, CheckCircle2, Clock, FileCheck2, FileX2, Infinity as InfinityIcon } from 'lucide-react';
import {
  DOCUMENT_LABELS,
  getDaysRemaining,
  getDocumentStatus,
  getValidityStatus,
  VALIDITY_LABELS,
} from '../../shared/certificate-status.js';
import { TrainingRecord } from '../types/training';

const VALIDITY_STYLES = {
  valid: { icon: CheckCircle2, color: 'text-emerald-700' },
  expiring: { icon: Clock, color: 'text-[#8A640B]' },
  expired: { icon: AlertCircle, color: 'text-red-700' },
  no_expiration: { icon: InfinityIcon, color: 'text-slate-600' },
};

export function ValidityBadge({ expiryDate }: { expiryDate: string | null }) {
  const status = getValidityStatus(expiryDate);
  const { icon: Icon, color } = VALIDITY_STYLES[status];
  return (
    <span className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${color}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      {VALIDITY_LABELS[status]}
      {status === 'expiring' && ` (${getDaysRemaining(expiryDate)}d)`}
    </span>
  );
}

export function InactiveBadge() {
  return (
    <span className="ml-2 inline-block rounded bg-slate-200 px-1.5 py-0.5 align-middle text-[11px] font-medium text-slate-600">
      Inactive
    </span>
  );
}

export function DocumentBadge({ record }: { record: TrainingRecord }) {
  const status = getDocumentStatus(record);
  const Icon = status === 'attached' ? FileCheck2 : FileX2;
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${
        status === 'attached' ? 'text-emerald-700' : 'text-red-700'
      }`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      {DOCUMENT_LABELS[status]}
    </span>
  );
}
