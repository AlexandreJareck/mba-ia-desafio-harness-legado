# Ambiente: como cada cópia fica isolada

`npm run up` sobe uma cópia completa do Balcão (Postgres, API, worker de triagem e front) a partir da pasta onde roda; `npm run down` derruba só o que essa cópia subiu. Duas worktrees (ou dois clones) rodam ao mesmo tempo sem dividir porta, banco, anexos nem worker. Código: `scripts/harness/up.mjs`, `scripts/harness/down.mjs` e `scripts/harness/lib/core.mjs` (Node 22+, sem dependências; Linux e macOS).

## Identidade da cópia

- Caminho canônico da raiz: `git rev-parse --show-toplevel` + `realpath`.
- `id = sha256(caminho)`; projeto compose `balcao-<nome-da-pasta>-<8 primeiros do id>`. Duas pastas com o mesmo nome em lugares diferentes (`a/copia` e `b/copia`) têm projetos diferentes.
- Estado em `.balcao/` na raiz da cópia (no `.gitignore`):
  - `state.json`: identidade, portas e os processos iniciados (pid, grupo, hora de início, comando);
  - `logs/`: `api.log`, `worker.log`, `web.log`, `install.log`, `db.log`, `seed.log`;
  - `uploads/`: pasta de anexos da cópia (`UPLOAD_DIR`, caminho absoluto).
- Um `state.json` copiado de outra pasta é ignorado (o caminho não bate).

## Portas

- Cada cópia escolhe três portas: API (perto de 4000), front (perto de 5173) e banco (perto de 5432), varrendo a partir de um deslocamento derivado do id.
- Uma porta só está livre se um bind de teste funciona em `127.0.0.1`, `0.0.0.0` e `::`, se ninguém aceita conexão nela e se nenhuma outra cópia viva a reservou.
- Portas que o `fetch` e os navegadores recusam ("bad port" da especificação Fetch, como 4045, 4190, 5060, 6000 e 6665-6669) nunca são escolhidas: uma API na 4190 sobe, mas a suíte caixa-preta falha com `TypeError: fetch failed ... bad port`.
- Reservas: `${TMPDIR:-/tmp}/balcao-harness/registry/<id>.json` (caminho da cópia + portas). Reserva de cópia cuja pasta não existe mais é descartada.
- A escolha acontece sob uma trava global (`${TMPDIR:-/tmp}/balcao-harness/ports.lock`, diretório criado de forma atômica, com dono e detecção de trava abandonada). Duas subidas simultâneas nunca pegam a mesma porta.
- Num `up` repetido, as portas salvas são reaproveitadas se estão livres ou presas pelos próprios processos/contêiner da cópia. O `down` mantém a reserva, então a próxima subida volta nas mesmas portas.
- Se um serviço falha com `EADDRINUSE` (outro programa pegou a porta no meio do caminho), a subida escolhe outra porta e tenta de novo (até 3 vezes).

## Banco

- `docker compose -p <projeto> up -d db` com `BALCAO_DB_PORT=<porta>`: cada cópia tem o seu contêiner (`<projeto>-db-1`) e o seu volume (`<projeto>_pgdata`). Sem o harness, `docker compose up -d` continua usando a 5432.
- Pronto quando `pg_isready` dentro do contêiner responde e a porta aceita conexão do host. Depois: `prisma migrate deploy` em `balcao` e em `balcao_test` (criado se faltar) e a seed.
- A seed (`api/prisma/seed.ts`) é idempotente: usuários por `upsert` no e-mail sem sobrescrever nada; chamados de exemplo com IDs fixos, criados só se nem o ID nem o mesmo título do cliente da seed existem; nada existente é alterado (um chamado já triado continua triado). Tudo numa transação.

## Configuração escrita pela subida

