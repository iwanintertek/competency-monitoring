import crypto from 'node:crypto';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { toCalendarDate } from '../shared/certificate-status.js';
import { readSheet, str, toIsoDate } from './excel-import.js';

const MANIFEST_COLUMNS = {
  fileName: ['filename', 'file', 'namafile', 'namaberkas'],
  employeeName: ['employeename', 'name', 'nama', 'namakaryawan'],
  code: ['competencycode', 'code', 'kode', 'kodekompetensi'],
  completed: ['completeddate', 'completed', 'tanggalselesai', 'tanggalpelatihan', 'tanggal'],
};
const COLUMN_TITLES = { fileName: 'File Name', employeeName: 'Employee Name', code: 'Competency Code', completed: 'Completed Date' };

export const BULK_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png'];
const MIME_BY_EXTENSION = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

// Only Unicode form (macOS folders use decomposed accents), letter case and spacing are ignored; anything else must match exactly.
const textKey = (value) => String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const extensionOf = (fileName) => path.extname(fileName).slice(1).toLowerCase();

/** An expected problem that is reported to the admin as is. */
export class UploadError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Reads the first sheet that has all four manifest columns. */
export async function parseManifest(buffer) {
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(buffer); }
  catch { throw new UploadError(400, 'invalid_manifest', 'The manifest could not be read as an Excel workbook.'); }
  let missing = Object.keys(MANIFEST_COLUMNS);
  for (const worksheet of workbook.worksheets) {
    const { rows, columns } = readSheet(worksheet, MANIFEST_COLUMNS);
    const absent = Object.keys(MANIFEST_COLUMNS).filter((field) => !columns.includes(field));
    if (!absent.length) {
      if (!rows.length) throw new UploadError(400, 'invalid_manifest', 'The manifest has no rows.');
      return rows;
    }
    if (absent.length < missing.length) missing = absent;
  }
  throw new UploadError(400, 'invalid_manifest', `The manifest is missing column(s): ${missing.map((field) => COLUMN_TITLES[field]).join(', ')}.`);
}

/** Returns a problem description, or null when the name and size are acceptable. */
export function checkFile(fileName, size, policy) {
  const extension = extensionOf(fileName);
  if (!BULK_EXTENSIONS.includes(extension)) return 'Unsupported file format. Use PDF, JPG, JPEG or PNG.';
  if (!policy.allowedExtensions.includes(extension.toUpperCase())) return `${extension.toUpperCase()} files are disabled by the storage policy.`;
  if (!size) return 'The file is empty.';
  if (size > policy.maxFileSizeMb * 1024 * 1024) return `The file exceeds the ${policy.maxFileSizeMb} MB limit.`;
  return null;
}

