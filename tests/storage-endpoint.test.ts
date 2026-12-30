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
import EmbeddedPostgres from 'embedded-postgres';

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

const call = (url: string, init: RequestInit = {}) => fetch(base + url, { ...init, headers: { ...init.headers, cookie } });
const postJson = (url: string, body: unknown) => call(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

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
