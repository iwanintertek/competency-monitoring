import { SupportedExtension, TrainingRecord, UserRole } from '../types/training';

export const EXTENSION_MIME_MAP: Record<SupportedExtension, string[]> = {
  PDF: ['application/pdf'],
  JPG: ['image/jpeg'],
  JPEG: ['image/jpeg'],
  PNG: ['image/png'],
  DOCX: [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
  ],
  XLSX: [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
  ],
};

export const ALL_SUPPORTED_EXTENSIONS: SupportedExtension[] = [
  'PDF',
  'JPG',
  'JPEG',
  'PNG',
  'DOCX',
  'XLSX',
];

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function formatDisplayDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDisplayDateTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function getExtensionFromFilename(filename: string): SupportedExtension | null {
  const parts = filename.split('.');
  if (parts.length < 2) return null;
  const ext = parts[parts.length - 1].toUpperCase();
  if (ALL_SUPPORTED_EXTENSIONS.includes(ext as SupportedExtension)) {
    return ext as SupportedExtension;
  }
  return null;
}

export function validateUploadFile(
  file: File,
  allowedExtensions: SupportedExtension[],
  maxSizeMb: number
): { valid: true; extension: SupportedExtension; mimeType: string } | { valid: false; error: string } {
  const extension = getExtensionFromFilename(file.name);
  if (!extension || !allowedExtensions.includes(extension)) {
    return {
      valid: false,
      error: `Unsupported format. Allowed formats: ${allowedExtensions.join(', ')}.`,
    };
  }

  const maxBytes = maxSizeMb * 1024 * 1024;
  if (file.size > maxBytes) {
    return {
      valid: false,
      error: `File size (${formatFileSize(file.size)}) exceeds the ${maxSizeMb} MB limit.`,
    };
  }

  if (file.size === 0) {
    return {
      valid: false,
      error: 'Selected file is empty (0 bytes).',
    };
  }

  const expectedMimes = EXTENSION_MIME_MAP[extension];
  const resolvedMime =
    file.type && expectedMimes.includes(file.type) ? file.type : expectedMimes[0];

  return {
    valid: true,
    extension,
    mimeType: resolvedMime,
  };
}

