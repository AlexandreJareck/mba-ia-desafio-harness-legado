// Gates de lint: G2 (lint geral), G5 (variáveis de ambiente só em config/)
// e as regras próprias R1 e R2 (docs/regras-proprias.md).
// As mensagens de G5, R1 e R2 começam com o ID: scripts/gates.mjs usa esse
// prefixo para montar a lista final. Qualquer outra mensagem conta como G2.
import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// esquery não aceita "/" dentro de regex de seletor, por isso o \x2F.
// O trecho ([^\x2F@\s]*@)? cobre credenciais na URL (postgresql://user:senha@localhost).
const LOCAL_URL = String.raw`/(https?|wss?|postgres(ql)?):\x2F\x2F([^\x2F@\s]*@)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\x5B::1\x5D)/i`
const R1_MSG = 'R1 endereço local fixo fora de config/: leia o endereço da configuração da cópia (docs/regras-proprias.md).'
const R1 = [
  { selector: `Literal[value=${LOCAL_URL}]`, message: R1_MSG },
  { selector: `TemplateElement[value.raw=${LOCAL_URL}]`, message: R1_MSG },
]

const R2_MSG = 'R2 new PrismaClient() fora de api/src/repositories/prisma.ts: use o cliente único (docs/regras-proprias.md).'
const R2 = [
  { selector: "NewExpression[callee.name='PrismaClient']", message: R2_MSG },
  { selector: "NewExpression[callee.property.name='PrismaClient']", message: R2_MSG },
]

const G5_API_MSG = 'G5 process.env fora de api/src/config/.'
const G5_API = [
  { selector: "MemberExpression[object.name='process'][property.name='env']", message: G5_API_MSG },
  { selector: "MemberExpression[object.name='process'][property.value='env']", message: G5_API_MSG },
  { selector: "MemberExpression[object.property.name='process'][property.name='env']", message: G5_API_MSG },
  { selector: "VariableDeclarator[init.name='process'] > ObjectPattern > Property[key.name='env']", message: G5_API_MSG },
]

const G5_WEB_MSG = 'G5 import.meta.env fora de web/src/config/.'
const G5_WEB = [
  { selector: "MemberExpression[object.type='MetaProperty'][property.name='env']", message: G5_WEB_MSG },
  { selector: "MemberExpression[object.type='MetaProperty'][property.value='env']", message: G5_WEB_MSG },
  { selector: "VariableDeclarator[init.type='MetaProperty'] > ObjectPattern > Property[key.name='env']", message: G5_WEB_MSG },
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
    files: ['**/*.{ts,tsx,mts,cts,js,mjs,cjs}'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'all' }],
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-ignore': true, 'ts-expect-error': true, 'ts-nocheck': true }],
    },
  },
  { files: ['web/**/*.{ts,tsx}'], languageOptions: { globals: { ...globals.browser } } },

  // Regras de pasta. no-restricted-syntax não se soma entre blocos: cada bloco
  // lista tudo o que vale para aquele grupo de arquivos. A única exceção de
  // cada regra é a que a define (config/ na G5 e na R1, o cliente único na R2).
  {
    files: ['api/src/**/*.{ts,mts,cts,js,mjs,cjs}'],
    ignores: ['api/src/config/**', 'api/src/repositories/prisma.ts'],
    rules: { 'no-restricted-syntax': restricted(G5_API, R1, R2) },
  },
  { files: ['api/src/repositories/prisma.ts'], rules: { 'no-restricted-syntax': restricted(G5_API, R1) } },
  { files: ['api/src/config/**'], rules: { 'no-restricted-syntax': restricted(R2) } },
  {
    files: ['api/**/*.{ts,mts,cts,js,mjs,cjs}'],
    ignores: ['api/src/**', 'api/prisma/seed.ts'],
    rules: { 'no-restricted-syntax': restricted(R1, R2) },
  },
  { files: ['api/prisma/seed.ts'], rules: { 'no-restricted-syntax': restricted(R1) } },
  {
    files: ['web/src/**/*.{ts,tsx,mts,js,mjs}'],
    ignores: ['web/src/config/**'],
    rules: { 'no-restricted-syntax': restricted(G5_WEB, R1) },
  },
  {
    files: ['web/**/*.{ts,tsx,mts,js,mjs}'],
    ignores: ['web/src/**'],
    rules: { 'no-restricted-syntax': restricted(R1) },
  },
)
