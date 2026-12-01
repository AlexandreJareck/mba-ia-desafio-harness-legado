# Balcão

Central de chamados. Clientes abrem chamados, uma IA faz a triagem (categoria e prioridade) em segundo plano, atendentes assumem, respondem e resolvem, e o admin acompanha as estatísticas.

- `api/`: API em Express + Prisma (Postgres) e o worker de triagem, que roda num processo separado.
- `web/`: front em React + Vite.
- `blackbox/`: testes caixa-preta da API.
- `kit-gates/`: kit oficial que testa os gates.

Este fork instala um harness para agentes: uma subida e uma derrubada com um comando só, cópias isoladas por worktree, gates mecânicos, hook de pre-commit e documentação para agentes em [AGENTS.md](AGENTS.md).

## Como rodar

### Pré-requisitos

- Linux ou macOS (no Windows, use o WSL 2)
- Git
- Docker com `docker compose`
- Node.js LTS (22 ou superior)

Nada mais: dependências, `.env`, banco, migrations, seed e hook são feitos pela subida.

### Comandos (na raiz do clone ou da worktree)

| O que | Comando |
|---|---|
| Subir tudo (Postgres, migrations, seed, API, worker, front) | `npm run up` |
| Derrubar só esta cópia | `npm run down` |
| Gates (G1-G10, R1, R2) | `npm run gates` |

A subida pode rodar de novo sem derrubar antes. Ela reaproveita o que já está no ar, reinicia só o que caiu e não duplica a seed. A derrubada é idempotente e preserva o banco e os anexos da cópia para a próxima subida.

### O que a subida informa

```
Balcão no ar — cópia /home/voce/projetos/copia-a
  API:            http://localhost:4046   (saúde: http://localhost:4046/api/health) — iniciado (pid 69000)
  Front:          http://localhost:5219   — iniciado (pid 69149)
  Worker:         iniciado (pid 69069)
  Banco:          postgresql://balcao:balcao@localhost:5478/balcao
                  (testes: postgresql://balcao:balcao@localhost:5478/balcao_test)
                  projeto compose balcao-copia-a-2395ac5a, contêiner balcao-copia-a-2395ac5a-db-1, volume balcao-copia-a-2395ac5a_pgdata
  Anexos:         /home/voce/projetos/copia-a/.balcao/uploads
  Logs:           /home/voce/projetos/copia-a/.balcao/logs
  Estado:         /home/voce/projetos/copia-a/.balcao/state.json
  Para derrubar:  npm run down   (nesta pasta)
```

As portas mudam de uma cópia para outra: use sempre os endereços impressos. Numa segunda subida, cada serviço aparece como "já estava rodando".

### Duas cópias ao mesmo tempo

```bash
git worktree add ../copia-b
cd ../copia-b
npm run up
```

Cada worktree tem as suas portas, o seu Postgres (projeto Compose e volume próprios), a sua pasta de anexos e o seu worker. Cada front conversa com a API da própria cópia.

### Testes

- Unitários (sem banco): `cd api && npm test`.
- Caixa-preta, com a cópia no ar: `cd blackbox && npm ci && API_URL=<API informada pela subida> npm test`.
- Integração: `cd api && npm run test:integration`. Usa o banco `balcao_test`, que a subida já cria e migra.

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

A seed também cria três chamados de exemplo do cliente. Ela é idempotente: rodar de novo não duplica nada, não troca senhas e não desfaz triagem.

A IA roda em modo fake por padrão (`AI_MODE=fake` em `api/.env`): classifica por palavras-chave e não precisa de chave. Para a OpenAI, coloque `AI_MODE=openai` e `OPENAI_API_KEY` em `api/.env`. A subida preserva esses valores.

## Gates

`npm run gates` roda todas as verificações até o fim e termina com uma linha por violação, com o ID e o arquivo. Dependência sem uso traz também o nome do pacote. O código de saída é 1 se qualquer regra falhar, ou se uma ferramenta quebrar (`ERRO-FERRAMENTA`).

```
Violações (2):
G2 api/src/services/soma-prazos.ts (linha 2: @typescript-eslint/no-unused-vars)
G10 api/src/services/soma-prazos.ts (arquivo sem uso)
```

