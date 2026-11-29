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

## Outros erros observados, sem mudança no harness

- **Refatoração:** o primeiro jeito de tipar `req.user` (`declare global { namespace Express ... }`) foi barrado como `G2 api/src/http/middlewares/auth.ts (linha 7: @typescript-eslint/no-namespace)`. A troca por `declare module 'express-serve-static-core'` resolveu. Foi o gate funcionando, sem lacuna a corrigir.
- **Ambiente:** a primeira leitura de `starttime` usou `awk '{print $22}' /proc/<pid>/stat` e pegou o campo errado, porque o nome do processo `(npm run dev)` tem espaços. O código entregue lê a partir do último `)`.
