# Regras próprias (R1 e R2)

Duas regras que saíram do diagnóstico do Balcão e entram no mesmo comando de gates (`npm run gates`), com o mesmo formato de saída das invariantes (`R1 <arquivo> ...`). As duas são implementadas no `eslint.config.mjs` (`no-restricted-syntax` com mensagem prefixada pelo ID) e o `scripts/gates.mjs` transforma o prefixo no ID da lista final.

## R1: nenhum endereço local fixo fora de `config/`

**Regra.** Em `api/` e `web/`, nenhum literal (string, template ou concatenação de literais, como `'http://' + 'localhost:4000'`) com URL local, `http(s)://`, `ws(s)://` ou `postgres(ql)://` apontando para `localhost`, `127.0.0.1`, `0.0.0.0` ou `[::1]`, inclusive com credenciais (`postgresql://user:senha@localhost`). As únicas exceções são as que definem a regra: `api/src/config/` e `web/src/config/`, onde ficam os valores padrão.

**Motivação.** No legado, o Balcão achava que era a única cópia no mundo: CORS fixo em `http://localhost:5173` (`api/src/http/app.ts`), o front caindo em `http://localhost:4000` em três lugares (`web/src/api/client.ts`, `web/src/api/tickets.ts`, `web/src/pages/TicketDetailPage.tsx`) e o log da API dizendo `http://localhost:${port}`. Com duas worktrees no ar, cada endereço fixo vira um front falando com a API da outra cópia, ou um CORS que barra o próprio front. A G5 não pega isso, porque o literal não é `process.env`: o endereço tem que vir da configuração que o `npm run up` gera para cada cópia.

## R2: um único `PrismaClient`

**Regra.** `new PrismaClient()` só pode aparecer em `api/src/repositories/prisma.ts` (o cliente único) e na seed (`api/prisma/seed.ts`, um script à parte). Vale para `api/src/`, `api/test/` e qualquer outro arquivo de `api/`. Fora desses dois lugares, importar ou desestruturar o nome `PrismaClient` também viola a regra, porque abre o caminho para o `new` por apelido (`import { PrismaClient as P }` e depois `new P()`). `import type { PrismaClient }`, que só tipa, é permitido. Acessar o construtor como valor (`pc.PrismaClient`, `require('@prisma/client').PrismaClient`) também viola a regra.

**Motivação.** O worker legado (`api/src/jobs/triage-worker.ts`) criava o próprio `PrismaClient`, com a própria URL de banco lida de `process.env`, fora da camada de repositórios. Cada instância abre um pool de conexões e ignora a configuração central (URL, log). A G4 só olha `http/`. Sem esta regra, um job ou serviço novo pode voltar a falar com o banco por fora dos repositórios, e uma cópia pode acabar lendo o banco de outra se a URL vier de um lugar diferente.

## Exemplos de violação versionados

Ficam em `harness/regras-proprias/violacoes/`, no mesmo formato do `kit-gates/` (arquivos `.modelo`, que nenhuma ferramenta analisa):

| Exemplo | Regra | Arquivo plantado |
|---|---|---|
| `R1-a-url-fixa-na-api` | R1 | `api/src/services/link-do-chamado.ts` |
| `R1-b-url-fixa-no-front` | R1 | `web/src/pages/SaudePage.tsx` |
| `R2-prisma-avulso` | R2 | `api/src/jobs/limpeza-anexos.ts` |

Para aplicar todos, ver os gates falharem com a linha `R1 <arquivo>`/`R2 <arquivo>` e desfazer tudo (com `git status` limpo antes e depois):

```bash
bash harness/regras-proprias/verificar.sh . "npm run gates"
```

`harness/regras-proprias/verificar.sh` é um link para o `kit-gates/verificar.sh` oficial: ele planta cada exemplo, roda os gates, confere a linha com o ID e o arquivo e desfaz. Para aplicar um exemplo à mão:

```bash
cp harness/regras-proprias/violacoes/R2-prisma-avulso/arquivos/api/src/jobs/limpeza-anexos.ts.modelo api/src/jobs/limpeza-anexos.ts
npm run gates        # falha: "R2 api/src/jobs/limpeza-anexos.ts (linha 4: no-restricted-syntax)"
rm api/src/jobs/limpeza-anexos.ts
```

Como o arquivo plantado é novo e ninguém o importa, a lista também traz `G10 ... (arquivo sem uso)`, o que mostra que o comando não para na primeira falha.
