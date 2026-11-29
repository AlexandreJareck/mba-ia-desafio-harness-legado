# Gates

`npm run gates` (na raiz) roda `scripts/gates.mjs`. Todas as ferramentas rodam em paralelo, até o fim, mesmo quando uma falha. A saída tem uma linha de status por ferramenta e termina com a lista final, uma linha por violação:

```
Violações (3):
G2 api/src/services/soma-prazos.ts (linha 2: @typescript-eslint/no-unused-vars)
G10 api/package.json left-pad (dependência sem uso)
G10 api/src/services/soma-prazos.ts (arquivo sem uso)
```

Código de saída: 0 só quando não há violação nenhuma. Se uma ferramenta quebra sem apontar arquivo (config inválida, binário ausente, relatório ilegível), a saída traz `ERRO-FERRAMENTA ...` e o código é 1: falha de infraestrutura nunca vira gate verde e nunca vira violação inventada.

## Regras, ferramentas e onde estão configuradas

| ID | Regra | Ferramenta | Configuração |
|---|---|---|---|
| G1 | Zero erro de tipo em `api/` e `web/` | `tsc --noEmit` (TypeScript de cada pacote) | `api/tsconfig.json`, `web/tsconfig.json` |
| G2 | Lint sem erro e sem warning, com variável/import sem uso, `any` explícito e comentários de supressão | ESLint + typescript-eslint | `eslint.config.mjs` |
| G3 | Testes unitários `api/src/**/*.test.ts` passam | Vitest (reporter JSON) | `api/vitest.config.mts` |
| G4 | `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/` | dependency-cruiser | `.dependency-cruiser.cjs` |
| G5 | `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/` | ESLint `no-restricted-syntax` | `eslint.config.mjs` |
| G6 | `api/src/services/` não importa `express`, `multer` nem `api/src/http/` (inclusive só tipo) | dependency-cruiser | `.dependency-cruiser.cjs` |
| G7 | `openai` só em `api/src/integrations/` (inclusive subpath e `import()`) | dependency-cruiser | `.dependency-cruiser.cjs` |
| G8 | `web/` não importa `api/` (inclusive só tipo e `export * from`) | dependency-cruiser | `.dependency-cruiser.cjs` |
| G9 | Nenhum ciclo em `api/src/` e `web/src/` (inclusive ciclo só de tipo) | dependency-cruiser `circular` | `.dependency-cruiser.cjs` |
| G10 | Nenhum arquivo, export (inclusive tipo) ou dependência sem uso em `api/` e `web/` | Knip | `api/knip.json`, `web/knip.json` |
| R1 | Nenhum endereço local fixo fora de `config/` | ESLint `no-restricted-syntax` | `eslint.config.mjs`, ver `docs/regras-proprias.md` |
| R2 | `new PrismaClient()` só no cliente único e na seed | ESLint `no-restricted-syntax` | `eslint.config.mjs`, ver `docs/regras-proprias.md` |

## Decisões que fazem as regras valerem para código novo

- **Imports só de tipo (G4, G6, G8, G9).** O dependency-cruiser roda com `tsPreCompilationDeps: true`, então `import type` e `export type ... from` entram no grafo, mesmo sumindo do JavaScript compilado.
- **Arquivos novos que ninguém importa.** O dependency-cruiser recebe as pastas (`api/src`, `api/prisma`, `api/test`, `web/src`, `web/vite.config.ts`), não só os pontos de entrada, e analisa cada arquivo encontrado. O ESLint recebe `api` e `web` inteiros. O `tsc` usa o `include` dos tsconfigs (`src`, `prisma`, `test` na API; `src` e `vite.config.ts` no front). O Knip tem `project` cobrindo todos os arquivos de `src/` e só declara as entradas legítimas (API, worker, seed, front); o resto é descoberto pelos plugins de Vitest e Vite.
- **Dependência só no `package.json`.** O Knip compara o `package.json` com os imports reais e não depende do lockfile nem do `node_modules`.
- **Supressões.** O ESLint roda com `noInlineConfig: true`, então `eslint-disable` não desliga nada e ainda gera G2. `ban-ts-comment` acusa `@ts-ignore`, `@ts-expect-error` e `@ts-nocheck`. Nenhum arquivo de `api/src/` ou `web/src/` está excluído de nenhuma ferramenta; as únicas exceções são as que definem a regra (`config/` na G5 e na R1, `repositories/prisma.ts` na R2).
- **Mapeamento para a lista final.** G1 vem das linhas `arquivo(linha,col): error TS...`. ESLint dá G2, ou o ID do prefixo da mensagem (G5, R1, R2). Vitest dá G3 para cada arquivo de teste que falhou. No dependency-cruiser, o nome da regra é o ID. Knip dá G10 por arquivo, export, tipo ou dependência.

## Como testar os gates

```bash
bash kit-gates/verificar.sh . "npm run gates"                 # kit oficial (G1-G10)
bash harness/regras-proprias/verificar.sh . "npm run gates"   # exemplos das regras próprias
```

Os dois exigem `git status` limpo e gates verdes antes de começar. Rode de novo sempre que mudar a configuração de uma ferramenta de gate: uma opção errada pode desligar uma regra em silêncio.
