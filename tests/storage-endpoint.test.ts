// Runs the real server against a temporary PostgreSQL and an S3-compatible HTTP server that keeps files on disk.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import EmbeddedPostgres from 'embedded-postgres';
import { migratePersonnelNik } from '../server/migrations.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n\u00ff\u0000', 'latin1');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256)), Buffer.from([0xff, 0xd9])]);

let directory: string;
let database: EmbeddedPostgres;
let db: ReturnType<EmbeddedPostgres['getPgClient']>;
let storageServer: http.Server;
let app: ChildProcess;
let base: string;
let cookie: string;
let log = '';
let storageMode: 'ok' | 'reject' | 'store-then-fail' = 'ok';

const objectPath = (key: string) => path.join(directory, 'objects', createHash('sha256').update(key).digest('hex'));
const storedObjects = async () => (await fs.readdir(path.join(directory, 'objects'))).length;

function startStorage() {
  const fail = (res: http.ServerResponse, status: number, code: string) => {
    res.writeHead(status, { 'content-type': 'application/xml' });
    res.end(`<Error><Code>${code}</Code><Message>${code} from test storage</Message></Error>`);
  };
  storageServer = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const { pathname } = new URL(req.url!, 'http://storage');
    const file = objectPath(pathname);
    if (req.method === 'PUT') {
      if (storageMode === 'reject') return fail(res, 403, 'InvalidAccessKeyId');
      await fs.writeFile(file, Buffer.concat(chunks));
      if (storageMode === 'store-then-fail') return fail(res, 500, 'InternalError');
      return res.end();
    }
    if (req.method === 'DELETE') {
      await fs.rm(file, { force: true });
      return res.writeHead(204).end();
    }
    if (req.method === 'HEAD') return res.end();
    const content = await fs.readFile(file).catch(() => null);
    return content ? res.end(content) : fail(res, 404, 'NoSuchKey');
  });
  return new Promise<number>((resolve) => storageServer.listen(0, '127.0.0.1', () => resolve((storageServer.address() as AddressInfo).port)));
}

const freePort = () => new Promise<number>((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => resolve(port));
  });
});

const call = (url: string, init: RequestInit = {}, as = cookie) => fetch(base + url, { ...init, headers: { ...init.headers, cookie: as } });
const postJson = (url: string, body: unknown, as = cookie) => call(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, as);

function sendBulk(recordId: string, fileName: string, content: Buffer) {
  const body = new FormData();
  body.append('recordId', recordId);
  body.append('fileName', fileName);
  body.append('file', new Blob([new Uint8Array(content)]), fileName);
  return call('/api/bulk-upload/file', { method: 'POST', body });
}

async function createRecord() {
  const { rows: [{ person, certification }] } = await db.query('SELECT (SELECT min(id) FROM personnel) AS person, (SELECT min(id) FROM certifications) AS certification');
  const response = await postJson('/api/training-records', { personnelId: person, certificationId: certification, completedDate: '2025-11-18T00:00:00Z', expiryDate: null });
  return (await response.json()).id as string;
}

const databaseCounts = async () => (await db.query(`SELECT (SELECT count(*)::int FROM personnel) AS personnel, (SELECT count(*)::int FROM training_records) AS records,
  (SELECT count(*)::int FROM documents) AS documents, (SELECT count(*)::int FROM audit_entries) AS audits`)).rows[0];

before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'competency-test-'));
  await fs.mkdir(path.join(directory, 'objects'));
  const [databasePort, appPort, storagePort] = [await freePort(), await freePort(), await startStorage()];
  database = new EmbeddedPostgres({ databaseDir: path.join(directory, 'db'), user: 'postgres', password: 'postgres', port: databasePort, persistent: false, onLog: () => {}, onError: () => {} });
  await database.initialise();
  await database.start();
  const connectionString = `postgresql://postgres:postgres@127.0.0.1:${databasePort}/postgres`;
  db = database.getPgClient();
  await db.connect();

  app = spawn(process.execPath, [path.resolve('server/index.js')], {
    cwd: directory, // no .env file here
    env: {
      PATH: process.env.PATH, PORT: String(appPort), DATABASE_URL: connectionString, SESSION_SECRET: 'test',
      RUSTFS_ENDPOINT: `http://127.0.0.1:${storagePort}`, RUSTFS_ACCESS_KEY: 'test-access-key', RUSTFS_SECRET_KEY: 'test-secret-key',
      APP_LOGIN_USERNAME: 'admin', APP_LOGIN_PASSWORD: 'test-password', APP_LOGIN_NAME: 'Test Admin',
    },
  });
  const collect = (chunk: Buffer) => { log += chunk; };
  app.stdout!.on('data', collect);
  app.stderr!.on('data', collect);
  for (let i = 0; i < 100 && !log.includes('listening'); i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.match(log, /listening/);

  base = `http://127.0.0.1:${appPort}`;
  cookie = '';
  const login = await postJson('/api/auth/login', { username: 'admin', password: 'test-password' });
  cookie = login.headers.get('set-cookie')!.split(';')[0];
}, { timeout: 60_000 });

