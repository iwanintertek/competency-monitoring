import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { attachCertificate, buildManifestTemplate, matchManifest, parseManifest } from '../server/bulk-upload.js';
import {
  BulkItem,
  BulkPreview,
  buildReportCsv,
  getRemainingItems,
  getSelectedItems,
  runUploads,
  StopUploadError,
  UploadOutcome,
} from '../src/utils/bulkUpload';

const policy = { maxFileSizeMb: 1, allowedExtensions: ['PDF', 'JPG', 'JPEG', 'PNG', 'DOCX'] };
const record = (id: string, name: string, code = 'HSE-1', date = '2025-11-18T00:00:00Z', has_document = false) =>
  ({ id, employee_name: name, competency_code: code, completed_date: date, has_document });
const row = (n: number, fileName: string, employeeName: string, code = 'HSE-1', completed: unknown = '2025-11-18') =>
  ({ row: n, values: { fileName, employeeName, code, completed } });
const file = (name: string, size = 100) => ({ name, size });
const match = (rows: unknown[], files: unknown[], records: unknown[]) =>
  matchManifest({ rows, files, records, policy } as Parameters<typeof matchManifest>[0]) as BulkPreview;

// ---------- Manifest matching ----------

test('matches one file to one record and ignores case, spacing and Unicode form only', () => {
  const { items, unlistedFiles } = match(
    [row(2, 'José.PDF', ' budi  santoso ', 'hse-1', '18/11/2025')],
    [file('José.pdf'.normalize('NFD'))],
    [record('TRN-1', 'Budi Santoso')],
  );
  assert.equal(items[0].status, 'ready');
  assert.equal(items[0].recordId, 'TRN-1');
  assert.deepEqual(unlistedFiles, []);
});

test('never guesses: every near match is reported', () => {
  const { items, unlistedFiles } = match(
    [
      row(2, 'gone.pdf', 'Budi'),
      row(3, 'name.pdf', 'Budy'),
      row(4, 'code.pdf', 'Budi', 'HSE-2'),
      row(5, 'date.pdf', 'Budi', 'HSE-1', '2025-11-19'),
      row(6, 'bad-date.pdf', 'Budi', 'HSE-1', '31/02/2025'),
      row(7, 'empty.pdf', ''),
    ],
    ['name.pdf', 'code.pdf', 'date.pdf', 'bad-date.pdf', 'empty.pdf', 'extra.pdf'].map((name) => file(name)),
    [record('TRN-1', 'Budi')],
  );
  assert.deepEqual(items.map((item) => item.status), ['file_missing', 'record_missing', 'record_missing', 'record_missing', 'invalid', 'invalid']);
  assert.ok(items.every((item) => item.recordId === null));
  assert.deepEqual(unlistedFiles, ['extra.pdf']);
});

test('two people with the same name are ambiguous, not matched', () => {
  const { items } = match([row(2, 'a.pdf', 'Budi')], [file('a.pdf')], [record('TRN-1', 'Budi'), record('TRN-2', 'Budi')]);
  assert.equal(items[0].status, 'record_missing');
  assert.match(items[0].message, /TRN-1, TRN-2/);
});

test('reports duplicates in the manifest, in the selected files and for one record', () => {
  const { items } = match(
    [row(2, 'a.pdf', 'Budi'), row(3, 'A.pdf', 'Sari'), row(4, 'b.pdf', 'Budi'), row(5, 'c.pdf', 'Sari'), row(6, 'd.pdf', 'Sari')],
    [file('a.pdf'), file('b.pdf'), file('b.pdf'), file('c.pdf'), file('d.pdf')],
    [record('TRN-1', 'Budi'), record('TRN-2', 'Sari')],
  );
  assert.deepEqual(items.map((item) => item.status), Array(5).fill('duplicate'));
});