| ID | Regra | Ferramenta |
|---|---|---|
| G1 | Zero erro de tipo em `api/` e `web/`, inclusive `.js`/`.jsx` e os arquivos de configuração (`vite.config.ts`, `vitest*.config.mts`) | `tsc --noEmit` |
| G2 | Lint sem erro e sem warning (variável/import sem uso, `any` explícito, comentário de supressão) | ESLint + typescript-eslint |
| G3 | Testes unitários `api/src/**/*.test.ts` passam | Vitest |
| G4 | `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/` | dependency-cruiser |
| G5 | `process.env` só em `api/src/config/` (inclusive com `process` usado como valor, como apelido ou argumento, ou pelo `env` de `node:process`); `import.meta.env` só em `web/src/config/` | ESLint (`no-restricted-syntax`) |
| G6 | `api/src/services/` não importa `express`, `multer` nem `api/src/http/`, inclusive só tipo | dependency-cruiser |
| G7 | `openai` só em `api/src/integrations/` | dependency-cruiser |
| G8 | `web/` não importa `api/`, inclusive só tipo | dependency-cruiser |
| G9 | Nenhum import circular em `api/src/` e `web/src/` | dependency-cruiser |
| G10 | Nenhum arquivo, export (inclusive de tipo) ou dependência sem uso em `api/` e `web/` | Knip |
| R1 | Nenhum endereço local fixo (`http://localhost...`, `postgresql://...@localhost`, inclusive concatenado) fora de `config/` | ESLint (`no-restricted-syntax`) |
| R2 | `PrismaClient` (instanciado, importado ou acessado como valor; `import type` pode) só em `api/src/repositories/prisma.ts` e na seed | ESLint (`no-restricted-syntax`) |

Configuração e detalhes em [docs/gates.md](docs/gates.md). Nenhum arquivo de `api/src/` ou `web/src/` fica fora das ferramentas, de qualquer extensão (`.ts`, `.tsx`, `.js`, `.jsx`, `.mts`...), e não há comentário de supressão: o ESLint roda com `noInlineConfig`, então `eslint-disable` não desliga nada. Se uma ferramenta quebra (configuração inválida, `node_modules` ausente), a saída traz `ERRO-FERRAMENTA` e as verificações que dependem dela não rodam, em vez de apontar violações falsas.

Para testar os gates com o kit oficial (exige `git status` limpo):

```bash
bash kit-gates/verificar.sh . "npm run gates"
```

### Regras próprias e como aplicar os exemplos

- **R1, endereço local fixo.** O legado tinha CORS fixo em `http://localhost:5173` e o front caía em `http://localhost:4000` em três arquivos. Com duas worktrees, cada endereço fixo faz um front falar com a API da outra cópia. Os endereços vêm da configuração que a subida gera.
- **R2, `PrismaClient` avulso.** O worker criava o próprio cliente, com URL lida por fora da configuração central e pool de conexões próprio. Todo acesso ao banco passa pelo cliente único dos repositórios.

Os exemplos de violação ficam em `harness/regras-proprias/violacoes/`, no formato do `kit-gates/`. Para aplicar todos, ver os gates falharem com `R1`/`R2` e desfazer:

```bash
bash harness/regras-proprias/verificar.sh . "npm run gates"
```

Ou um de cada vez, à mão:

```bash
cp harness/regras-proprias/violacoes/R1-a-url-fixa-na-api/arquivos/api/src/services/link-do-chamado.ts.modelo api/src/services/link-do-chamado.ts
npm run gates      # falha com "R1 api/src/services/link-do-chamado.ts ..."
rm api/src/services/link-do-chamado.ts

cp harness/regras-proprias/violacoes/R2-prisma-avulso/arquivos/api/src/jobs/limpeza-anexos.ts.modelo api/src/jobs/limpeza-anexos.ts
npm run gates      # falha com "R2 api/src/jobs/limpeza-anexos.ts ..."
rm api/src/jobs/limpeza-anexos.ts
```

Motivação completa em [docs/regras-proprias.md](docs/regras-proprias.md).

### Hook de pre-commit

`.githooks/pre-commit` roda `node scripts/gates.mjs` (tipos com `tsc`, lint com ESLint e todo o resto) e bloqueia o commit se algo falhar. A subida ativa o hook com `git config core.hooksPath .githooks`, que vale para o clone e para todas as worktrees dele.

O hook roda os gates sobre uma cópia exata do stage (`git checkout-index` numa pasta temporária, com os `node_modules` por link simbólico), então verifica exatamente o que vai ser commitado. Um erro que só está no stage bloqueia, e mudanças fora do stage não interferem.

## Decisões

### Como as cópias foram isoladas

Detalhes em [docs/ambiente.md](docs/ambiente.md).

