import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import pg from 'pg';
import {
  S3Client,
  CreateBucketCommand,
  HeadBucketCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { parseWorkbook, planImport, summarize, buildTemplate } from './excel-import.js';
import { attachCertificate, buildManifestTemplate, matchManifest, parseManifest, UploadError } from './bulk-upload.js';
import { createHubRouter } from './hub-api.js';
import { migratePersonnelNik, NIK_INDEX } from './migrations.js';
import { canManageRecords, canUserPerformAction } from '../shared/permissions.js';
import { isActivePersonnel } from '../shared/personnel.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const COOKIE_NAME = 'competency_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const app = express();
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  max: 10,
  idleTimeoutMillis: 30_000,
});

const s3 = new S3Client({
  region: process.env.RUSTFS_REGION || 'us-east-1',
  endpoint: process.env.RUSTFS_ENDPOINT,
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.RUSTFS_ACCESS_KEY || '',
    secretAccessKey: process.env.RUSTFS_SECRET_KEY || '',
  },
});
const bucket = process.env.RUSTFS_BUCKET || 'competency-monitoring-media';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
});

const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

const supportedExtensions = new Set(['pdf', 'jpg', 'jpeg', 'png', 'docx', 'xlsx']);
const loginAttempts = new Map();

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest();
}

