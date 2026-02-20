# JobRadar

Plataforma local para descobrir vagas no GitHub, priorizar oportunidades e gerar rascunhos de e-mail com segurança.

## Visao geral

O JobRadar combina coleta automatica, classificacao de vagas e um painel web para acelerar candidaturas sem abrir mao de controle manual.

- API: Fastify + TypeScript + Prisma
- Frontend: React + Vite + TypeScript
- Banco: SQLite local (`apps/api/prisma/dev.db`)
- Agendamento: `node-cron`
- E-mail: geracao via `codex exec` e criacao de rascunho no Gmail MCP

## Fluxo principal

1. Executa sync periodico (ou manual) de oportunidades.
2. Classifica e ranqueia com preset `QUEUE_FAST`.
3. Permite revisar vaga e gerar texto do e-mail.
4. Cria apenas rascunho no Gmail para revisao humana.

## Arquitetura do workspace

- `apps/api`: backend Fastify + Prisma
- `apps/web`: dashboard React
- `cv/`: curriculos e anexos locais
- `profile.json`: perfil usado no fluxo de e-mail

## Requisitos

- Node.js 20+
- `pnpm`
- `codex` CLI autenticado
- Smithery CLI autenticado com conexao Gmail MCP ativa

## Setup rapido

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Ambientes locais:

- Web: `http://localhost:5173`
- API: `http://localhost:3001`

## Scripts importantes

- `pnpm dev`: sobe API + Web
- `pnpm build`: build completo do workspace
- `pnpm test`: testes da API (`node:test`)
- `pnpm db:generate`: gera Prisma Client
- `pnpm db:migrate`: aplica migrations
- `pnpm db:seed`: popula dados iniciais
- `pnpm db:backfill:intl`: ajuste pontual em dados internacionais
- `pnpm db:dedupe:br`: deduplicacao BR

## Variaveis de ambiente (API)

Principais chaves em `apps/api/.env`:

- `GITHUB_TOKEN`
- `DATABASE_URL`
- `SYNC_CRON`
- `LOOKBACK_DAYS`
- `CREATED_LOOKBACK_DAYS`
- `UPDATED_LOOKBACK_DAYS`
- `SYNC_PAGE_SIZE`
- `GMAIL_MCP_CONNECTION_ID`
- `CODEX_TIMEOUT_MS`
- `SEND_MAX_PER_HOUR`
- `SEND_MAX_PER_DAY`

## Endpoints

- `GET /api/health`
- `GET /api/opportunities`
- `GET /api/opportunities/:id`
- `PATCH /api/opportunities/:id`
- `POST /api/sync/run`
- `POST /api/sync/run-intl`
- `GET /api/sync/runs`
- `GET /api/profile`
- `POST /api/email/generate`
- `POST /api/email/send`

## Seguranca do fluxo de e-mail

- Nao existe auto-envio.
- `POST /api/email/send` cria rascunho apenas.
- Revisao humana e obrigatoria antes do envio final.

## Notas de desenvolvimento

- Projeto em TypeScript com modo estrito.
- No backend (`apps/api`), imports relativos devem usar extensao `.js`.
- `dist/` e banco local sao artefatos de ambiente e nao devem ser versionados.

## Licenca

Uso interno/local, conforme politicas do seu ambiente.
