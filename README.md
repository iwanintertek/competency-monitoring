# Competency Monitoring

## Local development

Requirements: Node.js 22 or newer.

```sh
npm ci --legacy-peer-deps
npm run dev
```

## Production deployment

This repository is configured for Dokploy and builds as a Docker image:

- Dockerfile: `Dockerfile` (Vite build served by Nginx)
- Build context: repository root (`.`)
- Production branch: `main`
- Container port: `80`
- Domain: `competencymonitoring.vector-intertek.web.id`

Dokploy project: `competency-monitoring`, environment: `production`, application: `competency-monitoring-web`.
Pushes to `main` should trigger deployments after its GitHub provider is connected in Dokploy.

The Dokploy API URL and API key belong in the ignored local `.env.dokploy` file. Never commit that file. Runtime secrets belong in the Dokploy application's environment, not in the frontend bundle.