function signSession(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', process.env.SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

function readSession(token) {
  if (!token || typeof token !== 'string') return null;
  const [encoded, signature] = token.split('.');
  if (!encoded || !signature) return null;
  const expected = crypto
    .createHmac('sha256', process.env.SESSION_SECRET)
    .update(encoded)
    .digest();
  let supplied;
  try {
    supplied = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    // Sessions issued before database-backed accounts were added were admin-only.
    if (!payload.role) {
      payload.userId = 'legacy-admin';
      payload.username = String(process.env.APP_LOGIN_USERNAME || 'admin').toLowerCase();
      payload.role = 'hr_admin';
    }
    return payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

// Account status (active flag + current role) is re-checked against the database, so deactivating a user or
// changing their role (e.g. from Command Center) takes effect within USER_STATUS_TTL_MS instead of at cookie expiry.
const USER_STATUS_TTL_MS = 30_000;
const userStatusCache = new Map();
async function currentAccount(userId) {
  const hit = userStatusCache.get(userId);
  if (hit && hit.exp > Date.now()) return hit.value;
  const { rows } = await pool.query('SELECT role, is_active FROM app_users WHERE id=$1', [userId]);
  const value = rows[0] || null;
  userStatusCache.set(userId, { value, exp: Date.now() + USER_STATUS_TTL_MS });
  return value;
}

function requireAuth(req, res, next) {
  const session = readSession(req.cookies[COOKIE_NAME]);
  if (!session) return res.status(401).json({ error: 'Authentication required.' });
  if (session.userId === 'legacy-admin') {
    req.user = session;
    return next();
  }
  currentAccount(session.userId).then((account) => {
    if (!account || !account.is_active) return res.status(401).json({ error: 'Authentication required.' });
    req.user = { ...session, role: account.role };
    next();
  }, next);
}

function requireAdminSetup() {
  const values = [
    'DATABASE_URL',
    'RUSTFS_ENDPOINT',
    'RUSTFS_ACCESS_KEY',
    'RUSTFS_SECRET_KEY',
    'APP_LOGIN_USERNAME',
    'APP_LOGIN_PASSWORD',
    'SESSION_SECRET',
  ];
  const missing = values.filter((key) => !process.env[key]);
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS personnel (
      id TEXT PRIMARY KEY,
      data JSONB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS certifications (
      id TEXT PRIMARY KEY,
      data JSONB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS training_records (
      id TEXT PRIMARY KEY,
      personnel_id TEXT NOT NULL REFERENCES personnel(id),
      certification_id TEXT NOT NULL REFERENCES certifications(id),
      data JSONB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      training_record_id TEXT NOT NULL REFERENCES training_records(id),
      s3_key TEXT NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      deleted_at TIMESTAMPTZ,
      data JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_document_per_record
      ON documents(training_record_id) WHERE is_active = TRUE;
    CREATE TABLE IF NOT EXISTS audit_entries (
      id TEXT PRIMARY KEY,
      timestamp TIMESTAMPTZ NOT NULL,
      data JSONB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      timestamp TIMESTAMPTZ NOT NULL,
      data JSONB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('hr_admin','supervisor','employee_self','auditor')),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const supplied = crypto.scryptSync(password, salt, expected.length);
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}

async function ensureInitialAdmin() {
  const username = String(process.env.APP_LOGIN_USERNAME || '').trim().toLowerCase();
  const name = String(process.env.APP_LOGIN_NAME || 'Competency Monitoring Admin').trim();
  if (!username || !process.env.APP_LOGIN_PASSWORD) throw new Error('Initial admin credentials are missing.');
  const result = await pool.query('SELECT id FROM app_users WHERE username=$1', [username]);
  if (result.rowCount) return;
  await pool.query(
    'INSERT INTO app_users (id,username,display_name,password_hash,role) VALUES ($1,$2,$3,$4,$5)',
    [crypto.randomUUID(), username, name || username, hashPassword(process.env.APP_LOGIN_PASSWORD), 'hr_admin'],
  );
}

async function seedInitialData() {
  // Seed only on a brand-new database. Once seeded (or once real data exists), never reseed,
  // otherwise deleting every personnel would bring the sample data back on the next restart.
  const seeded = await pool.query("SELECT 1 FROM app_settings WHERE key='initial_seed_done'");
  if (seeded.rowCount) return;
  const { rows } = await pool.query('SELECT count(*)::int AS count FROM personnel');
  if (rows[0].count > 0) {
    await pool.query("INSERT INTO app_settings (key,value) VALUES ('initial_seed_done','true'::jsonb) ON CONFLICT (key) DO NOTHING");
    return;
  }
  const seed = JSON.parse(await fs.readFile(path.join(__dirname, 'seed-data.json'), 'utf8'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const person of seed.personnel) {
      await client.query('INSERT INTO personnel (id,data) VALUES ($1,$2) ON CONFLICT (id) DO NOTHING', [person.id, person]);
    }
    for (const cert of seed.catalog) {
      await client.query('INSERT INTO certifications (id,data) VALUES ($1,$2) ON CONFLICT (id) DO NOTHING', [cert.id, cert]);
    }
    for (const record of seed.training) {
      const cert = seed.catalog.find((item) => item.competency_code === record.competency_code);
      if (!cert || !seed.personnel.some((person) => person.id === record.personnel_id)) continue;
      await client.query(
        'INSERT INTO training_records (id,personnel_id,certification_id,data) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING',
        [record.id, record.personnel_id, cert.id, record],
      );
    }
    await client.query(
      'INSERT INTO app_settings (key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING',
      ['storage_policy', seed.policy],
    );
    await client.query("INSERT INTO app_settings (key,value) VALUES ('initial_seed_done','true'::jsonb) ON CONFLICT (key) DO NOTHING");
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Logs everything needed to diagnose a failure. Fields are picked by hand because storage errors can carry the access key. */
function logError(context, error) {
  const metadata = error?.$metadata;
  const details = {
    name: error?.name, code: error?.code ?? error?.Code, detail: error?.detail, constraint: error?.constraint,
    storageStatus: metadata?.httpStatusCode, storageRequestId: metadata?.requestId, storageAttempts: metadata?.attempts,
  };
  console.error(`${context}\n  ${JSON.stringify(details)}\n  ${error?.stack || error}${error?.cause ? `\n  Cause: ${error.cause?.stack || error.cause}` : ''}`);
}

/** Proves at startup that this server can write, read and delete, not only that the bucket exists. */
async function checkStorage() {
  await ensureBucket();
  const target = { Bucket: bucket, Key: `health/${crypto.randomUUID()}` };
  try {
    await s3.send(new PutObjectCommand({ ...target, Body: Buffer.from('ok') }));
    const object = await s3.send(new GetObjectCommand(target));
    if (await object.Body.transformToString() !== 'ok') throw new Error('Storage returned different content than was written.');
  } finally {
    await s3.send(new DeleteObjectCommand(target));
  }
}

async function ensureBucket() {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch (error) {
    const status = error?.$metadata?.httpStatusCode;
    if (status !== 404 && error?.name !== 'NotFound' && error?.name !== 'NoSuchBucket') throw error;
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  }
}

async function getBootstrap() {
  const [peopleResult, catalogResult, recordsResult, docsResult, auditResult, notificationResult, settingResult] =
    await Promise.all([
      pool.query('SELECT data FROM personnel ORDER BY id'),
      pool.query('SELECT data FROM certifications ORDER BY id'),
      pool.query('SELECT id, personnel_id, certification_id, data FROM training_records ORDER BY id DESC'),
      pool.query('SELECT id, training_record_id, data, is_active, deleted_at FROM documents ORDER BY created_at DESC'),
      pool.query('SELECT data FROM audit_entries ORDER BY timestamp DESC LIMIT 3000'),
      pool.query('SELECT data FROM notifications ORDER BY timestamp DESC LIMIT 500'),
      pool.query("SELECT value FROM app_settings WHERE key='storage_policy'"),
    ]);
  const personnel = peopleResult.rows.map((row) => ({ ...row.data, nik: row.data.nik || '', status: isActivePersonnel(row.data) ? 'active' : 'inactive' }));
  const certs = new Map(catalogResult.rows.map((row) => [row.data.id, row.data]));
  const people = new Map(personnel.map((person) => [person.id, person]));
  const documentsByRecord = new Map();
  for (const row of docsResult.rows) {
    const list = documentsByRecord.get(row.training_record_id) || [];
    // The column is authoritative: data.is_active keeps its upload-time value after a replacement.
    list.push({ ...row.data, is_active: row.is_active, deleted_at: row.deleted_at });
    documentsByRecord.set(row.training_record_id, list);
  }
  const trainingRecords = recordsResult.rows.map((row) => {
    const person = people.get(row.personnel_id);
    const cert = certs.get(row.certification_id);
    const versions = (documentsByRecord.get(row.id) || []).filter((doc) => !doc.deleted_at);
    const active = versions.find((doc) => doc.is_active) || null;
    const clean = (doc) => {
      if (!doc) return null;
      const { is_active, deleted_at, ...record } = doc;
      return record;
    };
    return {
      ...row.data,
      employee_name: person?.name || row.data.employee_name,
      employee_role: person?.role || row.data.employee_role,
      department: person?.department ?? row.data.department,
      employee_nik: person?.nik || '',
      personnel_status: person?.status || 'active',
      training_title: cert?.title || row.data.training_title,
      training_provider: cert?.provider || row.data.training_provider,
      competency_code: cert?.competency_code || row.data.competency_code,
      document: clean(active),
      previous_versions: versions.filter((doc) => !doc.is_active).map(clean),
    };
  });
  return {
    personnel,
    records: trainingRecords,
    certificationCatalog: [...certs.values()],
    auditLogs: auditResult.rows.map((row) => row.data),
    notifications: notificationResult.rows.map((row) => row.data),
    policy: settingResult.rows[0]?.value || {
      maxFileSizeMb: 10,
      allowedExtensions: ['PDF', 'JPG', 'JPEG', 'PNG', 'DOCX', 'XLSX'],
      requireCategorySelection: true,
      privatePathTemplate: '/personnel/{employee_id}/training/{training_record_id}/{unique_filename}',
    },
  };
}

function makeAudit({ action, record, document, notes, actor }) {
  const actorName = actor?.name || process.env.APP_LOGIN_NAME || 'Competency Monitoring Admin';
  const audit = {
    id: `AUD-${crypto.randomUUID()}`,
    document_id: document.id,
    personnel_id: record.personnel_id,
    employee_name: record.employee_name,
    training_record_id: record.id,
    training_title: record.training_title,
    original_filename: document.original_filename,
    file_extension: document.file_extension,
    file_size: document.file_size,
    storage_file_id: document.storage_file_id,
    action,
    actor_name: actorName,
    actor_role: actor?.role || 'hr_admin',
    timestamp: new Date().toISOString(),
    notes,
  };
  return audit;
}

async function addAudit(entry) {
  await pool.query('INSERT INTO audit_entries (id,timestamp,data) VALUES ($1,$2,$3)', [
    entry.id,
    entry.timestamp,
    entry,
  ]);
}

async function addNotification(title, message, kind = 'success') {
  const notification = {
    id: `NTF-${crypto.randomUUID()}`,
    title,
    message,
    timestamp: new Date().toISOString(),
    kind,
    read: false,
  };
  await pool.query('INSERT INTO notifications (id,timestamp,data) VALUES ($1,$2,$3)', [
    notification.id,
    notification.timestamp,
    notification,
  ]);
}

async function deleteStoredObjects(keys) {
  // Runs after the database commit: a storage failure must never block deleting a record.
  for (const key of keys) {
    try {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    } catch (error) {
      const status = error?.$metadata?.httpStatusCode;
      if (status === 404 || error?.name === 'NoSuchKey' || error?.name === 'NotFound') continue;
      logError(`Storage cleanup failed for ${key}`, error);
    }
  }
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  req.id = crypto.randomUUID().slice(0, 8);
  res.setHeader('X-Request-Id', req.id);
  next();
});
// Command Center connector (enabled when HUB_KEY is set). Mounted before express.json: it needs the raw body for HMAC.
app.use('/hub-api', createHubRouter({ pool, hashPassword, onUserChanged: (id) => userStatusCache.delete(id) }));

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ status: 'ok' });
  } catch {
    return res.status(503).json({ status: 'unavailable' });
  }
});

app.get('/api/auth/session', (req, res) => {
  const session = readSession(req.cookies[COOKIE_NAME]);
  if (!session) return res.status(401).json({ authenticated: false });
  return res.json({ authenticated: true, user: { id: session.userId, username: session.username, name: session.name, role: session.role } });
});

app.post('/api/auth/login', async (req, res) => {
  const now = Date.now();
  const key = req.ip || 'unknown';
  const attempts = (loginAttempts.get(key) || []).filter((timestamp) => now - timestamp < 15 * 60_000);
  if (attempts.length >= 10) return res.status(429).json({ error: 'Too many login attempts. Try again later.' });
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const result = await pool.query('SELECT id,username,display_name,password_hash,role FROM app_users WHERE username=$1 AND is_active=TRUE', [username]);
  const user = result.rows[0];
  if (!user || !verifyPassword(password, user.password_hash)) {
    loginAttempts.set(key, [...attempts, now]);
    return res.status(401).json({ error: 'Username or password is incorrect.' });
  }
  loginAttempts.delete(key);
  const token = signSession({
    userId: user.id,
    username: user.username,
    name: user.display_name,
    role: user.role,
    exp: Date.now() + SESSION_TTL_SECONDS * 1000,
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === 'true',
    sameSite: 'strict',
    path: '/',
    maxAge: SESSION_TTL_SECONDS * 1000,
  });
  return res.json({ authenticated: true, user: { id: user.id, username: user.username, name: user.display_name, role: user.role } });
});

app.post('/api/auth/logout', (_req, res) => {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: 'strict', path: '/' });
  res.status(204).end();
});

