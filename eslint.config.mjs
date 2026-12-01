// Gates de lint: G2 (lint geral), G5 (variáveis de ambiente só em config/)
// e as regras próprias R1 e R2 (docs/regras-proprias.md).
// As mensagens de G5, R1 e R2 começam com o ID: scripts/gates.mjs usa esse
// prefixo para montar a lista final. Qualquer outra mensagem conta como G2.
import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// Todas as extensões de código que podem aparecer em api/ e web/: nenhum
// arquivo novo fica fora do lint por ser .js ou .jsx.
const CODE = '{ts,tsx,mts,cts,js,jsx,mjs,cjs}'

// esquery não aceita "/" dentro de regex de seletor, por isso o \x2F.
// O trecho ([^\x2F@\s]*@)? cobre credenciais na URL (postgresql://user:senha@localhost).
const LOCAL_URL = String.raw`/(https?|wss?|postgres(ql)?):\x2F\x2F([^\x2F@\s]*@)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\x5B::1\x5D)/i`
const R1_MSG = 'R1 endereço local fixo fora de config/: leia o endereço da configuração da cópia (docs/regras-proprias.md).'
// URL montada por concatenação de literais: 'http://' + 'localhost:4000'.
const URL_SCHEME = String.raw`/^(https?|wss?|postgres(ql)?):\x2F\x2F([^\x2F@\s]*@)?$/i`
const LOCAL_HOST = String.raw`/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\x5B::1\x5D)/i`
const R1 = [
  { selector: `Literal[value=${LOCAL_URL}]`, message: R1_MSG },
  { selector: `TemplateElement[value.raw=${LOCAL_URL}]`, message: R1_MSG },
  { selector: `BinaryExpression[operator='+'][left.value=${URL_SCHEME}][right.value=${LOCAL_HOST}]`, message: R1_MSG },
]

// R2: instanciar ou importar (como valor) o PrismaClient fora do cliente único.
// Importar o nome já é o desvio: com ele vem o `new` por apelido
// (`import { PrismaClient as P }`). `import type` só tipa e é permitido.
const R2_MSG = 'R2 PrismaClient fora de api/src/repositories/prisma.ts: use o cliente único (docs/regras-proprias.md).'
const R2 = [
  { selector: "NewExpression[callee.name='PrismaClient']", message: R2_MSG },
  { selector: "NewExpression[callee.property.name='PrismaClient']", message: R2_MSG },
  // Qualquer acesso ao construtor como valor (`pc.PrismaClient`, `pc['PrismaClient']`,
  // `require(...).PrismaClient`) já é o desvio, mesmo antes do `new`.
  { selector: "MemberExpression[property.name='PrismaClient']", message: R2_MSG },
  { selector: "MemberExpression[property.value='PrismaClient']", message: R2_MSG },
  { selector: "ImportDeclaration[importKind!='type'] > ImportSpecifier[importKind!='type'][imported.name='PrismaClient']", message: R2_MSG },
  { selector: "ExportNamedDeclaration[exportKind!='type'] > ExportSpecifier[exportKind!='type'][local.name='PrismaClient']", message: R2_MSG },
  { selector: "ObjectPattern > Property[key.name='PrismaClient']", message: R2_MSG },
]

