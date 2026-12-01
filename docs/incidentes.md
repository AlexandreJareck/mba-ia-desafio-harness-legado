# Registro de incidentes

Erros reais dos agentes usados na instalação do harness e a mudança no harness que impede a repetição. O trabalho foi dividido entre três agentes Claude Code, cada um na sua worktree e branch:

- o agente de gates e integração: `harness/gates`, `harness/docs`, `main`;
- o agente de ambiente: `harness/env`, em `../balcao-wt/env`;
- o agente de refatoração: `harness/refactor`, em `../balcao-wt/refactor`.

Cada hash abaixo é de um commit que está no histórico da `main` e mexe no harness. Confira com `git show --stat <hash>`.

## 1. A R1 deixava passar URL de banco com credenciais

- **Agente:** gates e integração.
- **O que aconteceu:** a primeira versão da R1 casava `(https?|wss?|postgres(ql)?)://localhost...` logo depois do `://`. Na bateria de violações extras (formas diferentes das do kit), o caso `export const u = 'postgresql://balcao:balcao@localhost:5432/balcao'` em `api/src/http/` saiu só como `G10 ... (arquivo sem uso)`, sem nenhuma linha `R1`. Exatamente a URL que mais aparece no Balcão (`DATABASE_URL`) escapava da regra.
- **Mudança no harness:** a expressão da R1 no `eslint.config.mjs` passou a aceitar `usuario:senha@` antes do host. O caso foi refeito com quatro variações (string, template, `127.0.0.1` e um falso positivo `https://example.com/localhost`, que não deve casar). A explicação foi para `docs/regras-proprias.md`.
- **Commit:** `fdb908e`

## 2. A subida concorrente não reconheceu os próprios processos e duplicou API, worker e front

- **Agente:** ambiente.
- **O que aconteceu:** no teste com duas cópias subindo ao mesmo tempo, o segundo `npm run up` da cópia A imprimiu "iniciando api/worker/web" e mudou A de porta (4046→4047, 5219→5220), quando devia ter mantido os processos que já rodavam.
  - A identidade gravada (pid + `ps -o lstart` + comando) não bateu, o `up` descartou o registro sem matar nada e iniciou cópias novas.
  - Depois dos dois `down`, sobraram 5 processos órfãos (`57494 ... npm run dev` etc.) e o `state.json` tinha `"services": {}`.
  - A causa provável é que o `lstart` é derivado do relógio (btime) e muda quando o relógio é ajustado, o que acontece no WSL. A largura do `ps` também podia cortar o comando.
- **Mudança no harness:**
  - `c2d2538`: `ps -ww` e sem `COLUMNS` na identidade.
  - `b26c997`: a marca de início passou a ser o `starttime` imutável de `/proc/<pid>/stat` (o `lstart` fica só no macOS, que não tem `/proc`), e o `up` agora registra o motivo exato sempre que descarta um registro.
  - `3495019`: a documentação em `docs/ambiente.md`.
  - Com isso, a sequência completa (subidas repetidas, concorrentes, `down` seletivo) passou sem processo duplicado nem órfão.
- **Commit:** `b26c997` (com `c2d2538`)

## 3. A suíte caixa-preta falhou inteira porque a API estava numa porta que o fetch recusa

- **Agente:** refatoração.
- **O que aconteceu:** o agente subiu a sua API de teste na porta 4190, a que o brief indicava, e rodou a suíte caixa-preta no código ainda não refatorado. Os 51 testes falharam com `TypeError: fetch failed ... Caused by: Error: bad port`. O undici, que é o `fetch` do Node e o que a suíte usa, e os navegadores bloqueiam uma lista de portas da especificação Fetch (4045, 4190, 5060, 6000, 6665-6669...). A API sobe normalmente nessas portas, mas nenhum cliente consegue falar com ela. O agente demorou a perceber porque parecia regressão de código; a causa só apareceu ao rodar um arquivo de teste em modo verboso. O alocador do `npm run up` varre de 4000 a 5999 para a API e de 5173 para cima para o front, então podia escolher uma dessas portas por conta própria.
- **Mudança no harness:** `scripts/harness/lib/core.mjs` (`portFree`) nunca considera livre uma porta da lista bloqueada pelo fetch/navegador. Isso foi conferido com `fetch('http://localhost:4190/')`, que dá `bad port`, e `portFree(4190)`, que dá `false`. A regra também foi registrada em `docs/ambiente.md`.
- **Commit:** `ee88366`

## 4. Gates, hook e derrubada deixavam passar formas que a revisão independente achou

- **Agentes:** gates e integração (G5, G1, G10, R2, hook) e ambiente (órfãos). As lacunas foram achadas por um quarto agente, de revisão, que rodou o fluxo do avaliador num clone novo e plantou variantes próprias das violações.
- **O que aconteceu:** com o kit oficial e as 28 variantes próprias do agente de gates todos barrados, os gates ainda deixavam passar:
  - `import { env } from 'node:process'` e `const p = process; p.env.PORT` em `api/src/services/` (só G10, nenhuma G5);
  - arquivos `.js` e `.jsx` novos em `api/src` e `web/src`: um `.jsx` com variável sem uso e erro de tipo deu `Gates: tudo passou`;
  - erro de tipo em `web/vite.config.ts` (o `docs/gates.md` dizia que o `tsc` verificava esse arquivo);
  - `import { PrismaClient as P }` seguido de `new P()` (só G10, nenhuma R2);
  - com um tsconfig quebrado ou sem `node_modules`, o comando listava violações falsas (G1 em `node_modules`, G3 e G10 inventadas).

  Além disso, o hook verificava o disco e não o stage: um erro de tipo adicionado ao stage, com o disco já corrigido, foi commitado. E a derrubada, com o líder morto, encerrava qualquer membro do grupo registrado, inclusive um processo alheio que reaproveitasse o número do grupo.
