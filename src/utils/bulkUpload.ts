export type BulkItemStatus =
  | 'ready'
  | 'has_document'
  | 'file_missing'
  | 'record_missing'
  | 'duplicate'
  | 'invalid';

export interface BulkItem {
  row: number;
  fileName: string;
  employeeName: string;
  competencyCode: string;
  completedDate: string;
  recordId: string | null;
  matchedFile: string | null;
  status: BulkItemStatus;
  message: string;
}

export interface BulkPreview {
  items: BulkItem[];
  unlistedFiles: string[];
}

export type SavedResult = 'uploaded' | 'replaced' | 'unchanged';

export type UploadOutcome =
  | { state: 'saved'; result: SavedResult }
  | { state: 'failed'; message: string };

/** Manifest row number -> latest outcome. Rows that were never sent have no entry. */
export type OutcomeMap = ReadonlyMap<number, UploadOutcome>;

export const SAVED_LABELS: Record<SavedResult, string> = {
  uploaded: 'Uploaded',
  replaced: 'Replaced',
  unchanged: 'Already uploaded',
};

export const STATUS_LABELS: Record<BulkItemStatus, string> = {
  ready: 'Matched',
  has_document: 'Already has document',
  file_missing: 'File not found',
  record_missing: 'Record not found',
  duplicate: 'Duplicate',
  invalid: 'Invalid',
};

/** Thrown by an upload when continuing is pointless, e.g. the session expired. */
export class StopUploadError extends Error {}

export function getSelectedItems(items: BulkItem[], replaceExisting: boolean): BulkItem[] {
  return items.filter((item) => item.status === 'ready' || (replaceExisting && item.status === 'has_document'));
}

/** What a first run, a retry or a resumed run still has to send: everything that is not saved yet. */
export function getRemainingItems(items: BulkItem[], outcomes: OutcomeMap): BulkItem[] {
  return items.filter((item) => outcomes.get(item.row)?.state !== 'saved');
}

/** Uploads items a few at a time. One failure never stops the others; a StopUploadError stops the run. */
export async function runUploads({
  items,
  concurrency = 4,
  upload,
  onOutcome,
  shouldStop = () => false,
}: {
  items: BulkItem[];
  concurrency?: number;
  upload: (item: BulkItem) => Promise<SavedResult>;
  onOutcome: (item: BulkItem, outcome: UploadOutcome) => void;
  shouldStop?: () => boolean;
}): Promise<{ stopReason: string | null }> {
  let next = 0;
  let stopReason: string | null = null;

  const worker = async () => {
    while (next < items.length && stopReason === null && !shouldStop()) {
      const item = items[next++];
      try {
        onOutcome(item, { state: 'saved', result: await upload(item) });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Upload failed.';
        if (error instanceof StopUploadError) stopReason = message;
        onOutcome(item, { state: 'failed', message });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return { stopReason };
}

export function buildReportCsv(preview: BulkPreview, replaceExisting: boolean, outcomes: OutcomeMap): string {
  const escape = (value: string | number) => {
    const text = String(value);
    // A leading apostrophe keeps spreadsheet apps from running manifest text as a formula.
    return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  };
  const selected = new Set(getSelectedItems(preview.items, replaceExisting).map((item) => item.row));
  const describe = (item: BulkItem): [string, string] => {
    const outcome = outcomes.get(item.row);
    if (outcome?.state === 'saved') return [SAVED_LABELS[outcome.result], ''];
    if (outcome) return ['Failed', outcome.message];
    if (selected.has(item.row)) return ['Not uploaded', 'The upload was stopped before this file.'];
    if (item.status === 'has_document') return ['Skipped', item.message];
    return ['Failed', `${STATUS_LABELS[item.status]}: ${item.message}`];
  };
  const rows: (string | number)[][] = [
    ['Manifest Row', 'File Name', 'Employee Name', 'Competency Code', 'Completed Date', 'Training Record ID', 'Result', 'Detail'],
    ...preview.items.map((item) => [
      item.row, item.fileName, item.employeeName, item.competencyCode, item.completedDate, item.recordId ?? '', ...describe(item),
    ]),
    ...preview.unlistedFiles.map((name) => ['', name, '', '', '', '', 'Skipped', 'This file is not listed in the manifest.']),
  ];
  // The byte order mark makes Excel read the file as UTF-8.
  return `\uFEFF${rows.map((row) => row.map(escape).join(',')).join('\r\n')}`;
}
