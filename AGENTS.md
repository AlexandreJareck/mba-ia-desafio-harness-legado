# AGENTS.md

Balcão: central de chamados. API Express + Prisma (`api/`), worker de triagem (processo separado), front React + Vite (`web/`). Responda em português.

## Subir, derrubar, gates (sempre na raiz da cópia/worktree)

- `npm run up`: instala (`npm ci`), sobe Postgres, migra, roda a seed e inicia API, worker e front desta cópia, com portas próprias. Pode rodar de novo sem derrubar. A saída informa API, front, banco e pasta de anexos: use esses endereços, nunca 4000/5173/5432 de cabeça.
- `npm run down`: derruba só o que o `up` desta cópia iniciou. Os dados ficam.
- `npm run gates`: G1-G10 + R1/R2. A lista final traz `ID arquivo (detalhe)`. Corrija até aparecer `Gates: tudo passou`.
- Unitários: `cd api && npm test` (sem banco). Caixa-preta, com a cópia no ar: `cd blackbox && npm ci && API_URL=<API do up> npm test`.
- Logs de cada processo: `.balcao/logs/`. Estado (portas, pids): `.balcao/state.json`.
- Nova worktree: `git worktree add ../<nome>` e depois `npm run up` dentro dela. Cada uma tem banco, portas, anexos e worker próprios.

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

IA em modo fake por padrão (`AI_MODE=fake`). `[falha-ia]` no título força falha de triagem.

## Regras de camada (os gates barram)

- `api/src/http/` só fala com `services/` e `domain/`: nada de `@prisma/client` nem `repositories/` (G4).
- `api/src/services/` não conhece `express`, `multer` nem `http/`, nem só tipo (G6). Erro de negócio: `AppError` de `api/src/domain/errors.ts`.
- `process.env` só em `api/src/config/` (nem apelido de `process`, nem `node:process`); `import.meta.env` só em `web/src/config/` (G5). Injete valores pela raiz de composição (`api/src/main.ts`, `api/src/jobs/triage-worker.ts`).
- `openai` só em `api/src/integrations/` (G7). `web/` nunca importa `api/`, nem tipos (G8). Sem ciclos (G9).
- Sem código morto: arquivo, export, tipo ou dependência sem uso falha (G10). Sem `any`, sem variável sem uso (G2), sem erro de tipo (G1), testes verdes (G3).
- R1: URL local fixa (`http://localhost...`, `postgresql://...@localhost`) só em `config/`. R2: `PrismaClient` (nem `new`, nem import) só em `api/src/repositories/prisma.ts` e na seed.
- Proibido: `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, excluir arquivo das ferramentas, `git commit --no-verify`.

## Não mude

Rotas, corpos, status e códigos de erro (a suíte `blackbox/` do repositório base é o contrato), contas da seed, pastas e entradas fixas (`api/src/main.ts`, `api/src/jobs/triage-worker.ts`, `web/src/main.tsx`, `api/src/{config,domain,http,services,repositories,integrations}/`, `api/src/**/*.test.ts`).

## Armadilhas já vistas

- Não mate processo por porta nem use `kill -9`: use `npm run down`. Matar só o pid do `npm` deixa os filhos `tsx` vivos.
- Instale com `npm ci`, não `npm install`, que reescreve os lockfiles. O npm 11 não roda install scripts: o `up` já roda `prisma generate`.
- `docker compose down -v` apaga o banco da cópia. Não use para derrubar.
- O hook `.githooks/pre-commit` roda os gates em todo commit e é ativado pelo `up`. Ele recusa commit com mudança fora do stage em `api/`, `web/` ou `scripts/`: dê `git add` ou `git stash push --keep-index --include-untracked`.

## Onde está o detalhe

- `README.md`: visão geral para humanos, comandos e decisões.
- `docs/ambiente.md`: isolamento, portas, processos, recuperação.
- `docs/gates.md`: ferramenta e configuração de cada regra. `docs/regras-proprias.md`: R1/R2 e exemplos.
- `docs/incidentes.md`: erros de agentes e o que mudou no harness. `docs/diagnostico.md`: linha de base do legado.