/** Detects the real type from the file's first bytes. */
export function detectMimeType(buffer) {
  if (buffer.subarray(0, 1024).includes('%PDF-')) return 'application/pdf';
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (groups.has(key)) groups.get(key).push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/**
 * Matches manifest rows to selected files and existing training records. Never guesses: anything that is not
 * exactly one file and exactly one record is reported instead.
 * `files` is [{ name, size }]; `records` is [{ id, employee_name, competency_code, completed_date, has_document }].
 * Item statuses: ready, has_document, file_missing, record_missing, duplicate, invalid.
 */
export function matchManifest({ rows, files, records, policy }) {
  const filesByName = groupBy(files, (file) => textKey(file.name));
  const rowsByFile = groupBy(rows, ({ values }) => textKey(str(values.fileName)));
  const recordKey = (name, code, completed) => `${textKey(name)}|${textKey(code)}|${completed}`;
  const recordsByKey = groupBy(records, (r) => recordKey(r.employee_name, r.competency_code, toCalendarDate(r.completed_date)));

  const items = rows.map(({ row, values }) => {
    const fileName = str(values.fileName);
    const employeeName = str(values.employeeName);
    const code = str(values.code);
    const completed = toIsoDate(values.completed);
    const item = { row, fileName, employeeName, competencyCode: code, completedDate: completed || str(values.completed), recordId: null, matchedFile: null, status: 'invalid', message: '' };
    const result = (status, message) => ({ ...item, status, message });

    const empty = [[fileName, 'File Name'], [employeeName, 'Employee Name'], [code, 'Competency Code'], [str(values.completed), 'Completed Date']]
      .filter(([value]) => !value).map(([, title]) => title);
    if (empty.length) return result('invalid', `${empty.join(', ')} is required.`);
    if (!completed) return result('invalid', `Completed Date "${str(values.completed)}" is not a valid date (use YYYY-MM-DD or DD/MM/YYYY).`);

    const sameFileRows = rowsByFile.get(textKey(fileName));
    if (sameFileRows.length > 1) return result('duplicate', `File Name is listed more than once (rows ${sameFileRows.map((other) => other.row).join(', ')}).`);
    const matchedFiles = filesByName.get(textKey(fileName)) || [];
    if (!matchedFiles.length) return result('file_missing', 'No selected file has this name.');
    if (matchedFiles.length > 1) return result('duplicate', `${matchedFiles.length} selected files have this name.`);

    const matchedRecords = recordsByKey.get(recordKey(employeeName, code, completed)) || [];
    if (!matchedRecords.length) return result('record_missing', 'No training record has this Employee Name, Competency Code and Completed Date.');
    if (matchedRecords.length > 1) return result('record_missing', `${matchedRecords.length} training records match (${matchedRecords.map((r) => r.id).join(', ')}). Attach this file manually.`);

    const problem = checkFile(fileName, matchedFiles[0].size, policy);
    if (problem) return result('invalid', problem);
    const [record] = matchedRecords;
    return { ...item, recordId: record.id, matchedFile: matchedFiles[0].name, status: record.has_document ? 'has_document' : 'ready', message: record.has_document ? 'This training record already has a document.' : '' };
  });

  // Two different files for one record: do not choose between them.
  const rowsByRecord = groupBy(items.filter((item) => item.recordId), (item) => item.recordId);
  for (const group of rowsByRecord.values()) {
    if (group.length < 2) continue;
    for (const item of group) {
      item.status = 'duplicate';
      item.message = `Rows ${group.map((other) => other.row).join(', ')} point to the same training record (${item.recordId}).`;
      item.recordId = null;
    }
  }

  const unlistedFiles = files.filter((file) => !rowsByFile.has(textKey(file.name))).map((file) => file.name);
  return { items, unlistedFiles };
}

/**
 * Attaches one file to an existing training record. Safe to repeat: when the record's active document already has
 * the same content, nothing is stored and the result is `unchanged`.
 */
export async function attachCertificate({ pool, storage, policy, makeAudit, actor, recordId, fileName, buffer, replaceExisting }) {
  const problem = checkFile(fileName, buffer.length, policy);
  if (problem) throw new UploadError(400, 'invalid_file', problem);
  const extension = extensionOf(fileName);
  const mimeType = detectMimeType(buffer);
  if (mimeType !== MIME_BY_EXTENSION[extension]) throw new UploadError(400, 'invalid_file', `The file content is not a valid ${extension.toUpperCase()}.`);
  const contentHash = crypto.createHash('sha256').update(buffer).digest('hex');

  // Returns a result when nothing has to be stored, otherwise the document that would be replaced (if any).
  const checkCurrent = async (db) => {
    const { rows: [current] } = await db.query('SELECT id,data FROM documents WHERE training_record_id=$1 AND is_active=TRUE', [recordId]);
    if (current?.data.content_sha256 === contentHash) return { done: { result: 'unchanged', recordId, documentId: current.id } };
    if (current && !replaceExisting) throw new UploadError(409, 'has_document', 'This training record already has a document.');
    return { prior: current };
  };

  const { rows: [found] } = await pool.query(
    'SELECT r.data, r.personnel_id, p.data AS person, c.data AS certification FROM training_records r JOIN personnel p ON p.id=r.personnel_id JOIN certifications c ON c.id=r.certification_id WHERE r.id=$1',
    [recordId],
  );
  if (!found) throw new UploadError(404, 'record_missing', 'The training record no longer exists.');
  const early = await checkCurrent(pool);
  if (early.done) return early.done;

  const record = { ...found.data, employee_name: found.person.name, training_title: found.certification.title };
  const documentId = `DOC-${crypto.randomUUID()}`;
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-120) || 'document';
  const key = `personnel/${found.personnel_id}/training/${recordId}/${crypto.randomUUID()}-${safeName}`;

  let keepObject = false;
  let committing = false;
  let client;
  try {
    await storage.put(key, buffer, mimeType, { 'document-id': documentId, 'personnel-id': found.personnel_id, 'training-record-id': recordId });
    client = await pool.connect();
    await client.query('BEGIN');
    // The row lock makes parallel or repeated requests for one record run one after another.
    const locked = await client.query('SELECT id FROM training_records WHERE id=$1 FOR UPDATE', [recordId]);
    if (!locked.rows.length) throw new UploadError(404, 'record_missing', 'The training record no longer exists.');
    const { done, prior } = await checkCurrent(client);
    if (done) {
      await client.query('ROLLBACK');
      return done;
    }
    const document = {
      id: documentId, personnel_id: found.personnel_id, training_record_id: recordId, original_filename: fileName,
      file_extension: extension.toUpperCase(), category: found.certification.default_category || 'Training Certificate',
      storage_provider: 'rustfs', storage_file_id: key, mime_type: mimeType, file_size: buffer.length, content_sha256: contentHash,
      uploaded_by: actor.name, uploaded_at: new Date().toISOString(), is_active: true, version: (prior?.data.version || 0) + 1,
      object_url: `/api/documents/${documentId}/content`, issuing_body: found.certification.provider,
    };
    if (prior) await client.query('UPDATE documents SET is_active=FALSE WHERE id=$1', [prior.id]);
    await client.query('INSERT INTO documents (id,training_record_id,s3_key,is_active,data) VALUES ($1,$2,$3,TRUE,$4)', [documentId, recordId, key, document]);
    const audit = makeAudit({ action: prior ? 'replace' : 'upload', document, record, notes: `Bulk upload: ${prior ? 'replaced with' : 'uploaded'} ${fileName}`, actor });
    await client.query('INSERT INTO audit_entries (id,timestamp,data) VALUES ($1,$2,$3)', [audit.id, audit.timestamp, audit]);
    committing = true;
    await client.query('COMMIT');
    keepObject = true;
    return { result: prior ? 'replaced' : 'uploaded', recordId, documentId };
  } catch (error) {
    await client?.query('ROLLBACK').catch(() => {});
    if (committing) {
      // The connection failed during COMMIT, so the document may or may not exist. Keep the file until that is known;
      // taking the row lock first waits for the unfinished transaction.
      keepObject = true;
      await pool.query('SELECT id FROM training_records WHERE id=$1 FOR UPDATE', [recordId]);
      const { rows } = await pool.query('SELECT id FROM documents WHERE id=$1', [documentId]);
      keepObject = rows.length > 0;
    }
    throw error;
  } finally {
    client?.release();
    if (!keepObject) await storage.remove(key);
  }
}

export async function buildManifestTemplate() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Manifest');
  sheet.addRow(Object.values(COLUMN_TITLES));
  sheet.addRow(['contoh-sertifikat.pdf', 'Contoh Nama', 'HSE-K3-401', new Date(Date.UTC(2025, 10, 18))]);
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5D061' } };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  [40, 30, 20, 18].forEach((width, i) => { sheet.getColumn(i + 1).width = width; });
  sheet.getColumn(4).numFmt = 'yyyy-mm-dd';
  return workbook.xlsx.writeBuffer();
}
