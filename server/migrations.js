import crypto from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

const TABLES = ['personnel', 'certifications', 'training_records', 'documents', 'audit_entries', 'notifications', 'app_settings', 'app_users'];
export const NIK_INDEX = 'personnel_nik_unique';

/** Writes every table, as one consistent snapshot, to private storage and reads it back before returning its key. */
export async function backupDatabase({ pool, storage, reason }) {
  const client = await pool.connect();
  const parts = [];
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const table of TABLES) {
      const { rows } = await client.query(`SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb)::text AS data FROM ${table} t`);
      parts.push(`${JSON.stringify(table)}:${rows[0].data}`);
    }
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
  const content = `{${parts.join(',')}}`;
  const key = `backups/${new Date().toISOString().replace(/[:.]/g, '-')}-${reason}-${crypto.randomUUID().slice(0, 8)}.json.gz`;
  await storage.put(key, gzipSync(content), 'application/gzip', {});
  if (gunzipSync(await storage.get(key)).toString('utf8') !== content) throw new Error(`Backup ${key} could not be verified.`);
  return key;
}

/** Adds the unique NIK index. Existing rows are not changed. Databases with data are backed up first; no backup, no migration. */
export async function migratePersonnelNik({ pool, storage, log = console.log }) {
  const { rows: [state] } = await pool.query('SELECT to_regclass($1) IS NOT NULL AS done, EXISTS (SELECT 1 FROM personnel) AS has_data', [NIK_INDEX]);
  if (state.done) return;
  if (state.has_data) log(`Database backup before NIK migration saved and verified: ${await backupDatabase({ pool, storage, reason: 'before-nik' })}`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS ${NIK_INDEX} ON personnel (upper(data->>'nik')) WHERE COALESCE(data->>'nik', '') <> ''`);
  log('Migration applied: unique NIK index.');
}