app.use('/api', requireAuth);

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'hr_admin') return res.status(403).json({ error: 'Administrator access required.' });
  next();
}

const FORBIDDEN = { error: 'Your role does not allow this action.' };

function requireRecordManager(req, res, next) {
  if (!canManageRecords(req.user.role)) return res.status(403).json(FORBIDDEN);
  next();
}

// Runs before the file is received; the rule for the specific record is checked once it is known.
function requireUploader(req, res, next) {
  if (req.user.role === 'auditor') return res.status(403).json(FORBIDDEN);
  next();
}

/** Finds a document with its record and the person's current department, which the access rules depend on. */
async function findDocument(documentId, activeOnly = false) {
  const { rows } = await pool.query(
    `SELECT d.s3_key, d.data, r.data AS record_data, r.personnel_id, COALESCE(p.data->>'department', r.data->>'department') AS department
       FROM documents d JOIN training_records r ON r.id=d.training_record_id JOIN personnel p ON p.id=r.personnel_id
      WHERE d.id=$1 AND d.deleted_at IS NULL${activeOnly ? ' AND d.is_active=TRUE' : ''}`,
    [documentId],
  );
  return rows[0];
}

/** Keeps only known personnel fields, trimmed. Returns { error } when something is invalid. */
function readPersonInput(input) {
  const text = (value) => String(value ?? '').trim();
  const person = {
    name: text(input?.name), nik: text(input?.nik), role: text(input?.role), department: text(input?.department),
    email: text(input?.email), location: text(input?.location), status: input?.status === 'inactive' ? 'inactive' : 'active',
  };
  if (!person.name || !person.role) return { error: 'Name and role are required.' };
  if (person.nik.length > 50) return { error: 'NIK can be at most 50 characters.' };
  return { person };
}

app.get('/api/users', requireAdmin, async (_req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT id,username,display_name,role,created_at FROM app_users WHERE is_active=TRUE ORDER BY created_at,username');
    res.json(rows.map((user) => ({ id: user.id, username: user.username, name: user.display_name, role: user.role, created_at: user.created_at })));
  } catch (error) { next(error); }
});

