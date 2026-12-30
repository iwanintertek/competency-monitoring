// Command Center connector (/hub-api/v1): account management, notification feed and daily summary.
// Enabled only when HUB_KEY is set. Every request must carry an HMAC-SHA256 signature:
//   canonical = `${timestamp}\n${nonce}\n${METHOD}\n${path+query}\n${sha256hex(body)}`
//   headers   : X-Hub-Timestamp (unix seconds), X-Hub-Nonce, X-Hub-Signature (hex)
import crypto from 'node:crypto';
import express from 'express';
import { EXPIRING_DAYS, getDaysRemaining, getToday, getValidityStatus } from '../shared/certificate-status.js';

const WINDOW_SEC = 300;
const ROLES = [
  { value: 'hr_admin', label: 'HR Admin' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'employee_self', label: 'Karyawan' },
  { value: 'auditor', label: 'Auditor' },
];

export function createHubRouter({ pool, hashPassword, onUserChanged = () => {} }) {
  const KEY = process.env.HUB_KEY || '';
  const PUBLIC_URL = process.env.PUBLIC_URL || 'https://petro-manpower.vectorsync.web.id';
  const seen = new Map();

  function nonceUsed(nonce) {
    const now = Date.now();
    for (const [n, exp] of seen) if (exp < now) seen.delete(n);
    if (seen.has(nonce)) return true;
    seen.set(nonce, now + WINDOW_SEC * 2000);
    return false;
  }

  function verify(req, res, next) {
    if (!KEY) return res.status(404).json({ error: 'Not found' });
    const ts = Number(req.get('x-hub-timestamp'));
    const nonce = String(req.get('x-hub-nonce') || '');
    const sig = String(req.get('x-hub-signature') || '');
    if (!ts || Math.abs(Date.now() / 1000 - ts) > WINDOW_SEC || !/^[\w-]{16,64}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) {
      return res.status(401).json({ error: 'Invalid signature.' });
    }
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const canonical = `${ts}\n${nonce}\n${req.method}\n${req.originalUrl}\n${crypto.createHash('sha256').update(body).digest('hex')}`;
    const expected = crypto.createHmac('sha256', KEY).update(canonical).digest();
    const given = Buffer.from(sig, 'hex');
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      return res.status(401).json({ error: 'Invalid signature.' });
    }
    if (nonceUsed(nonce)) return res.status(401).json({ error: 'Request already used.' });
    try {
      req.json = body.length ? JSON.parse(body.toString('utf8')) : {};
    } catch {
      return res.status(400).json({ error: 'Invalid JSON.' });
    }
    next();
  }

  const fail = (res, status, error) => res.status(status).json({ error });
  const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
  const publicUser = (u) => ({
    id: u.id, username: u.username, name: u.display_name, role: u.role, active: u.is_active,
    created_at: new Date(u.created_at).toISOString(), last_login_at: null,
  });
  const activeAdmins = async () => (await pool.query("SELECT count(*)::int AS n FROM app_users WHERE role='hr_admin' AND is_active")).rows[0].n;

  const router = express.Router();
  router.use(express.raw({ type: '*/*', limit: '256kb' }));
  router.use(verify);

  router.get('/v1/health', (_req, res) => res.json({ ok: true, app: 'competency-monitoring', version: 1 }));

  router.get('/v1/meta', (_req, res) => res.json({
    app: 'competency-monitoring',
    name: 'Competency Monitoring',
    url: PUBLIC_URL,
    roles: ROLES,
    features: { users: { list: true, create: true, update: true, deactivate: true, reset_password: true }, notifications: true, summary: true },
  }));

  // ---------- Accounts ----------
  router.get('/v1/users', wrap(async (_req, res) => {
    const { rows } = await pool.query('SELECT * FROM app_users ORDER BY is_active DESC, display_name');
    res.json(rows.map(publicUser));
  }));

  router.post('/v1/users', wrap(async (req, res) => {
    const { username, name, role, password } = req.json;
    const uname = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,64}$/.test(uname)) return fail(res, 400, 'Username 3–64 karakter: huruf kecil, angka, titik, minus, garis bawah.');
    if (!String(name || '').trim() || String(name).length > 120) return fail(res, 400, 'Nama wajib diisi (maks. 120 karakter).');
    if (!ROLES.some((r) => r.value === role)) return fail(res, 400, 'Peran tidak valid.');
    if (String(password || '').length < 8) return fail(res, 400, 'Password minimal 8 karakter.');
    try {
      const { rows } = await pool.query(
        'INSERT INTO app_users (id,username,display_name,password_hash,role) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [crypto.randomUUID(), uname, String(name).trim(), hashPassword(String(password)), role],
      );
      res.status(201).json(publicUser(rows[0]));
    } catch (e) {
      if (e.code === '23505') return fail(res, 409, 'Username sudah dipakai.');
      throw e;
    }
  }));

  router.patch('/v1/users/:id', wrap(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM app_users WHERE id=$1', [req.params.id]);
    const u = rows[0];
    if (!u) return fail(res, 404, 'Pengguna tidak ditemukan.');
    const { name, role, active } = req.json;
    const nextRole = role === undefined ? u.role : role;
    const nextActive = active === undefined ? u.is_active : !!active;
    if (!ROLES.some((r) => r.value === nextRole)) return fail(res, 400, 'Peran tidak valid.');
    if (name !== undefined && (!String(name).trim() || String(name).length > 120)) return fail(res, 400, 'Nama wajib diisi (maks. 120 karakter).');
    if (u.role === 'hr_admin' && u.is_active && (nextRole !== 'hr_admin' || !nextActive) && (await activeAdmins()) <= 1) {
      return fail(res, 400, 'Harus ada minimal satu HR Admin aktif.');
    }
    const { rows: out } = await pool.query(
      'UPDATE app_users SET display_name=$2, role=$3, is_active=$4 WHERE id=$1 RETURNING *',
      [u.id, name === undefined ? u.display_name : String(name).trim(), nextRole, nextActive],
    );
    onUserChanged(u.id);
    res.json(publicUser(out[0]));
  }));

  router.post('/v1/users/:id/reset-password', wrap(async (req, res) => {
    const password = String(req.json.password || '');
    if (password.length < 8) return fail(res, 400, 'Password minimal 8 karakter.');
    const { rowCount } = await pool.query('UPDATE app_users SET password_hash=$2 WHERE id=$1', [req.params.id, hashPassword(password)]);
    if (!rowCount) return fail(res, 404, 'Pengguna tidak ditemukan.');
    onUserChanged(req.params.id);
    res.json({ ok: true });
  }));

  // ---------- Notifications (cursor = "<ISO timestamp>|<id>") ----------
  router.get('/v1/notifications', wrap(async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 200, 500);
    let rows;
    if (req.query.since === undefined) {
      ({ rows } = await pool.query('SELECT id, timestamp, data FROM notifications ORDER BY timestamp DESC, id DESC LIMIT 50'));
      rows.reverse();
    } else {
      const [ts, id] = String(req.query.since).split('|');
      const sinceTs = ts && !Number.isNaN(Date.parse(ts)) ? ts : '1970-01-01T00:00:00Z';
      ({ rows } = await pool.query(
        'SELECT id, timestamp, data FROM notifications WHERE (timestamp, id) > ($1::timestamptz, $2) ORDER BY timestamp, id LIMIT $3',
        [sinceTs, id || '', limit],
      ));
    }
    const last = rows[rows.length - 1];
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        level: r.data?.kind === 'warning' ? 'warning' : 'info',
        kind: r.data?.kind || 'info',
        title: r.data?.title || 'Notifikasi',
        message: r.data?.message || '',
        url: `${PUBLIC_URL}/`,
        created_at: new Date(r.timestamp).toISOString(),
        read: !!r.data?.read,
      })),
      cursor: last ? `${new Date(last.timestamp).toISOString()}|${last.id}` : String(req.query.since ?? ''),
      has_more: req.query.since !== undefined && rows.length === limit,
    });
  }));

  // ---------- Daily summary ----------
  router.get('/v1/summary', wrap(async (_req, res) => {
    const { rows } = await pool.query(`
      SELECT tr.id,
             COALESCE(p.data->>'name', tr.data->>'employee_name') AS employee,
             COALESCE(c.data->>'title', tr.data->>'training_title') AS title,
             NULLIF(tr.data->>'expiry_date', '') AS expiry,
             EXISTS (SELECT 1 FROM documents d WHERE d.training_record_id = tr.id AND d.is_active AND d.deleted_at IS NULL) AS has_doc
        FROM training_records tr
        LEFT JOIN personnel p ON p.id = tr.personnel_id
        LEFT JOIN certifications c ON c.id = tr.certification_id
       WHERE COALESCE(p.data->>'status', 'active') <> 'inactive'`);
    const today = getToday();
    const days = (iso) => getDaysRemaining(iso, today);
    const withExpiry = rows.filter((r) => r.expiry && !Number.isNaN(Date.parse(r.expiry)));
    const expired = withExpiry.filter((r) => getValidityStatus(r.expiry, today) === 'expired').sort((a, b) => days(a.expiry) - days(b.expiry));
    const expiring = withExpiry.filter((r) => getValidityStatus(r.expiry, today) === 'expiring').sort((a, b) => days(a.expiry) - days(b.expiry));
    const missing = rows.filter((r) => !r.has_doc);
    const [{ rows: pc }, { rows: nc }] = await Promise.all([
      pool.query('SELECT count(*)::int AS n FROM personnel WHERE COALESCE(data->>\'status\', \'active\') <> \'inactive\''),
      pool.query("SELECT count(*)::int AS n FROM notifications WHERE COALESCE((data->>'read')::boolean, false) = false"),
    ]);
    const lvl = (n, bad = 'warning') => (n > 0 ? bad : 'ok');
    res.json({
      app: 'competency-monitoring',
      generated_at: new Date().toISOString(),
      metrics: [
        { key: 'expired', label: 'Sertifikat kedaluwarsa', value: expired.length, level: lvl(expired.length, 'critical') },
        { key: 'expiring', label: `Sertifikat habis ≤${EXPIRING_DAYS} hari`, value: expiring.length, level: lvl(expiring.length) },
        { key: 'missing_document', label: 'Training tanpa dokumen', value: missing.length, level: lvl(missing.length) },
        { key: 'records', label: 'Total catatan training', value: rows.length, level: 'info' },
        { key: 'personnel', label: 'Jumlah personel aktif', value: pc[0].n, level: 'info' },
        { key: 'unread', label: 'Notifikasi belum dibaca', value: nc[0].n, level: lvl(nc[0].n, 'info') },
      ],
      highlights: [
        ...expired.slice(0, 3).map((r) => `${r.employee} — ${r.title}: kedaluwarsa ${-days(r.expiry)} hari lalu`),
        ...expiring.slice(0, 3).map((r) => `${r.employee} — ${r.title}: habis dalam ${days(r.expiry)} hari`),
      ],
    });
  }));

  router.use((_req, res) => fail(res, 404, 'Not found'));
  router.use((err, _req, res, _next) => {
    console.error('[hub-api]', err?.message || err);
    fail(res, 500, 'Internal error.');
  });
  return router;
}
