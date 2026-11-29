# Deployment notes

The full step-by-step server guide is in [README.md §4](README.md#4-production-deployment-one-linux-server).
This file collects the extra rules for the production server (v1.22.1).

## Backend: remove dev dependencies after the build

`npm ci` installs everything, including the dev tools needed for `npm run build` (TypeScript, Nest CLI) and for the
seed (`ts-node`). Once these steps are done, remove the dev dependencies on the server:

```bash
cd /opt/bbs-meeting/app/backend
npm ci
npm run build
npm run migration:run:prod      # uses dist/ and typeorm (a normal dependency): works after the prune too
npm run seed                    # only when needed (first install, new officer list) — BEFORE the prune
npm prune --omit=dev            # last step: only runtime packages stay in node_modules
```

- `npm run seed` and `npm run users:apply-default-password` run through `ts-node`, a dev dependency. Run them
  **before** `npm prune --omit=dev`. Later, run `npm ci` again first (it brings the dev tools back), then prune again.
- On every update (README §4.10, step 4) the order is the same: `npm ci` → `npm run build` →
  `npm run migration:run:prod` → `npm prune --omit=dev`.
- Production dependencies are checked with `npm audit --omit=dev` (state in `docs/progress/v1.22.1.md`).

## Test tools never run on the server

- `vitest` (frontend unit tests), `jest` and `@playwright/test` are dev dependencies only. They are not started on the
  server and are not part of any production build: the backend `dist/` contains no tests, and the frontend
  `.next/standalone` output contains no `e2e/`, `tests/` or test runner.
- The open `npm audit` findings in `vitest` therefore do not reach production (frontend `npm audit --omit=dev`: 0).