test('flags existing documents, and wrong types and sizes', () => {
  const { items } = match(
    [row(2, 'a.pdf', 'Budi'), row(3, 'b.docx', 'Sari'), row(4, 'c.png', 'Tono')],
    [file('a.pdf'), file('b.docx'), file('c.png', 2 * 1024 * 1024)],
    [record('TRN-1', 'Budi', 'HSE-1', '2025-11-18T00:00:00Z', true), record('TRN-2', 'Sari'), record('TRN-3', 'Tono')],
  );
  assert.deepEqual(items.map((item) => item.status), ['has_document', 'invalid', 'invalid']);
  assert.deepEqual(getSelectedItems(items, false), []);
  assert.equal(getSelectedItems(items, true).length, 1);
});

test('reads the manifest template and rejects a manifest with a missing column', async () => {
  const rows = await parseManifest(await buildManifestTemplate());
  assert.equal(match(rows, [file('contoh-sertifikat.pdf')], [record('TRN-1', 'Contoh Nama', 'HSE-K3-401')]).items[0].status, 'ready');

  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Sheet1').addRows([['File Name', 'Employee Name', 'Competency Code'], ['a.pdf', 'Budi', 'HSE-1']]);
  await assert.rejects(parseManifest(await workbook.xlsx.writeBuffer()), /Completed Date/);
});

// ---------- Repeating an upload on the server ----------

function createServer({ failCommit = false } = {}) {
  const documents: { id: string; active: boolean; key: string; data: Record<string, unknown> }[] = [];
  const audits: { action: string }[] = [];
  const objects = new Set<string>();
  let pending: (() => void)[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.startsWith('SELECT r.data')) {
      return { rows: params[0] === 'TRN-1' ? [{ data: { id: 'TRN-1', personnel_id: 'EMP-1' }, personnel_id: 'EMP-1', person: { name: 'Budi' }, certification: { title: 'K3', provider: 'Kemnaker' } }] : [] };
    }
    if (sql.startsWith('SELECT id,data FROM documents')) return { rows: documents.filter((doc) => doc.active) };
    if (sql.startsWith('SELECT id FROM documents')) return { rows: documents.filter((doc) => doc.id === params[0]) };
    if (sql.startsWith('SELECT id FROM training_records')) return { rows: [{ id: params[0] }] };
    if (sql === 'BEGIN' || sql === 'ROLLBACK') pending = [];
    else if (sql === 'COMMIT') {
      pending.forEach((apply) => apply());
      pending = [];
      if (failCommit) { failCommit = false; throw new Error('connection lost'); }
    } else if (sql.startsWith('UPDATE documents')) pending.push(() => { documents.find((doc) => doc.id === params[0])!.active = false; });
    else if (sql.startsWith('INSERT INTO documents')) pending.push(() => documents.push({ id: params[0] as string, key: params[2] as string, active: true, data: params[3] as Record<string, unknown> }));
    else if (sql.startsWith('INSERT INTO audit_entries')) pending.push(() => audits.push(params[2] as { action: string }));
    else throw new Error(`Unexpected query: ${sql}`);
    return { rows: [] };
  };
  const attach = (content: string, options: { replaceExisting?: boolean; fileName?: string; recordId?: string } = {}) =>
    attachCertificate({
      pool: { query, connect: async () => ({ query, release: () => {} }) },
      storage: { put: async (key: string) => { objects.add(key); }, remove: async (key: string) => { objects.delete(key); } },
      policy,
      makeAudit: ({ action }: { action: string }) => ({ id: 'AUD', timestamp: '', action }),
      actor: { name: 'Admin' },
      recordId: options.recordId ?? 'TRN-1',
      fileName: options.fileName ?? 'a.pdf',
      buffer: Buffer.from(content),
      replaceExisting: options.replaceExisting ?? false,
    });
  return { attach, documents, audits, objects };
}

test('sending the same file again changes nothing, with or without Replace existing', async () => {
  const server = createServer();
  assert.equal((await server.attach('%PDF-1')).result, 'uploaded');
  assert.equal((await server.attach('%PDF-1')).result, 'unchanged');
  assert.equal((await server.attach('%PDF-1', { replaceExisting: true })).result, 'unchanged');
  assert.deepEqual([server.documents.length, server.audits.length, server.objects.size], [1, 1, 1]);
});

test('retry after the response was lost finds the saved document', async () => {
  const server = createServer({ failCommit: true });
  await assert.rejects(server.attach('%PDF-1'), /connection lost/);
  assert.equal((await server.attach('%PDF-1')).result, 'unchanged');
  assert.equal(server.documents.length, 1);
  assert.ok(server.objects.has(server.documents[0].key), 'the stored file is still there');
});

