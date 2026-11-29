// Gates de dependência: G4, G6, G7, G8 e G9.
// tsPreCompilationDeps faz o dependency-cruiser enxergar imports só de tipo
// (import type / export type ... from), que somem do JavaScript compilado.
// O nome de cada regra é o ID usado na lista final de scripts/gates.mjs.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'G4',
      severity: 'error',
      comment: 'api/src/http/ não importa @prisma/client nem api/src/repositories/.',
      from: { path: '^api/src/http/' },
      to: {
        path: ['^api/src/repositories/', '(^|/)node_modules/(@prisma/client|\\.prisma)(/|$)', '^(@prisma/client|\\.prisma/client)(/|$)'],
      },
    },
    {
      name: 'G6',
      severity: 'error',
      comment: 'api/src/services/ não importa express, multer nem api/src/http/, inclusive só de tipo.',
      from: { path: '^api/src/services/' },
      to: {
        path: [
          '^api/src/http/',
          '(^|/)node_modules/(@types/)?(express|express-serve-static-core|multer)(/|$)',
          '^(express|express-serve-static-core|multer)(/|$)',
        ],
      },
    },
    {
      name: 'G7',
      severity: 'error',
      comment: 'O pacote openai só é importado em api/src/integrations/.',
      from: { pathNot: '^api/src/integrations/' },
      to: { path: ['(^|/)node_modules/openai(/|$)', '^openai(/|$)'] },
    },
    {
      name: 'G8',
      severity: 'error',
      comment: 'web/ não importa arquivos de api/, inclusive só de tipo.',
      from: { path: '^web/' },
      to: { path: '^api/' },
    },
    {
      name: 'G9',
      severity: 'error',
      comment: 'Nenhum import circular em api/src/ nem em web/src/.',
      from: { path: '^(api|web)/src/' },
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: '(^|/)node_modules/' },
    tsPreCompilationDeps: true,
    combinedDependencies: false,
    moduleSystems: ['es6', 'cjs', 'tsd'],
    enhancedResolveOptions: {
      extensions: ['.ts', '.tsx', '.d.ts', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['types', 'typings', 'module', 'main'],
    },
  },
}
