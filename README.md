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
- Domain: `competency-monitoring.vector-intertek.web.id`

Dokploy should be connected to the `iwanintertek/competency-monitoring` GitHub repository. Pushes to `main` can then trigger deployments. Runtime secrets belong in Dokploy's application environment; do not commit `.env.local` or other secret files.