app.post('/api/users', requireAdmin, async (req, res, next) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const name = String(req.body?.name || '').trim();
    const password = String(req.body?.password || '');
    const role = String(req.body?.role || '');
    if (!/^[a-z0-9._-]{3,64}$/.test(username)) return res.status(400).json({ error: 'Username must be 3–64 characters using letters, numbers, dots, underscores, or hyphens.' });
    if (!name || name.length > 120) return res.status(400).json({ error: 'A name of up to 120 characters is required.' });
    if (password.length < 4 || password.length > 256) return res.status(400).json({ error: 'Password must be between 4 and 256 characters.' });
    if (!['hr_admin','supervisor','employee_self','auditor'].includes(role)) return res.status(400).json({ error: 'Select a valid role.' });
    const id = crypto.randomUUID();
    const { rows } = await pool.query(
      'INSERT INTO app_users (id,username,display_name,password_hash,role) VALUES ($1,$2,$3,$4,$5) RETURNING id,username,display_name,role,created_at',
      [id,username,name,hashPassword(password),role],
    );
    const user = rows[0];
    res.status(201).json({ id: user.id, username: user.username, name: user.display_name, role: user.role, created_at: user.created_at });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'That username is already in use.' });
    next(error);
  }
});

app.get('/api/bootstrap', async (_req, res, next) => {
  try {
    res.json(await getBootstrap());
  } catch (error) {
    next(error);
  }
});

app.post('/api/personnel', requireRecordManager, async (req, res, next) => {
  try {
    const { person: input, error } = readPersonInput(req.body);
    if (error) return res.status(400).json({ error });
    const { rows } = await pool.query("SELECT COALESCE(MAX((substring(id from 5))::int), 1200) + 1 AS next_id FROM personnel WHERE id ~ '^EMP-[0-9]+$'");
    const person = { id: `EMP-${rows[0].next_id}`, ...input, department: input.department || 'Field Operations', location: input.location || 'Jakarta Site' };
    await pool.query('INSERT INTO personnel (id,data) VALUES ($1,$2)', [person.id, person]);
    res.status(201).json(person);
  } catch (error) { next(error); }
});

// Changes the person only. Training records and documents keep pointing to the same Employee ID.
app.put('/api/personnel/:personnelId', requireAdmin, async (req, res, next) => {
  try {
    const { person, error } = readPersonInput(req.body);
    if (error) return res.status(400).json({ error });
    const { rows } = await pool.query('UPDATE personnel SET data = data || $2::jsonb WHERE id=$1 RETURNING data', [req.params.personnelId, person]);
    if (!rows.length) return res.status(404).json({ error: 'Personnel not found.' });
    res.json(rows[0].data);
  } catch (error) { next(error); }
});

app.post('/api/certifications', requireRecordManager, async (req, res, next) => {
  try {
    const { competency_code, title, provider, default_category, validity_months, description } = req.body || {};
    if (!competency_code?.trim() || !title?.trim() || !provider?.trim()) return res.status(400).json({ error: 'Code, title and provider are required.' });
    const item = { id: `CRT-${crypto.randomUUID()}`, competency_code: competency_code.trim(), title: title.trim(), provider: provider.trim(), default_category, validity_months: validity_months ?? null, description: description || '', created_at: new Date().toISOString() };
    await pool.query('INSERT INTO certifications (id,data) VALUES ($1,$2)', [item.id, item]);
    res.status(201).json(item);
  } catch (error) { next(error); }
});

app.delete('/api/certifications/:certificationId', requireAdmin, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const certResult = await client.query('SELECT id,data FROM certifications WHERE id=$1 FOR UPDATE', [req.params.certificationId]);
    if (!certResult.rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Certification was not found.' }); }
    const recordResult = await client.query('SELECT id,data FROM training_records WHERE certification_id=$1 FOR UPDATE', [req.params.certificationId]);
    const recordById = new Map(recordResult.rows.map((row) => [row.id, row.data]));
    const recordIds = [...recordById.keys()];
    let storageKeys = [];
    if (recordIds.length) {
      const documents = await client.query('SELECT id,training_record_id,s3_key,data FROM documents WHERE training_record_id=ANY($1::text[]) AND deleted_at IS NULL FOR UPDATE', [recordIds]);
      storageKeys = documents.rows.map((document) => document.s3_key);
      for (const document of documents.rows) {
        const record = recordById.get(document.training_record_id);
        const audit = makeAudit({ action: 'delete', document: document.data, record, notes: `Deleted with certification ${req.params.certificationId}.`, actor: req.user });
        await client.query('INSERT INTO audit_entries (id,timestamp,data) VALUES ($1,$2,$3)', [audit.id,audit.timestamp,audit]);
      }
      await client.query('DELETE FROM documents WHERE training_record_id=ANY($1::text[])', [recordIds]);
      await client.query('DELETE FROM training_records WHERE certification_id=$1', [req.params.certificationId]);
    }
    await client.query('DELETE FROM certifications WHERE id=$1', [req.params.certificationId]);
    const cert = certResult.rows[0].data;
    const notification = { id:`NTF-${crypto.randomUUID()}`, title:'Certification Deleted', message:`${cert.title} (${cert.competency_code}) and ${recordIds.length} linked record(s) were deleted.`, timestamp:new Date().toISOString(), kind:'warning', read:false };
    await client.query('INSERT INTO notifications (id,timestamp,data) VALUES ($1,$2,$3)', [notification.id,notification.timestamp,notification]);
    await client.query('COMMIT');
    res.status(204).end();
    await deleteStoredObjects(storageKeys);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally { client.release(); }
});