- `api/.env`: parte do `.env` existente (ou do `.env.example`), preserva o que o usuário pôs (`AI_MODE`, `OPENAI_API_KEY`, `JWT_SECRET`, ...) e define as chaves gerenciadas: `DATABASE_URL`, `DATABASE_URL_TEST`, `UPLOAD_DIR`, `PORT`, `TRIAGE_INTERVAL_MS` (2000 se vazio) e `WEB_ORIGIN` (`http://localhost:<front>,http://127.0.0.1:<front>`). A IA fica em `fake` a não ser que o usuário mude.
- `web/.env.local`: `VITE_API_URL=http://localhost:<porta da API>`; cada front fala com a API da sua cópia.
- Os processos recebem esses valores também no ambiente, para que uma variável solta no shell (ex.: `PORT`) não vença o arquivo.
- Instalação determinística: `npm ci` na raiz, em `api/` e em `web/` só quando falta `node_modules` ou o `package-lock.json` mudou (carimbo com o hash do lockfile dentro de `node_modules`). `prisma generate` roda explicitamente (o npm 11 não roda scripts de instalação por padrão).
- O hook `.githooks/pre-commit` é ativado com `git config core.hooksPath .githooks` (vale para todas as worktrees do repositório) e conferido.

## Processos

- API (`npm run dev` em `api/`), worker (`npm run worker` em `api/`, processo separado) e front (`npm run dev -- --port <porta> --strictPort` em `web/`).
- Cada um nasce destacado, no seu próprio grupo de processos (sobrevive ao fim do terminal), com saída em `.balcao/logs/<serviço>.log`.
- `state.json` guarda pid, grupo, marca de início e comando (`ps -ww -o command=`). A marca de início é o `starttime` de `/proc/<pid>/stat` no Linux (o `lstart` do `ps` muda quando o relógio é ajustado, como no WSL) e o `ps -o lstart=` onde não há `/proc` (macOS). Um processo só é considerado "da cópia" se grupo, início e comando ainda batem: pid reaproveitado por outro programa nunca é confundido.
- Pronto quando: API responde `GET /api/health` com `{status:'ok', db:'ok'}`; worker imprimiu `worker de triagem rodando`, continua vivo alguns segundos e não registrou `erro no worker` no primeiro ciclo; front responde 200 em `/`. Se estourar o tempo ou o worker falhar, o erro aponta o log.
- `up` repetido: serviço vivo, com a mesma identidade e a mesma configuração, é mantido (não duplica); morto é reiniciado; registro velho é descartado (órfãos que ficaram no grupo dele são encerrados, com a mesma regra do `down`).

## Derrubar

- `npm run down` confere a identidade de cada processo registrado antes de sinalizar, manda `SIGTERM` para o grupo inteiro (e para descendentes que tenham saído do grupo), espera e só então usa `SIGKILL` no que sobrou. Nunca mata por porta e nunca toca em outra cópia.
- Se o líder registrado já morreu, só encerra os membros que ainda estão no grupo dele **e** cujo diretório de trabalho fica dentro desta cópia (`/proc/<pid>/cwd` no Linux, `lsof -d cwd` no macOS). Um número de grupo reaproveitado por outro programa (depois de um reboot, por exemplo) nunca é sinalizado, e a saída diz se o pid sumiu ou passou a ser de outro processo.
- Depois roda `docker compose -p <projeto> down` **sem** `-v`: o volume do banco e a pasta de anexos ficam.
- Rodar de novo sai com 0 e diz que não há nada rodando.

## Recuperação

- Subida que falha encerra só os processos que ela mesma iniciou, deixa o banco no ar e o `state.json` consistente; o próximo `up` ou `down` continua dali. Sai com código diferente de zero e mostra o fim do log.
- Trava por cópia (`.balcao/lock`): dois `up`/`down` da mesma cópia não se misturam; trava de processo morto é descartada sozinha.
- Começar do zero numa cópia: `npm run down`, depois `docker compose -p <projeto> down -v` (apaga o banco dessa cópia) e `rm -rf .balcao` (apaga anexos e logs).
- Ver o que está rodando: `cat .balcao/state.json` e os logs em `.balcao/logs/`.