- **Identidade.** Cada cópia é identificada pelo caminho canônico da worktree (`realpath` de `git rev-parse --show-toplevel`) e por um hash desse caminho. O projeto Compose é `balcao-<pasta>-<hash8>`, então duas pastas com o mesmo nome em lugares diferentes não se misturam.
- **Banco.** Um Postgres por cópia: `docker compose -p <projeto>` dá container e volume próprios, com a porta publicada por `BALCAO_DB_PORT`. O `docker compose up -d` antigo continua usando a 5432.
- **Portas.** As portas de API, front e banco são escolhidas livres sob uma trava global, com um registro de reservas por cópia em `${TMPDIR:-/tmp}/balcao-harness/`. Assim duas subidas simultâneas não pegam a mesma porta. A subida reaproveita as portas salvas e realoca se perder a corrida (`EADDRINUSE`). Nunca escolhe as portas que o `fetch` e os navegadores recusam.
- **Configuração.** A subida escreve `api/.env` e `web/.env.local` (os dois ignorados pelo Git) com `DATABASE_URL`, `PORT`, `UPLOAD_DIR`, `WEB_ORIGIN` (CORS) e `VITE_API_URL`. Chaves próprias como `AI_MODE` e `OPENAI_API_KEY` são preservadas.
- **Anexos.** Cada cópia guarda os anexos em `.balcao/uploads`, dentro da própria worktree, e não mais em `/tmp/balcao/uploads`.
- **Processos.** API, worker e front sobem destacados, cada um no seu grupo de processos. Pid, grupo, marca de início e comando ficam em `.balcao/state.json`. A derrubada confere a identidade antes de sinalizar e encerra o grupo inteiro, filhos `tsx` incluídos. Se o líder já morreu, só encerra os órfãos do grupo que trabalham dentro da própria cópia (diretório de trabalho conferido), então um número de grupo reaproveitado por outro programa nunca é sinalizado. Nunca mata por porta e roda `docker compose down` sem `-v`.
- **Falha parcial.** Se a subida falha, ela encerra só o que iniciou naquela execução e deixa o banco intacto. A próxima subida ou derrubada recupera o estado.
- **Seed.** IDs fixos para os chamados de exemplo, `upsert` por e-mail sem sobrescrever e transação.

### Como as violações que já existiam foram corrigidas

A primeira rodada dos gates no legado acusou 68 violações (lista em [docs/diagnostico.md](docs/diagnostico.md)). Foram corrigidas, nenhuma escondida:

- **Configuração centralizada (G5).** `api/src/config/env.ts` lê e valida o ambiente com zod. `web/src/config/env.ts` lê `VITE_API_URL`. Os valores são injetados nas raízes de composição (`api/src/main.ts` e `api/src/jobs/triage-worker.ts`), então os testes unitários continuam sem banco nem `.env`.
- **HTTP sem banco (G4).** As rotas viraram fábricas que recebem serviços. Health, stats, `/me` e sugestão de resposta passaram para serviços e repositórios novos (`health-*`, `stats-*`, `suggestion-service`).
- **Serviços sem Express (G6).** Erros de negócio usam `AppError` (`api/src/domain/errors.ts`), que o handler HTTP traduz para o mesmo `{ error, message }` e o mesmo status. O upload recebe um DTO de arquivo em vez do `Request`.
- **OpenAI isolada (G7).** A rota deixou de importar `openai` e o cliente de IA fica só em `integrations/`.
- **Worker (R2).** Usa o cliente Prisma único via `ticketRepository`.
- **Front (G8).** Tem os próprios tipos e não importa mais `api/`.
- **Ciclo desfeito (G9).** `formatTicketRef` foi para `domain/`.
- **Código morto (G10).** Saíram `utils/legacy-sla.ts`, exports sem uso, `lodash` e `axios`.
- **G2.** Todos os `any` foram trocados por tipos reais.

A suíte caixa-preta oficial passou 51/51 antes e depois da refatoração. Uma revisão independente (um agente que não participou da construção) comparou 53 respostas HTTP da base original e do fork, cobrindo rotas, erros (400, 401, 403, 404, 409, 413, 415, 422 e o 500), datas, download com nome não ASCII e os textos da IA fake. Status e corpos são idênticos; muda só o `Access-Control-Allow-Origin`, que agora acompanha o front de cada cópia.

### O que mudou na documentação para agentes

- **`CLAUDE.md`.** Saiu de cena e só aponta para o `AGENTS.md`. O antigo mandava rodar `npm run migrate`, que não existe, citava pastas inexistentes (`api/src/controllers/`, `api/tests/`, `web/src/store/`), mandava usar `any` e `kill -9` na porta, e proibia mudar portas e rodar a seed duas vezes.
- **`AGENTS.md`.** Tem no máximo 60 linhas e funciona como índice: subir, derrubar, gates, contas, regras de camada, armadilhas já vistas e links para o detalhe em `docs/`.
- **`docs/`.** Guarda o detalhe sob demanda: `ambiente.md`, `gates.md`, `regras-proprias.md`, `diagnostico.md` e `incidentes.md`.

## Registro de incidentes

Erros reais dos agentes durante o trabalho e o que mudou no harness por causa de cada um, com o hash do commit: [docs/incidentes.md](docs/incidentes.md).
