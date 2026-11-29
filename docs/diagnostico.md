# Diagnóstico e linha de base (antes de qualquer mudança)

Registro da subida do legado exatamente como o README original mandava, antes de editar o Balcão.

- Data: 2026-11-29, WSL2 Ubuntu (kernel Linux), Docker 28.4.0, Node.js 24.22.3 (LTS), npm 11.19.1.
- Commit base (upstream `devfullcycle/mba-ia-desafio-harness-legado`, `main`): `e515681c6173ac8e22b46f5ca3cadf052adc2c71`.
- Primeira tentativa com Node 26.13.1 (LTS mais recente instalada pelo nvm): `node: error while loading shared libraries: libatomic.so.1`. A distro não tinha a biblioteca e não havia `sudo`, então a linha de base usou Node 24 LTS.

## Subida pelo README original (6 passos, 3 terminais)

| Passo | Resultado |
|---|---|
| `docker compose up -d` | Postgres 16 na 5432, projeto Compose `mba-ia-desafio-harness-legado` (nome da pasta), volume `pgdata` |
| `cd api && npm install && cp .env.example .env` | ok; `npm install` reescreveu `api/package-lock.json` (e depois `web/` e `blackbox/`) |
| `npx prisma migrate deploy && npm run seed` | 4 migrations; `seed ok`; banco com 3 usuários, 3 chamados, 3 respostas |
| `npm run seed` de novo | **falha**: `Unique constraint failed on the fields: (email)` |
| `npm run dev` (API) | porta 4000 fixa; `GET /api/health` → `{"status":"ok","db":"ok"}` |
| `npm run worker` | triagem a cada 2000 ms |
| `cd web && npm install && npm run dev` | Vite na 5173 com `strictPort` |
| Login `cliente@balcao.dev` | 200 com token |
| `npm test` (api) | 4 arquivos, 33 testes, todos passam, sem banco |
| `cd blackbox && npm install && npm test` | 8 arquivos, **51/51** passam (triagem fake em cerca de 2 s) |

Ao derrubar matando só o PID do `npm run dev`/`npm run worker`, os filhos `tsx` continuaram vivos em outros grupos de processo e precisaram ser encerrados à parte. Por isso o `npm run down` mata o grupo inteiro que a subida criou.

## O que o `CLAUDE.md` original dizia e não existia

| Instrução | Realidade |
|---|---|
| `npm run migrate` (4 vezes) | não existe script `migrate`; o certo é `npx prisma migrate deploy` |
| `api/src/controllers/`, `api/src/middlewares/` | não existem; rotas ficam em `api/src/http/routes/` e middlewares em `api/src/http/middlewares/` |
| `api/tests/` e "nunca coloque teste dentro de `src/`" | testes unitários ficam em `api/src/**/*.test.ts`; integração em `api/test/integration/` |
| `web/src/store/` | não existe |
| "use o axios" | `axios` estava declarado mas nenhum arquivo o usa (o front usa `fetch`) |
| "use `any` para não travar" / "`kill -9` na porta" / "nunca mude as portas" / "nunca rode a seed duas vezes" | contrário ao harness (G2, isolamento por cópia, seed idempotente) |

## Pontos de conflito entre cópias

- Portas fixas: API 4000 (`api/src/main.ts`, `.env.example`), front 5173 (`web/vite.config.ts` com `strictPort`), Postgres 5432 (`docker-compose.yml`).
- Endereços fixos: CORS `http://localhost:5173` (`api/src/http/app.ts`); front cai em `http://localhost:4000` em `web/src/api/client.ts`, `web/src/api/tickets.ts` e `web/src/pages/TicketDetailPage.tsx`.
- Anexos em `/tmp/balcao/uploads` (`.env.example` e padrão de `attachment-service.ts`): compartilhados entre cópias e apagados no reboot.
- Compose sem nome de projeto explícito: duas cópias com a mesma pasta final dividiriam container e volume.
- Seed com `create`: segunda subida quebra.

## Violações das invariantes no legado (primeira rodada dos gates: 68 linhas)

- G2: `any` explícito em http, repositories, services, testes e páginas do front; `catch (err)` sem uso; bloco vazio em `vitest.integration.config.mts`.
- G4: as cinco rotas importavam repositórios ou `repositories/prisma`.
- G5: `process.env` em `http/middlewares/auth.ts`, `http/routes/tickets.ts`, `integrations/ai-client.ts`, `jobs/triage-worker.ts`, `main.ts` e `services/attachment-service.ts`; `import.meta.env` em três arquivos do front.
- G6: `attachment-service.ts` importava o tipo `Request` do Express e `http/errors`; `ticket-service.ts` e dois testes importavam `http/errors`.
- G7: `http/routes/tickets.ts` importava `openai`.
- G8: `web/src/api/tickets.ts` e `web/src/pages/TicketDetailPage.tsx` importavam tipos de `api/src/domain/ticket.ts` (`import type`).
- G9: ciclo `services/ticket-service.ts` ↔ `services/notification-service.ts`.
- G10: `api/src/utils/legacy-sla.ts` sem uso; `lodash` (api) e `axios` (web) sem uso; exports e tipos sem uso (`PAGE_SIZE`, `calculateSlaDeadline`, `toTicketJson`, `suggestReply`, classes `Prisma*Repository`, `NewAttachment`, `Role`, `TriageStatus`, `ApiError`, `formatCurrency`).
- R1: as URLs fixas acima. R2: `new PrismaClient()` no worker.