app.post('/api/training-records', requireRecordManager, async (req, res, next) => {
  try {
    const { personnelId, certificationId, completedDate, expiryDate } = req.body || {};
    const [personResult, certResult] = await Promise.all([
      pool.query('SELECT data FROM personnel WHERE id=$1', [personnelId]),
      pool.query('SELECT data FROM certifications WHERE id=$1', [certificationId]),
    ]);
    const person = personResult.rows[0]?.data;
    const cert = certResult.rows[0]?.data;
    if (!person || !cert) return res.status(400).json({ error: 'Personnel or certification was not found.' });
    const id = `TRN-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const record = { id, personnel_id: person.id, employee_name: person.name, employee_role: person.role, department: person.department, training_title: cert.title, training_provider: cert.provider, competency_code: cert.competency_code, completed_date: completedDate, expiry_date: expiryDate || null, document: null, previous_versions: [] };
    await pool.query('INSERT INTO training_records (id,personnel_id,certification_id,data) VALUES ($1,$2,$3,$4)', [id, person.id, cert.id, record]);
    res.status(201).json(record);
  } catch (error) { next(error); }
});

app.put('/api/policy', requireAdmin, async (req, res, next) => {
  try {
    const policy = req.body || {};
    if (!Number.isFinite(policy.maxFileSizeMb) || policy.maxFileSizeMb < 1 || policy.maxFileSizeMb > 100 || !Array.isArray(policy.allowedExtensions) || policy.allowedExtensions.length === 0) {
      return res.status(400).json({ error: 'Invalid storage policy.' });
    }
    await pool.query("INSERT INTO app_settings (key,value) VALUES ('storage_policy',$1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [policy]);
    res.json(policy);
  } catch (error) { next(error); }
});

app.post('/api/notifications/read-all', async (_req, res, next) => {
  try {
    await pool.query("UPDATE notifications SET data=jsonb_set(data,'{read}','true'::jsonb)");
    res.status(204).end();
  } catch (error) { next(error); }
});

app.post('/api/audit/view/:documentId', async (req, res, next) => {
  try {
    const found = await findDocument(req.params.documentId, true);
    if (!found) return res.status(404).json({ error: 'Document not found.' });
    if (!canUserPerformAction(req.user.role, 'view', found)) return res.status(403).json(FORBIDDEN);
    await addAudit(makeAudit({ action: 'view', document: found.data, record: found.record_data, notes: 'Opened private document preview.', actor: req.user }));
    res.status(204).end();
  } catch (error) { next(error); }
});

app.post('/api/documents/upload', requireUploader, upload.single('file'), async (req, res, next) => {
  let uploadedKey;
  try {
    if (!req.file) return res.status(400).json({ error: 'A file is required.' });
    const payload = JSON.parse(req.body.payload || '{}');
    const extension = path.extname(req.file.originalname).slice(1).toLowerCase();
    if (!supportedExtensions.has(extension)) return res.status(400).json({ error: 'Unsupported file format.' });
    const policyResult = await pool.query("SELECT value FROM app_settings WHERE key='storage_policy'");
    const policy = policyResult.rows[0]?.value || { maxFileSizeMb: 10, allowedExtensions: [...supportedExtensions].map((ext) => ext.toUpperCase()) };
    if (!policy.allowedExtensions.includes(extension.toUpperCase())) return res.status(400).json({ error: 'File format is disabled by storage policy.' });
    if (req.file.size > policy.maxFileSizeMb * 1024 * 1024) return res.status(413).json({ error: 'File exceeds the configured upload limit.' });

    let person;
    if (payload.newPerson) {
      if (!canManageRecords(req.user.role)) return res.status(403).json(FORBIDDEN);
      const result = await pool.query("SELECT COALESCE(MAX((substring(id from 5))::int), 1200) + 1 AS next_id FROM personnel WHERE id ~ '^EMP-[0-9]+$'");
      const { person: input, error } = readPersonInput(payload.newPerson);
      if (error) return res.status(400).json({ error });
      person = { id: `EMP-${result.rows[0].next_id}`, ...input };
    } else {
      const personResult = await pool.query('SELECT data FROM personnel WHERE id=$1', [payload.personnelId]);
      person = personResult.rows[0]?.data;
    }
    if (!person) return res.status(400).json({ error: 'Personnel was not found.' });

    let recordResult;
    if (payload.recordId) recordResult = await pool.query('SELECT id,personnel_id,certification_id,data FROM training_records WHERE id=$1', [payload.recordId]);
    let record;
    let certification;
    if (recordResult?.rows.length) {
      record = recordResult.rows[0].data;
      const certResult = await pool.query('SELECT data FROM certifications WHERE id=$1', [recordResult.rows[0].certification_id]);
      certification = certResult.rows[0]?.data;
      if (recordResult.rows[0].personnel_id !== person.id) return res.status(400).json({ error: 'Personnel does not match the selected training record.' });
    } else {
      certification = payload.certification;
      const certResult = certification?.id ? await pool.query('SELECT data FROM certifications WHERE id=$1', [certification.id]) : { rows: [] };
      certification = certResult.rows[0]?.data;
      if (!certification) return res.status(400).json({ error: 'Certification was not found.' });
      const id = `TRN-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      record = { id, personnel_id: person.id, employee_name: person.name, employee_role: person.role, department: person.department, training_title: certification.title, training_provider: certification.provider, competency_code: certification.competency_code, completed_date: payload.completedDate, expiry_date: payload.expiryDate || null, document: null, previous_versions: [] };
    }

    const oldResult = await pool.query('SELECT id,s3_key,data FROM documents WHERE training_record_id=$1 AND is_active=TRUE', [record.id]);
    const prior = oldResult.rows[0];
    const access = { personnel_id: person.id, department: person.department ?? record.department };
    if (!payload.newPerson && !canUserPerformAction(req.user.role, prior ? 'replace' : 'upload', access)) return res.status(403).json(FORBIDDEN);
    const docId = `DOC-${crypto.randomUUID()}`;
    const safeName = req.file.originalname.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-120) || 'document';
    uploadedKey = `personnel/${person.id}/training/${record.id}/${crypto.randomUUID()}-${safeName}`;
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: uploadedKey, Body: req.file.buffer, ContentType: req.file.mimetype || 'application/octet-stream', Metadata: { 'document-id': docId, 'personnel-id': person.id, 'training-record-id': record.id } }));

    const document = { id: docId, personnel_id: person.id, training_record_id: record.id, original_filename: req.file.originalname, file_extension: extension.toUpperCase(), category: payload.category, storage_provider: 'rustfs', storage_file_id: uploadedKey, mime_type: req.file.mimetype || 'application/octet-stream', file_size: req.file.size, uploaded_by: req.user.name || process.env.APP_LOGIN_NAME || 'Competency Monitoring Admin', uploaded_at: new Date().toISOString(), is_active: true, version: (prior?.data?.version || 0) + 1, object_url: `/api/documents/${docId}/content`, certificate_number: payload.certificateNumber || undefined, issuing_body: payload.issuingBody || certification.provider };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // New people and records are saved together with the document, so a storage failure leaves nothing behind.
      if (payload.newPerson) await client.query('INSERT INTO personnel (id,data) VALUES ($1,$2)', [person.id, person]);
      if (!recordResult?.rows.length) await client.query('INSERT INTO training_records (id,personnel_id,certification_id,data) VALUES ($1,$2,$3,$4)', [record.id, person.id, certification.id, record]);
      if (prior) await client.query('UPDATE documents SET is_active=FALSE WHERE id=$1', [prior.id]);
      await client.query('INSERT INTO documents (id,training_record_id,s3_key,is_active,data) VALUES ($1,$2,$3,TRUE,$4)', [docId, record.id, uploadedKey, document]);
      record = { ...record, completed_date: payload.completedDate || record.completed_date, expiry_date: payload.expiryDate || record.expiry_date };
      await client.query('UPDATE training_records SET data=$2 WHERE id=$1', [record.id, record]);
      const audit = makeAudit({ action: prior ? 'replace' : 'upload', document, record, notes: payload.notes || `${prior ? 'Replaced with' : 'Uploaded'} ${req.file.originalname}`, actor: req.user });
      await client.query('INSERT INTO audit_entries (id,timestamp,data) VALUES ($1,$2,$3)', [audit.id,audit.timestamp,audit]);
      const notification = { id:`NTF-${crypto.randomUUID()}`, title: prior ? 'Certificate Replaced' : 'Certificate Uploaded', message:`${person.name} (${record.id}): ${req.file.originalname} saved.`, timestamp:new Date().toISOString(), kind:'success', read:false };
      await client.query('INSERT INTO notifications (id,timestamp,data) VALUES ($1,$2,$3)', [notification.id,notification.timestamp,notification]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
    return res.status(201).json({ recordId: record.id, document });
  } catch (error) {
    if (uploadedKey) {
      try { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: uploadedKey })); } catch { /* Keep the original failure. */ }
    }
    next(error);
  }
});