- **Mudança no harness:**
  - `eslint.config.mjs` ganhou seletores para apelido de `process`, para importar `process`/`node:process` e para importar `PrismaClient`, e passou a cobrir `.jsx`;
  - os tsconfigs de código ligaram `allowJs`/`checkJs`, e os arquivos de configuração ganharam projetos próprios no G1;
  - o Knip passou a incluir `.js`/`.jsx`;
  - `scripts/gates.mjs` passou a conferir `node_modules` e tsconfigs antes de rodar e a separar erro de ferramenta de violação;
  - o hook passou a recusar commit com mudança fora do stage;
  - `killOrphans` passou a encerrar só órfãos cujo diretório de trabalho fica dentro da cópia.

  Todos os casos acima foram refeitos e agora são barrados com o ID e o arquivo. O kit oficial continua 19/19 e as regras próprias 3/3.
- **Commit:** `15d0e27`

## 5. A correção do incidente 4 trouxe falsos positivos e atrito no hook

- **Agente:** gates e integração. Achado na segunda rodada do agente de revisão, sobre `0f3ee98`.
- **O que aconteceu:** os seletores novos eram largos demais:
  - a G5 acusava código legítimo, como `const executar = fila.process` e `import { argv } from 'node:process'`;
  - a R2 acusava `import type { PrismaClient }`, que só tipa.

  O hook, para não verificar o disco, passou a recusar qualquer commit com mudança fora do stage, o que travava commits parciais válidos. Além disso:
  - o G10 ainda ignorava arquivos sem uso de algumas extensões (`.tsx`/`.jsx` na API, `.cts`/`.cjs` no front, `.mts` em `api/test`);
  - um Ctrl+C nos gates ainda deixava o diretório temporário para trás;
  - a R1 não pegava `'http://' + 'localhost:4000'`.
- **Mudança no harness:**
  - a G5 passou a barrar só o `env` ou o módulo inteiro de `process`/`node:process` e o apelido via `globalThis`;
  - a R2 passou a ignorar `import type`;
  - o hook passou a rodar os gates sobre uma cópia exata do stage (`git checkout-index`);
  - o Knip passou a cobrir `{ts,tsx,mts,cts,js,jsx,mjs,cjs}` em todos os `project`;
  - os gates encerram as ferramentas antes de apagar o temporário;
  - a R1 ganhou o seletor de concatenação.

  Os casos foram refeitos: os legítimos passam, os do incidente 4 continuam barrados, o passo 7 do enunciado bloqueia e um commit parcial válido passa.
- **Commit:** `11a7525`

## 6. A G5 e a R2 estreitadas deixavam passar formas indiretas, e o primeiro conserto acusava código legítimo

- **Agente:** gates e integração. Achado na terceira rodada do agente de revisão, sobre `d4b01e3`.
- **O que aconteceu:** depois do incidente 5, os seletores casavam grafias específicas, e outras escapavam:
  - G5: `` process[`env`] ``, `(0, process).env`, `function f(p = process) { return p.env }`, `{ p: process }` e `Reflect.get(process, 'env')`;
  - R2: `require('@prisma/client').PrismaClient` guardado numa variável, `const C = pc.PrismaClient; new C()`, `new pc['PrismaClient']()` e `Reflect.construct(pc.PrismaClient, [])`.

  O primeiro conserto (`4007c91`) passou a barrar `process` usado como valor, mas também acusava código legítimo: um método `process()` numa classe, um parâmetro chamado `process` e `typeof process` num tipo.
- **Mudança no harness:**
  - `4007c91`: a G5 barra `process` e `import.meta` usados como valor e chave em template; a R2 barra qualquer acesso à propriedade `PrismaClient`;
  - `0f413d0`: o seletor da G5 deixa de fora nome de método ou campo de classe, chave de tipo, parâmetro chamado `process` e `typeof process`.

  Conferido com as 12 formas indiretas de G5 e R2 (todas barradas), com 14 trechos de código legítimo (nenhum acusado) e com o kit oficial (19/19).
- **Commit:** `4007c91` (com `0f413d0`)

## Outros erros observados, sem mudança no harness

- **Refatoração:** o primeiro jeito de tipar `req.user` (`declare global { namespace Express ... }`) foi barrado como `G2 api/src/http/middlewares/auth.ts (linha 7: @typescript-eslint/no-namespace)`. A troca por `declare module 'express-serve-static-core'` resolveu. Foi o gate funcionando, sem lacuna a corrigir.
- **Ambiente:** a primeira leitura de `starttime` usou `awk '{print $22}' /proc/<pid>/stat` e pegou o campo errado, porque o nome do processo `(npm run dev)` tem espaços. O código entregue lê a partir do último `)`.