test('a different file only replaces the document when asked to', async () => {
  const server = createServer();
  await server.attach('%PDF-1');
  await assert.rejects(server.attach('%PDF-2'), { code: 'has_document' });
  assert.equal((await server.attach('%PDF-2', { replaceExisting: true })).result, 'replaced');
  assert.deepEqual(server.documents.map((doc) => doc.active), [false, true]);
  assert.equal(server.documents[1].data.version, 2);
});

test('the server checks content, type, size and the record itself', async () => {
  const server = createServer();
  await assert.rejects(server.attach('<html>'), /not a valid PDF/);
  await assert.rejects(server.attach('%PDF-1', { fileName: 'a.png' }), /not a valid PNG/);
  await assert.rejects(server.attach('%PDF-1', { fileName: 'a.docx' }), /Unsupported/);
  await assert.rejects(server.attach(`%PDF-${'x'.repeat(1024 * 1024)}`), /1 MB/);
  await assert.rejects(server.attach('%PDF-1', { recordId: 'TRN-9' }), { code: 'record_missing' });
  assert.deepEqual([server.documents.length, server.objects.size], [0, 0]);
});

// ---------- Upload queue ----------

const queueItems = Array.from({ length: 1300 }, (_, i): BulkItem => ({
  row: i + 2, fileName: `${i}.pdf`, employeeName: 'Budi', competencyCode: 'HSE-1', completedDate: '2025-11-18',
  recordId: `TRN-${i}`, matchedFile: `${i}.pdf`, status: 'ready', message: '',
}));

test('1,300 files upload at most four at a time, and a retry sends only the failed ones', async () => {
  const outcomes = new Map<number, UploadOutcome>();
  const sent: number[] = [];
  let active = 0;
  let peak = 0;
  let failing = true;
  const run = () => runUploads({
    items: getRemainingItems(queueItems, outcomes),
    upload: async (item) => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setImmediate(resolve));
      active -= 1;
      sent.push(item.row);
      if (failing && item.row % 100 === 0) throw new Error('network');
      return 'uploaded';
    },
    onOutcome: (item, outcome) => outcomes.set(item.row, outcome),
  });

  await run();
  assert.equal(peak, 4);
  assert.equal(sent.length, 1300);
  assert.equal(getRemainingItems(queueItems, outcomes).length, 13);

  failing = false;
  sent.length = 0;
  await run();
  assert.equal(sent.length, 13);
  assert.ok(sent.every((n) => n % 100 === 0));
  assert.equal(getRemainingItems(queueItems, outcomes).length, 0);
});

test('an expired session stops the run and leaves the rest for a retry', async () => {
  const outcomes = new Map<number, UploadOutcome>();
  let calls = 0;
  const { stopReason } = await runUploads({
    items: queueItems,
    upload: async () => { calls += 1; throw new StopUploadError('expired'); },
    onOutcome: (item, outcome) => outcomes.set(item.row, outcome),
  });
  assert.equal(stopReason, 'expired');
  assert.ok(calls <= 4);
  assert.equal(getRemainingItems(queueItems, outcomes).length, 1300);
});

test('the report lists every row and neutralises formulas', () => {
  const base = queueItems[0];
  const items: BulkItem[] = [base, { ...base, row: 3 }, { ...base, row: 4, status: 'file_missing', message: 'No file', employeeName: '=1+1' }, { ...base, row: 5, status: 'has_document' }];
  const csv = buildReportCsv({ items, unlistedFiles: ['x.pdf'] }, false, new Map<number, UploadOutcome>([[2, { state: 'saved', result: 'uploaded' }], [3, { state: 'failed', message: 'network' }]]));
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 6);
  assert.match(lines[1], /"Uploaded"/);
  assert.match(lines[2], /"Failed","network"/);
  assert.match(lines[3], /"'=1\+1".*"Failed","File not found: No file"/);
  assert.match(lines[4], /"Skipped"/);
  assert.match(lines[5], /"x.pdf".*"Skipped"/);
});
