# Competency Monitoring

## Local development

Requirements: Node.js 22 or newer.

```sh
npm ci --legacy-peer-deps
# Configure `.env` from `.env.example` and point it at PostgreSQL and RustFS.
npm run dev:api
# In a second terminal:
npm run dev
# Type-check and tests:
npm run lint
npm test
```

## Production deployment

This repository is configured for Dokploy and builds as a Docker image:

- Dockerfile: `Dockerfile` (Vite build served by the Node.js API)
- Build context: repository root (`.`)
- Production branch: `main`
- Container port: `3000`
- Domain: `petro-manpower.vectorsync.web.id`
- Legacy domain: `competencymonitoring.vector-intertek.web.id` (301 redirect to the new domain, path and query preserved, via a Dokploy redirect rule on the application)

Dokploy project: `competency-monitoring`, environment: `production`, application: `competency-monitoring-web`.
Pushes to `main` should trigger deployments after its GitHub provider is connected in Dokploy.

The service runs the React app and an authenticated Express API in one container. PostgreSQL stores personnel, certifications, training records, user accounts, policy, notifications, and audit metadata. Private uploads are stored in the S3-compatible RustFS bucket `competency-monitoring-media` and streamed through authenticated API routes.

Admins can add application accounts from **User Management** with a password of at least 4 characters. Account passwords are stored as scrypt hashes. Admins can delete an individual training record or a personnel entry; attached RustFS files are removed and audit history is retained. Both actions require an in-app confirmation.

**Bulk Upload Certificates** (HR & Training Admin only) attaches many PDF, JPG, JPEG or PNG files to existing training records. An `.xlsx` manifest with File Name, Employee Name, Competency Code and Completed Date decides where each file goes; anything that does not match exactly one file and one record is reported and never uploaded. Repeating an upload is safe: a file whose content is already attached to the record is left as is.

Personnel have an optional, unique **NIK** (text, so `070050` keeps its zero) next to the internal Employee ID, which stays the key. Excel import matches people by Employee ID, then NIK, then Name, and rejects rows where these contradict each other. **Inactive** personnel keep all their data but are left out of summaries.

The first start with the NIK feature saves a verified snapshot of all tables to the private bucket (`backups/<time>-before-nik-<id>.json.gz`, key written to the server log) and only then adds the unique NIK index. If the backup fails, the server does not start and nothing is migrated. The backup includes password hashes, so keep it private.

"Today", days remaining and certificate status are defined once in `shared/certificate-status.js` (calendar dates in Asia/Jakarta) and used by both the frontend and the server.

Dokploy provisions the PostgreSQL resource in the `production` environment and injects its connection string, RustFS endpoint and credentials, and generated admin login into the application's environment. The local `.env.dokploy` file contains deployment credentials and is ignored by Git; never commit it. `.env.example` contains placeholders for local development only.

`RUSTFS_ENDPOINT` must use the unique container name of this app's RustFS (`http://inve-infra-o8rn9s-rustfs-1:9000`), not `http://rustfs:9000`: many projects on `dokploy-network` share the alias `rustfs`, so that name can reach another project's storage. At startup the server writes, reads and deletes a small object and logs `Storage check passed` or `Storage check failed`. Failed requests are logged in full under the request ID that admins see in the error message.

The first database initialization imports personnel, catalog, and training metadata from the sample data. The old sample certificate files were not present as real files, so they are initialized as missing documents. New uploads are stored in RustFS.