export function buildPrivateStoragePath(
  employeeId: string,
  trainingRecordId: string,
  originalFilename: string
): string {
  const ext = getExtensionFromFilename(originalFilename)?.toLowerCase() ?? 'bin';
  const uuid =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  const safeBase = originalFilename
    .replace(/\.[^/.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36) || 'document';

  return `/personnel/${employeeId}/training/${trainingRecordId}/${uuid}-${safeBase}.${ext}`;
}

export function getTrainingComplianceState(
  record: TrainingRecord
): { label: string; tone: 'valid' | 'warning' | 'missing' } {
  if (!record.document) {
    return { label: 'Missing Document', tone: 'missing' };
  }

  if (record.expiry_date) {
    const now = new Date('2026-11-29T00:00:00Z');
    const expiry = new Date(record.expiry_date);
    const diffDays = Math.ceil((expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) {
      return { label: 'Expired Certificate', tone: 'missing' };
    }
    if (diffDays <= 45) {
      return { label: `Expiring in ${diffDays}d`, tone: 'warning' };
    }
  }

  return { label: 'Verified', tone: 'valid' };
}

export function calculateValidUntilDate(
  completedDateIso: string,
  validityMonths: number | null
): string | null {
  if (validityMonths === null || validityMonths <= 0) return null;
  const base = new Date(completedDateIso);
  if (Number.isNaN(base.getTime())) return null;
  const result = new Date(base);
  result.setMonth(result.getMonth() + validityMonths);
  return result.toISOString();
}

export function formatValidityDuration(validityMonths: number | null): string {
  if (validityMonths === null || validityMonths <= 0) {
    return 'Permanent (No Expiration)';
  }
  if (validityMonths % 12 === 0) {
    const years = validityMonths / 12;
    return `${validityMonths} mos (${years} ${years === 1 ? 'year' : 'years'})`;
  }
  return `${validityMonths} ${validityMonths === 1 ? 'month' : 'months'}`;
}

export function getValidUntilDetail(expiryDate: string | null): {
  dateLabel: string;
  remainingLabel: string;
  tone: 'valid' | 'warning' | 'expired' | 'permanent';
} {
  if (!expiryDate) {
    return {
      dateLabel: 'No Expiration',
      remainingLabel: 'Permanent validity',
      tone: 'permanent',
    };
  }
  const now = new Date('2026-11-29T00:00:00Z');
  const expiry = new Date(expiryDate);
  const diffDays = Math.ceil((expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  const dateLabel = formatDisplayDate(expiryDate);

  if (diffDays < 0) {
    return {
      dateLabel,
      remainingLabel: `Expired ${Math.abs(diffDays)}d ago`,
      tone: 'expired',
    };
  }
  if (diffDays <= 45) {
    return {
      dateLabel,
      remainingLabel: `${diffDays}d remaining`,
      tone: 'warning',
    };
  }
  return {
    dateLabel,
    remainingLabel: `${diffDays}d remaining`,
    tone: 'valid',
  };
}

export const CURRENT_USER_BY_ROLE: Record<
  UserRole,
  { name: string; label: string; employeeId?: string; department?: string }
> = {
  hr_admin: {
    name: 'Rina Kusuma',
    label: 'HR & Training Admin',
  },
  supervisor: {
    name: 'Hendra Wijaya',
    label: 'Operations Supervisor',
    department: 'Field Operations',
  },
  employee_self: {
    name: 'Budi Santoso',
    label: 'Employee (Self)',
    employeeId: 'EMP-1042',
  },
  auditor: {
    name: 'Dian Pratiwi',
    label: 'Compliance Auditor',
  },
};

export function canUserPerformAction(
  role: UserRole,
  action: 'view' | 'download' | 'upload' | 'replace' | 'delete' | 'policy',
  record?: TrainingRecord
): boolean {
  if (action === 'policy') {
    return role === 'hr_admin';
  }

  if (role === 'hr_admin') {
    return true;
  }

  if (role === 'auditor') {
    return action === 'view' || action === 'download';
  }

  if (role === 'supervisor') {
    if (action === 'delete') return false;
    if (!record) return true;
    return record.department === CURRENT_USER_BY_ROLE.supervisor.department || action === 'view' || action === 'download';
  }

  if (role === 'employee_self') {
    const isOwn = record ? record.personnel_id === CURRENT_USER_BY_ROLE.employee_self.employeeId : false;
    if (!isOwn) return false;
    return action === 'view' || action === 'download' || action === 'upload';
  }

  return false;
}

export function generateSampleCertificateImageBlob(record: TrainingRecord): Promise<Blob | null> {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 840;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#1e3a8a';
    ctx.lineWidth = 10;
    ctx.strokeRect(32, 32, canvas.width - 64, canvas.height - 64);

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, canvas.width - 96, canvas.height - 96);

    ctx.fillStyle = '#1e3a8a';
    ctx.font = '600 22px sans-serif';
    ctx.fillText('COMPETENCY & TRAINING VERIFICATION CERTIFICATE', 90, 125);

    ctx.fillStyle = '#64748b';
    ctx.font = '500 18px monospace';
    ctx.fillText(
      `Certificate No: ${record.document?.certificate_number ?? record.competency_code}`,
      90,
      165
    );

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 44px sans-serif';
    ctx.fillText(record.employee_name, 90, 290);

    ctx.fillStyle = '#475569';
    ctx.font = '500 22px sans-serif';
    ctx.fillText(`${record.employee_role}  ·  ${record.department}  ·  ${record.personnel_id}`, 90, 335);

    ctx.fillStyle = '#334155';
    ctx.font = '400 22px sans-serif';
    ctx.fillText('Has successfully completed and demonstrated competency in:', 90, 420);

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 32px sans-serif';
    ctx.fillText(record.training_title, 90, 475);

    ctx.fillStyle = '#475569';
    ctx.font = '500 20px sans-serif';
    ctx.fillText(`Issued by: ${record.training_provider}`, 90, 535);
    ctx.fillText(`Competency Code: ${record.competency_code}`, 90, 570);

    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(90, 640, 1020, 2);

    ctx.fillStyle = '#334155';
    ctx.font = '500 18px monospace';
    ctx.fillText(`Completed: ${formatDisplayDate(record.completed_date)}`, 90, 695);
    ctx.fillText(
      `Expiry: ${record.expiry_date ? formatDisplayDate(record.expiry_date) : 'No Expiration'}`,
      440,
      695
    );
    ctx.fillText(`Record ID: ${record.id}`, 820, 695);

    ctx.fillStyle = '#64748b';
    ctx.font = '400 14px monospace';
    ctx.fillText(
      `Original File: ${record.document?.original_filename ?? 'certificate.pdf'}`,
      90,
      745
    );

    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}