app.get('/api/documents/:documentId/content', async (req, res, next) => {
  try {
    const found = await findDocument(req.params.documentId);
    if (!found) return res.status(404).send('Document not found.');
    if (!canUserPerformAction(req.user.role, 'view', found)) return res.status(403).send(FORBIDDEN.error);
    const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: found.s3_key }));
    res.setHeader('Content-Type', found.data.mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', String(found.data.file_size));
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(found.data.original_filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    object.Body.pipe(res);
  } catch (error) { next(error); }
});

app.get('/api/documents/:documentId/download', async (req, res, next) => {
  try {
    const found = await findDocument(req.params.documentId);
    if (!found) return res.status(404).json({ error: 'Document not found.' });
    if (!canUserPerformAction(req.user.role, 'download', found)) return res.status(403).json(FORBIDDEN);
    const { s3_key: key, data: document, record_data: record } = found;
    const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    await addAudit(makeAudit({ action: 'download', document, record, notes: `Downloaded ${document.original_filename}.`, actor: req.user }));
    res.setHeader('Content-Type', document.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(document.original_filename)}`);
    object.Body.pipe(res);
  } catch (error) { next(error); }
});

app.delete('/api/training-records/:recordId', requireAdmin, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const recordResult = await client.query('SELECT id,data FROM training_records WHERE id=$1 FOR UPDATE', [req.params.recordId]);
    if (!recordResult.rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Training record not found.' }); }
    const record = recordResult.rows[0].data;
    const documents = await client.query('SELECT id,s3_key,data FROM documents WHERE training_record_id=$1 AND deleted_at IS NULL FOR UPDATE', [req.params.recordId]);
    const storageKeys = documents.rows.map((document) => document.s3_key);
    for (const document of documents.rows) {
      const audit = makeAudit({ action: 'delete', document: document.data, record, notes: `Deleted with training record ${req.params.recordId}.`, actor: req.user });
      await client.query('INSERT INTO audit_entries (id,timestamp,data) VALUES ($1,$2,$3)', [audit.id,audit.timestamp,audit]);
    }
    await client.query('DELETE FROM documents WHERE training_record_id=$1', [req.params.recordId]);
    await client.query('DELETE FROM training_records WHERE id=$1', [req.params.recordId]);
    const notification = { id:`NTF-${crypto.randomUUID()}`, title:'Training Record Deleted', message:`${record.training_title} for ${record.employee_name} (${req.params.recordId}) was deleted.`, timestamp:new Date().toISOString(), kind:'warning', read:false };
    await client.query('INSERT INTO notifications (id,timestamp,data) VALUES ($1,$2,$3)', [notification.id,notification.timestamp,notification]);
    await client.query('COMMIT');
    res.status(204).end();
    await deleteStoredObjects(storageKeys);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally { client.release(); }
});

app.delete('/api/personnel/:personnelId', requireAdmin, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const personResult = await client.query('SELECT id,data FROM personnel WHERE id=$1 FOR UPDATE', [req.params.personnelId]);
    if (!personResult.rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Personnel not found.' }); }
    const recordResult = await client.query('SELECT id,data FROM training_records WHERE personnel_id=$1 FOR UPDATE', [req.params.personnelId]);
    const recordById = new Map(recordResult.rows.map((row) => [row.id, row.data]));
    const recordIds = [...recordById.keys()];
    let storageKeys = [];
    if (recordIds.length) {
      const documents = await client.query('SELECT id,training_record_id,s3_key,data FROM documents WHERE training_record_id=ANY($1::text[]) AND deleted_at IS NULL FOR UPDATE', [recordIds]);
      storageKeys = documents.rows.map((document) => document.s3_key);
      for (const document of documents.rows) {
        const record = recordById.get(document.training_record_id);
        const audit = makeAudit({ action: 'delete', document: document.data, record, notes: `Deleted with personnel ${req.params.personnelId}.`, actor: req.user });
        await client.query('INSERT INTO audit_entries (id,timestamp,data) VALUES ($1,$2,$3)', [audit.id,audit.timestamp,audit]);
      }
      await client.query('DELETE FROM documents WHERE training_record_id=ANY($1::text[])', [recordIds]);
      await client.query('DELETE FROM training_records WHERE personnel_id=$1', [req.params.personnelId]);
    }
    await client.query('DELETE FROM personnel WHERE id=$1', [req.params.personnelId]);
    const person = personResult.rows[0].data;
    const notification = { id:`NTF-${crypto.randomUUID()}`, title:'Personnel Deleted', message:`${person.name} (${req.params.personnelId}) and related records were deleted.`, timestamp:new Date().toISOString(), kind:'warning', read:false };
    await client.query('INSERT INTO notifications (id,timestamp,data) VALUES ($1,$2,$3)', [notification.id,notification.timestamp,notification]);
    await client.query('COMMIT');
    res.status(204).end();
    await deleteStoredObjects(storageKeys);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally { client.release(); }
});

app.delete('/api/documents/:documentId', requireAdmin, async (req, res, next) => {
  try {
    let item;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT d.s3_key,d.data,r.id,r.data AS record_data FROM documents d JOIN training_records r ON r.id=d.training_record_id WHERE d.id=$1 AND d.is_active=TRUE AND d.deleted_at IS NULL FOR UPDATE OF d,r', [req.params.documentId]);
      if (!rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Document not found.' }); }
      item = rows[0];
      await client.query('UPDATE documents SET is_active=FALSE,deleted_at=now() WHERE id=$1', [req.params.documentId]);
      const audit = makeAudit({ action: 'delete', document: item.data, record: item.record_data, notes: `Deleted ${item.data.original_filename} from private storage.`, actor: req.user });
      await client.query('INSERT INTO audit_entries (id,timestamp,data) VALUES ($1,$2,$3)', [audit.id,audit.timestamp,audit]);
      const notification = { id:`NTF-${crypto.randomUUID()}`, title:'Certificate Deleted', message:`${item.data.original_filename} was removed from ${item.record_data.employee_name} (${item.record_data.id}).`, timestamp:new Date().toISOString(), kind:'warning', read:false };
      await client.query('INSERT INTO notifications (id,timestamp,data) VALUES ($1,$2,$3)', [notification.id,notification.timestamp,notification]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
    res.status(204).end();
    await deleteStoredObjects([item.s3_key]);
  } catch (error) { next(error); }
});

app.get('/api/import/template', requireAdmin, async (_req, res, next) => {
  try {
    const buffer = await buildTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="competency-import-template.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (error) { next(error); }
});

async function loadImportState(db) {
  const [people, certs, records] = await Promise.all([
    db.query('SELECT data FROM personnel'),
    db.query('SELECT data FROM certifications'),
    db.query('SELECT id,personnel_id,certification_id,data FROM training_records'),
  ]);
  return { personnel: people.rows.map((r) => r.data), certifications: certs.rows.map((r) => r.data), records: records.rows };
}

// POST with ?dryRun=1 to validate and preview; without it the import is applied in one transaction (all or nothing).
app.post('/api/import/excel', requireAdmin, excelUpload.single('file'), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: 'Choose an Excel (.xlsx) file.' });
  if (path.extname(req.file.originalname).toLowerCase() !== '.xlsx') return res.status(400).json({ error: 'Only .xlsx files are supported. In Excel use File > Save As > Excel Workbook (.xlsx).' });
  let parsed;
  try { parsed = await parseWorkbook(req.file.buffer); }
  catch { return res.status(400).json({ error: 'The file could not be read as an Excel workbook.' }); }
  const dryRun = req.query.dryRun === '1';
  if (dryRun) {
    try {
      const { plan, errors } = planImport(parsed, await loadImportState(pool));
      return res.json({ applied: false, summary: summarize(plan), errors: errors.slice(0, 200), errorCount: errors.length });
    } catch (error) { return next(error); }
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE personnel, certifications, training_records IN SHARE ROW EXCLUSIVE MODE');
    const { plan, errors } = planImport(parsed, await loadImportState(client));
    if (errors.length) {
      await client.query('ROLLBACK');
      return res.status(422).json({ applied: false, summary: summarize(plan), errors: errors.slice(0, 200), errorCount: errors.length, error: 'Fix the listed rows before importing.' });
    }
    for (const person of plan.personnel.create) await client.query('INSERT INTO personnel (id,data) VALUES ($1,$2)', [person.id, person]);
    for (const person of plan.personnel.update) await client.query('UPDATE personnel SET data=$2 WHERE id=$1', [person.id, person]);
    for (const cert of plan.certifications.create) {
      cert.id = `CRT-${crypto.randomUUID()}`;
      await client.query('INSERT INTO certifications (id,data) VALUES ($1,$2)', [cert.id, cert]);
    }
    for (const cert of plan.certifications.update) await client.query('UPDATE certifications SET data=$2 WHERE id=$1', [cert.id, cert]);
    for (const entry of plan.training.create) {
      const { personnel: person, certification: cert } = entry;
      const id = `TRN-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const record = { id, personnel_id: person.id, employee_name: person.name, employee_role: person.role, department: person.department, training_title: cert.title, training_provider: cert.provider, competency_code: cert.competency_code, completed_date: entry.completed_date, expiry_date: entry.expiry_date, document: null, previous_versions: [] };
      await client.query('INSERT INTO training_records (id,personnel_id,certification_id,data) VALUES ($1,$2,$3,$4)', [id, person.id, cert.id, record]);
    }
    for (const entry of plan.training.update) {
      await client.query("UPDATE training_records SET data=jsonb_set(data,'{expiry_date}',$2::jsonb) WHERE id=$1", [entry.id, JSON.stringify(entry.expiry_date)]);
    }
    const summary = summarize(plan);
    const notification = { id:`NTF-${crypto.randomUUID()}`, title:'Excel Import Completed', message:`${req.file.originalname}: ${summary.personnel.create} personnel, ${summary.certifications.create} certification(s) and ${summary.training.create} training record(s) added; ${summary.personnel.update + summary.certifications.update + summary.training.update} updated.`, timestamp:new Date().toISOString(), kind:'success', read:false };
    await client.query('INSERT INTO notifications (id,timestamp,data) VALUES ($1,$2,$3)', [notification.id,notification.timestamp,notification]);
    await client.query('COMMIT');
    res.json({ applied: true, summary, errors: [], errorCount: 0 });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally { client.release(); }
});