// G5: ler o ambiente fora de config/, por qualquer caminho: process.env direto,
// por colchete, via globalThis, por desestruturação, por apelido de `process`
// ou pelo módulo `process`/`node:process` (o `env` importado, o módulo inteiro
// por default/namespace, export * from, import() e require). Importar outras
// partes do módulo (`import { argv } from 'node:process'`) é permitido.
const G5_API_MSG = 'G5 acesso ao ambiente (process.env, apelido de process ou env de node:process) fora de api/src/config/.'
const PROCESS_MOD = '/^(node:)?process$/'
const G5_API = [
  { selector: "MemberExpression[object.name='process'][property.name='env']", message: G5_API_MSG },
  { selector: "MemberExpression[object.name='process'][property.value='env']", message: G5_API_MSG },
  { selector: "MemberExpression[object.property.name='process'][property.name='env']", message: G5_API_MSG },
  { selector: "MemberExpression[object.property.value='process'][property.name='env']", message: G5_API_MSG },
  { selector: "MemberExpression[object.name='process'][property.quasis.0.value.raw='env']", message: G5_API_MSG },
  // `process` usado como valor, e não só como `process.algo`: apelido, argumento,
  // valor padrão, propriedade de objeto, `(0, process)`, `Reflect.get(process, ...)`.
  // Não é uso como valor: nome de método ou campo de classe, chave de tipo,
  // parâmetro chamado process (que sombreia o global) e `typeof process` em tipo.
  {
    selector: "Identifier[name='process']:not(MemberExpression > .object, MemberExpression[computed=false] > .property, Property[computed=false] > .key, MethodDefinition[computed=false] > .key, PropertyDefinition[computed=false] > .key, TSPropertySignature > .key, TSMethodSignature > .key, :function > .params, TSTypeQuery > Identifier, TSQualifiedName > Identifier)",
    message: G5_API_MSG,
  },
  { selector: "VariableDeclarator[init.object.name='globalThis'][init.property.name='process']", message: G5_API_MSG },
  { selector: "VariableDeclarator[init.object.name='globalThis'][init.property.value='process']", message: G5_API_MSG },
  { selector: `ImportDeclaration[source.value=${PROCESS_MOD}] > ImportSpecifier[imported.name=/^(env|default)$/]`, message: G5_API_MSG },
  {
    selector: `ImportDeclaration[source.value=${PROCESS_MOD}] > :matches(ImportDefaultSpecifier, ImportNamespaceSpecifier)`,
    message: G5_API_MSG,
  },
  { selector: `ExportNamedDeclaration[source.value=${PROCESS_MOD}] > ExportSpecifier[local.name=/^(env|default)$/]`, message: G5_API_MSG },
  { selector: `:matches(ExportAllDeclaration, ImportExpression)[source.value=${PROCESS_MOD}]`, message: G5_API_MSG },
  { selector: `CallExpression[callee.name='require'][arguments.0.value=${PROCESS_MOD}]`, message: G5_API_MSG },
]

// G5 no front: import.meta.env direto, por colchete, por desestruturação ou
// por apelido de import.meta.
const G5_WEB_MSG = 'G5 import.meta.env fora de web/src/config/.'
const G5_WEB = [
  { selector: "MemberExpression[object.type='MetaProperty'][property.name='env']", message: G5_WEB_MSG },
  { selector: "MemberExpression[object.type='MetaProperty'][property.value='env']", message: G5_WEB_MSG },
  { selector: "MemberExpression[object.type='MetaProperty'][property.quasis.0.value.raw='env']", message: G5_WEB_MSG },
  // import.meta usado como valor (apelido, argumento, `(0, import.meta)`...).
  { selector: "MetaProperty[meta.name='import']:not(MemberExpression > .object)", message: G5_WEB_MSG },
]

const restricted = (...groups) => ['error', ...groups.flat()]

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**'] },
  {
    // Comentário de supressão não desliga regra nenhuma e ainda é acusado.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: [`**/*.${CODE}`],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'all' }],
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-ignore': true, 'ts-expect-error': true, 'ts-nocheck': true }],
    },
  },
  { files: [`web/**/*.${CODE}`], languageOptions: { globals: { ...globals.browser } } },

  // Regras de pasta. no-restricted-syntax não se soma entre blocos: cada bloco
  // lista tudo o que vale para aquele grupo de arquivos. A única exceção de
  // cada regra é a que a define (config/ na G5 e na R1, o cliente único na R2).
  {
    files: [`api/src/**/*.${CODE}`],
    ignores: ['api/src/config/**', 'api/src/repositories/prisma.ts'],
    rules: { 'no-restricted-syntax': restricted(G5_API, R1, R2) },
  },
  { files: ['api/src/repositories/prisma.ts'], rules: { 'no-restricted-syntax': restricted(G5_API, R1) } },
  { files: ['api/src/config/**'], rules: { 'no-restricted-syntax': restricted(R2) } },
  {
    files: [`api/**/*.${CODE}`],
    ignores: ['api/src/**', 'api/prisma/seed.ts'],
    rules: { 'no-restricted-syntax': restricted(R1, R2) },
  },
  { files: ['api/prisma/seed.ts'], rules: { 'no-restricted-syntax': restricted(R1) } },
  {
    files: [`web/src/**/*.${CODE}`],
    ignores: ['web/src/config/**'],
    rules: { 'no-restricted-syntax': restricted(G5_WEB, R1) },
  },
  {
    files: [`web/**/*.${CODE}`],
    ignores: ['web/src/**'],
    rules: { 'no-restricted-syntax': restricted(R1) },
  },
)