after(async () => {
  app?.kill();
  storageServer?.close();
  await db?.end();
  await database?.stop();
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

beforeEach(() => { storageMode = 'ok'; });

test('startup proves the storage can write, read and delete, and leaves nothing behind', async () => {
  assert.match(log, /Storage check passed/);
  assert.equal(await storedObjects(), 0);
});

for (const [fileName, content, mimeType] of [['sertifikat.pdf', PDF, 'application/pdf'], ['sertifikat.jpg', JPEG, 'image/jpeg']] as const) {
  test(`bulk upload stores ${fileName} and returns the same bytes`, async () => {
    const recordId = await createRecord();
    const response = await sendBulk(recordId, fileName, content);
    assert.equal(response.status, 200);
    const { result, documentId } = await response.json();
    assert.equal(result, 'uploaded');

    const stored = await call(`/api/documents/${documentId}/content`);
    assert.equal(stored.headers.get('content-type'), mimeType);
    assert.ok(Buffer.from(await stored.arrayBuffer()).equals(content));

    const { records, auditLogs } = await (await call('/api/bootstrap')).json();
    assert.equal(records.find((record: { id: string }) => record.id === recordId).document.original_filename, fileName);
    assert.ok(auditLogs.some((entry: { document_id: string; action: string }) => entry.document_id === documentId && entry.action === 'upload'));
  });
}

for (const mode of ['reject', 'store-then-fail'] as const) {
  test(`bulk upload leaves no file or record when storage fails (${mode})`, async () => {
    const recordId = await createRecord();
    const [objects, counts] = [await storedObjects(), await databaseCounts()];
    storageMode = mode;
    const response = await sendBulk(recordId, 'gagal.pdf', PDF);
    assert.equal(response.status, 500);
    assert.equal(await storedObjects(), objects);
    assert.deepEqual(await databaseCounts(), counts);
  });
}

test('a failure shows only a request ID, and the log has the full error under that ID', async () => {
  const recordId = await createRecord();
  storageMode = 'reject';
  const response = await sendBulk(recordId, 'gagal.pdf', PDF);
  const { error, requestId } = await response.json();
  assert.equal(error, `The request could not be completed. Request ID: ${requestId}`);
  assert.equal(response.headers.get('x-request-id'), requestId);
  const entry = log.slice(log.indexOf(`Request ${requestId} failed`));
  assert.match(entry, /POST \/api\/bulk-upload\/file/);
  assert.match(entry, /InvalidAccessKeyId from test storage/);
  assert.match(entry, /"storageStatus":403/);
  assert.match(entry, /\n\s+at /);
  assert.doesNotMatch(log, /test-access-key|test-secret-key/);
});

test('single upload saves no new person or training record when storage fails', async () => {
  const { rows: [{ data: certification }] } = await db.query('SELECT data FROM certifications LIMIT 1');
  const send = () => {
    const body = new FormData();
    body.append('file', new Blob([new Uint8Array(PDF)]), 'baru.pdf');
    body.append('payload', JSON.stringify({ recordId: null, newPerson: { name: 'Orang Baru', role: 'Teknisi', department: '', location: '', email: '' }, certification, completedDate: '2025-11-18T00:00:00Z', category: 'Training Certificate' }));
    return call('/api/documents/upload', { method: 'POST', body });
  };
  const [objects, counts] = [await storedObjects(), await databaseCounts()];
  storageMode = 'reject';
  assert.equal((await send()).status, 500);
  assert.equal(await storedObjects(), objects);
  assert.deepEqual(await databaseCounts(), counts);

  storageMode = 'ok';
  assert.equal((await send()).status, 201);
  assert.deepEqual(await databaseCounts(), { personnel: counts.personnel + 1, records: counts.records + 1, documents: counts.documents + 1, audits: counts.audits + 1 });
});

// ---------- Access rules ----------

test('the server enforces each role, and records who did what', async () => {
  const signIn = async (role: string) => {
    await postJson('/api/users', { username: role, name: `Akun ${role}`, password: 'test-password', role });
    const response = await postJson('/api/auth/login', { username: role, password: 'test-password' });
    return response.headers.get('set-cookie')!.split(';')[0];
  };
  const [supervisor, employee, auditor] = [await signIn('supervisor'), await signIn('employee_self'), await signIn('auditor')];

  const { rows: [{ data: certification }] } = await db.query('SELECT data FROM certifications LIMIT 1');
  const people: { id: string; department: string }[] = (await db.query('SELECT data FROM personnel')).rows.map((row: { data: unknown }) => row.data);
  const own = people.find((person) => person.id === 'EMP-1042')!; // Field Operations, and the "own" employee
  const other = people.find((person) => person.department && person.department !== 'Field Operations')!;
  const newRecord = (person: { id: string }, as?: string) =>
    postJson('/api/training-records', { personnelId: person.id, certificationId: certification.id, completedDate: '2025-11-18T00:00:00Z', expiryDate: null }, as);
  const ownRecord = (await (await newRecord(own)).json()).id;
  const otherRecord = (await (await newRecord(other)).json()).id;
  const send = (as: string, payload: object) => {
    const body = new FormData();
    body.append('file', new Blob([new Uint8Array(PDF)]), 'a.pdf');
    body.append('payload', JSON.stringify({ certification, completedDate: '2025-11-18T00:00:00Z', category: 'Training Certificate', ...payload }));
    return call('/api/documents/upload', { method: 'POST', body }, as);
  };
  const toOwn = { recordId: ownRecord, personnelId: own.id };
  const toOther = { recordId: otherRecord, personnelId: other.id };
  const newPerson = { newPerson: { name: 'Baru', role: 'Teknisi', department: '' } };

  // Everything here must be refused and must change nothing.
  const [objects, counts] = [await storedObjects(), await databaseCounts()];
  const refused: [string, Promise<Response>][] = [
    ['auditor uploads', send(auditor, toOwn)],
    ['employee uploads for someone else', send(employee, toOther)],
    ['employee adds a person by uploading', send(employee, newPerson)],
    ['supervisor uploads for another department', send(supervisor, toOther)],
    ...[auditor, employee].flatMap((as): [string, Promise<Response>][] => [
      ['add personnel', postJson('/api/personnel', { name: 'X', role: 'Y' }, as)],
      ['add certification', postJson('/api/certifications', { competency_code: 'X', title: 'X', provider: 'X' }, as)],
      ['add training record', newRecord(own, as)],
    ]),
  ];
  for (const [what, response] of refused) assert.equal((await response).status, 403, what);
  assert.equal(await storedObjects(), objects);
  assert.deepEqual(await databaseCounts(), counts);

  // Allowed work still works.
  assert.equal((await postJson('/api/personnel', { name: 'Dari Supervisor', role: 'Teknisi' }, supervisor)).status, 201);
  assert.equal((await newRecord(other, supervisor)).status, 201);
  assert.equal((await send(employee, toOwn)).status, 201);
  assert.equal((await send(employee, toOwn)).status, 403, 'employee may not replace');
  assert.equal((await send(supervisor, toOwn)).status, 201);
  const upload = await sendBulk(otherRecord, 'b.pdf', PDF);
  const { documentId } = await upload.json();

  // Reading: supervisors and auditors may read all documents, employees only their own.
  const read = (as: string, id: string) => Promise.all([
    call(`/api/documents/${id}/content`, {}, as), call(`/api/documents/${id}/download`, {}, as), call(`/api/audit/view/${id}`, { method: 'POST' }, as),
  ]).then((responses) => responses.map((response) => response.status));
  const { rows: [{ id: ownDocument }] } = await db.query('SELECT id FROM documents WHERE training_record_id=$1 AND is_active', [ownRecord]);
  assert.deepEqual(await read(auditor, documentId), [200, 200, 204]);
  assert.deepEqual(await read(supervisor, documentId), [200, 200, 204]);
  assert.deepEqual(await read(employee, documentId), [403, 403, 403]);
  assert.deepEqual(await read(employee, ownDocument), [200, 200, 204]);

  const { rows } = await db.query("SELECT DISTINCT data->>'action' AS action, data->>'actor_role' AS role FROM audit_entries WHERE data->>'training_record_id' = ANY($1)", [[ownRecord, otherRecord]]);
  const seen = rows.map((row: { role: string; action: string }) => `${row.role} ${row.action}`);
  for (const entry of ['employee_self upload', 'supervisor replace', 'auditor view', 'auditor download', 'hr_admin upload']) assert.ok(seen.includes(entry), entry);
});

// ---------- NIK, status and migration ----------

test('NIK is optional and unique, and editing a person leaves training and documents alone', async () => {
  const add = async (fields: object) => postJson('/api/personnel', { role: 'Teknisi', ...fields });
  const first = await (await add({ name: 'Nik Satu', nik: '070050' })).json();
  assert.equal(first.nik, '070050');
  assert.match(first.id, /^EMP-\d+$/);
  assert.equal((await add({ name: 'Tanpa Nik A' })).status, 201);
  const second = await (await add({ name: 'Tanpa Nik B' })).json();
  const duplicate = await add({ name: 'Nik Dua', nik: ' 070050 ' });
  assert.equal(duplicate.status, 409);
  assert.match((await duplicate.json()).error, /NIK is already used/);

  const { rows: [{ id: certification }] } = await db.query('SELECT id FROM certifications LIMIT 1');
  const record = await (await postJson('/api/training-records', { personnelId: first.id, certificationId: certification, completedDate: '2025-11-18T00:00:00Z', expiryDate: null })).json();
  await sendBulk(record.id, 'c.pdf', PDF);
  const history = async () => (await db.query('SELECT (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM training_records t) AS records, (SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM documents d) AS documents')).rows[0];
  const before = await history();
  const put = (id: string, body: object) => call(`/api/personnel/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await put(first.id, { ...first, id: 'EMP-1', nik: '070051', status: 'inactive' })).status, 200);
  assert.equal((await put(second.id, { ...second, nik: '070051' })).status, 409);
  assert.deepEqual(await history(), before);

  const { personnel, records } = await (await call('/api/bootstrap')).json();
  const saved = personnel.find((person: { id: string }) => person.id === first.id);
  assert.deepEqual([saved.nik, saved.status], ['070051', 'inactive']);
  const savedRecord = records.find((item: { id: string }) => item.id === record.id);
  assert.deepEqual([savedRecord.employee_nik, savedRecord.personnel_status, Boolean(savedRecord.document)], ['070051', 'inactive', true]);
});

test('the migration backs up first, changes no rows, and does not run without a verified backup', async () => {
  const pool = { query: db.query.bind(db), connect: async () => ({ query: db.query.bind(db), release: () => {} }) };
  const saved = new Map<string, Buffer>();
  const memory = { put: async (key: string, body: Buffer) => { saved.set(key, body); }, get: async (key: string) => saved.get(key) };
  const run = (storage: object) => migratePersonnelNik({ pool, storage, log: () => {} } as Parameters<typeof migratePersonnelNik>[0]);
  const hasIndex = async () => (await db.query("SELECT to_regclass('personnel_nik_unique') IS NOT NULL AS found")).rows[0].found;
  const tables = ['personnel', 'certifications', 'training_records', 'documents', 'audit_entries', 'notifications', 'app_settings', 'app_users'];
  const snapshot = async () => Object.fromEntries(await Promise.all(tables.map(async (table) => [table, (await db.query(`SELECT jsonb_agg(to_jsonb(t)) AS data FROM ${table} t`)).rows[0].data])));

  await db.query('DROP INDEX personnel_nik_unique');
  const before = await snapshot();
  await assert.rejects(run({ ...memory, put: async () => { throw new Error('storage down'); } }), /storage down/);
  await assert.rejects(run({ ...memory, get: async () => Buffer.from('damaged') }));
  assert.equal(await hasIndex(), false);

  saved.clear();
  await run(memory);
  assert.equal(await hasIndex(), true);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(JSON.parse(gunzipSync([...saved.values()][0]).toString('utf8')), before);
  await run(memory);
  assert.equal(saved.size, 1, 'a finished migration does not run again');
});