// ---------- Bulk Upload Certificates ----------
const storage = {
  put: (key, body, contentType, metadata) => s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, Metadata: metadata })),
  get: async (key) => Buffer.from(await (await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body.transformToByteArray()),
  remove: (key) => deleteStoredObjects([key]),
};

async function loadPolicy() {
  const { rows } = await pool.query("SELECT value FROM app_settings WHERE key='storage_policy'");
  return rows[0]?.value || { maxFileSizeMb: 10, allowedExtensions: [...supportedExtensions].map((ext) => ext.toUpperCase()) };
}

app.get('/api/bulk-upload/template', requireAdmin, async (_req, res, next) => {
  try {
    const buffer = await buildManifestTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="bulk-upload-manifest.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (error) { next(error); }
});

// Compares the manifest with the names and sizes of the selected files. Saves nothing.
app.post('/api/bulk-upload/preview', requireAdmin, excelUpload.single('manifest'), async (req, res, next) => {
  try {
    if (!req.file || path.extname(req.file.originalname).toLowerCase() !== '.xlsx') return res.status(400).json({ error: 'Choose an Excel (.xlsx) manifest.' });
    let files;
    try { files = JSON.parse(req.body.files); } catch { files = null; }
    if (!Array.isArray(files) || !files.every((file) => typeof file?.name === 'string' && Number.isFinite(file.size))) return res.status(400).json({ error: 'The list of selected files is invalid.' });
    const rows = await parseManifest(req.file.buffer);
    const [policy, records] = await Promise.all([
      loadPolicy(),
      pool.query(`SELECT r.id, p.data->>'name' AS employee_name, c.data->>'competency_code' AS competency_code, r.data->>'completed_date' AS completed_date,
                         EXISTS (SELECT 1 FROM documents d WHERE d.training_record_id=r.id AND d.is_active) AS has_document
                    FROM training_records r JOIN personnel p ON p.id=r.personnel_id JOIN certifications c ON c.id=r.certification_id`),
    ]);
    res.json(matchManifest({ rows, files, records: records.rows, policy }));
  } catch (error) { next(error); }
});

app.post('/api/bulk-upload/file', requireAdmin, upload.single('file'), async (req, res, next) => {
  try {
    const recordId = String(req.body?.recordId || '');
    const fileName = path.basename(String(req.body?.fileName || '')).slice(0, 255);
    if (!req.file || !recordId || !fileName) return res.status(400).json({ error: 'A file, its name and a training record are required.' });
    res.json(await attachCertificate({
      pool, storage, makeAudit, policy: await loadPolicy(), actor: req.user, recordId, fileName,
      buffer: req.file.buffer, replaceExisting: req.body.replaceExisting === 'true',
    }));
  } catch (error) { next(error); }
});

// One summary notification per run instead of one per file.
app.post('/api/bulk-upload/finish', requireAdmin, async (req, res, next) => {
  try {
    const [saved, failed] = [req.body?.saved, req.body?.failed];
    if (![saved, failed].every((n) => Number.isInteger(n) && n >= 0)) return res.status(400).json({ error: 'Invalid upload summary.' });
    await addNotification('Bulk Upload Completed', `${saved} certificate(s) saved, ${failed} failed. Uploaded by ${req.user.name}.`, failed ? 'warning' : 'success');
    res.status(204).end();
  } catch (error) { next(error); }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

app.use(express.static(path.join(__dirname, '../dist'), { index: false, maxAge: '1h' }));
app.get('*', (_req, res) => res.sendFile(path.join(__dirname, '../dist/index.html')));

app.use((error, req, res, _next) => {
  if (error?.code === '23505' && error.constraint === NIK_INDEX && !res.headersSent) return res.status(409).json({ error: 'That NIK is already used by another person.' });
  if (error instanceof UploadError && !res.headersSent) return res.status(error.status).json({ error: error.message, code: error.code });
  logError(`Request ${req.id} failed: ${req.method} ${req.originalUrl} (user ${req.user?.userId || 'none'})`, error);
  if (res.headersSent) return;
  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'File exceeds the upload limit.' });
  }
  const reference = req.user?.role === 'hr_admin' ? ` Request ID: ${req.id}` : '';
  res.status(500).json({ error: `The request could not be completed.${reference}`, requestId: req.id });
});

async function start() {
  requireAdminSetup();
  await pool.query('SELECT 1');
  await ensureSchema();
  await migratePersonnelNik({
    pool,
    storage: { ...storage, put: async (...args) => { await ensureBucket(); return storage.put(...args); } },
  });
  await ensureInitialAdmin();
  await seedInitialData();
  try {
    await checkStorage();
    console.log(`Storage check passed: ${process.env.RUSTFS_ENDPOINT}, bucket ${bucket} (write, read, delete).`);
  } catch (error) {
    // Keep serving (records can still be listed and deleted); file upload/download will fail until storage is fixed.
    logError(`Storage check failed for ${process.env.RUSTFS_ENDPOINT}, bucket ${bucket}: check RUSTFS_ENDPOINT, RUSTFS_ACCESS_KEY and RUSTFS_SECRET_KEY`, error);
  }
  app.listen(PORT, '0.0.0.0', () => console.log(`Competency Monitoring listening on ${PORT}`));
}

start().catch((error) => {
  console.error('Startup failed:', error?.message || error);
  process.exit(1);
});
import 'dotenv/config';
