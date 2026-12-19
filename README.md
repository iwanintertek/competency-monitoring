# Competency Monitoring

## Local development

Requirements: Node.js 22 or newer.

```sh
npm ci --legacy-peer-deps
# Configure `.env` from `.env.example` and point it at PostgreSQL and RustFS.
npm run dev:api
# In a second terminal:
npm run dev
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

Dokploy provisions the PostgreSQL resource in the `production` environment and injects its connection string, RustFS endpoint and credentials, and generated admin login into the application's environment. The local `.env.dokploy` file contains deployment credentials and is ignored by Git; never commit it. `.env.example` contains placeholders for local development only.

The first database initialization imports personnel, catalog, and training metadata from the sample data. The old sample certificate files were not present as real files, so they are initialized as missing documents. New uploads are stored in RustFS.
