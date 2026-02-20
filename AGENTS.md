# Repository Guidelines

## Project Structure & Module Organization
This repo is a `pnpm` workspace (`pnpm-workspace.yaml`) with two apps under `apps/`.
- `apps/api`: Fastify + Prisma backend. Main code is in `src/` (`routes/`, `services/`, `utils/`, `lib/`), with schema/migrations/seed scripts in `prisma/`.
- `apps/web`: Vite + React frontend. Main code is in `src/` (`api/`, `types/`, `App.tsx`, `styles.css`).
- `cv/`: local CV assets used by profile/email flows.
- `dist/` folders are build outputs; do not edit them manually.

## Build, Test, and Development Commands
- `pnpm install`: install all workspace dependencies.
- `pnpm dev`: run API and web together (API `:3001`, web `:5173`).
- `pnpm build`: build all workspace packages.
- `pnpm test`: run API tests (`node:test` via `tsx`).
- `pnpm db:generate`, `pnpm db:migrate`, `pnpm db:seed`: Prisma client, migrations, and seed data.
- `pnpm db:backfill:intl`, `pnpm db:dedupe:br`: one-off data maintenance scripts.

## Coding Style & Naming Conventions
- Language: TypeScript (strict mode enabled in both apps).
- Follow existing style: 2-space indentation, single quotes, semicolons.
- Backend filenames use kebab-case (example: `sync-service.ts`); React components use PascalCase (example: `App.tsx`).
- In `apps/api`, keep NodeNext-compatible relative imports with `.js` extension in TS source (example: `import { healthRoutes } from './routes/health.js';`).
- No dedicated ESLint/Prettier config is present; keep changes consistent with adjacent code.

## Testing Guidelines
- Framework: Node’s built-in test runner (`node --test`) in `apps/api`.
- Test files use `*.test.ts` and live near target modules (example: `apps/api/src/utils/derive.test.ts`).
- Cover classification, scoring, and sync/email edge cases when behavior changes.
- Before PRs: run `pnpm test` and `pnpm build`.

## Commit & Pull Request Guidelines
- Git history is not available in this workspace snapshot; use Conventional Commits (example: `feat(api): add sync run diagnostics`).
- Keep commits focused by concern (API, web UI, Prisma migration).
- PRs should include purpose, key changes, commands run, and screenshots for UI changes.
- If Prisma schema/migrations change, document migration/seed/backfill steps in the PR.

## Security & Configuration Tips
- Start from `apps/api/.env.example` and `apps/web/.env.example`; never commit secrets.
- Treat `apps/api/prisma/dev.db` as local-only development data.
- Preserve the draft-only email safety flow (no automatic sends).
