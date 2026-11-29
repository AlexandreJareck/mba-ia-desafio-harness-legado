#!/usr/bin/env node
// Comando único de gates do Balcão: `npm run gates` (na raiz).
//
// Roda TODAS as verificações, mesmo quando uma falha, e termina com a lista
// final: uma linha por violação, "<ID> <arquivo>" (G10 de dependência traz
// também o nome do pacote). Sai com código 1 se houver violação ou se alguma
// ferramenta quebrar sem produzir diagnóstico (falha de infraestrutura, que
// nunca vira "gate verde" nem violação inventada).
//
//   G1  tsc --noEmit em api/ e web/
//   G2  ESLint (sem warning) em api/ e web/
//   G3  Vitest: api/src/**/*.test.ts
//   G4 G6 G7 G8 G9  dependency-cruiser (.dependency-cruiser.cjs)
//   G5 R1 R2  ESLint no-restricted-syntax (eslint.config.mjs)
//   G10 Knip em api/ e web/ (api/knip.json, web/knip.json)
//
// Detalhes: docs/gates.md
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TMP = mkdtempSync(path.join(tmpdir(), 'balcao-gates-'))
const violations = []
const infra = []

const rel = (p) => path.relative(ROOT, path.isAbsolute(p) ? p : path.join(ROOT, p)).split(path.sep).join('/')
const add = (id, file, extra = '') => violations.push({ id, file: rel(file), extra })

function run(label, cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(cmd, args, {
      cwd: opts.cwd || ROOT,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('error', (err) => resolve({ label, code: -1, stdout, stderr: stderr + String(err), ms: Date.now() - started }))
    child.on('close', (code) => resolve({ label, code, stdout, stderr, ms: Date.now() - started }))
  })
}

function bin(pkgDir, relPath) {
  const p = path.join(ROOT, pkgDir, 'node_modules', relPath)
  if (!existsSync(p)) {
    return null
  }
  return p
}

function missing(gate, what) {
  infra.push(`${gate}: ${what} não encontrado. Instale as dependências com \`npm run up\` (ou \`npm ci\` na raiz, em api/ e em web/).`)
}

function tail(text, n = 15) {
  return text.trim().split('\n').slice(-n).join('\n')
}

// ---------------------------------------------------------------- G1: tsc
async function g1(pkg) {
  const tsc = bin(pkg, 'typescript/bin/tsc')
  if (!tsc) return missing('G1', `${pkg}/node_modules/typescript`)
  const r = await run(`G1 tsc ${pkg}`, process.execPath, [tsc, '-p', `${pkg}/tsconfig.json`, '--noEmit', '--pretty', 'false'])
  const out = r.stdout + r.stderr
  let found = 0
  for (const line of out.split('\n')) {
    const m = line.match(/^(.+?)\((\d+),\d+\): error (TS\d+)/)
    if (m) {
      add('G1', m[1].trim(), `(linha ${m[2]}: ${m[3]})`)
      found++
    }
  }
  if (r.code !== 0 && found === 0) infra.push(`G1 tsc em ${pkg} saiu com código ${r.code} sem apontar arquivo:\n${tail(out)}`)
  return report(r, found)
}

// ------------------------------------------------- G2 / G5 / R1 / R2: ESLint
async function eslint() {
  const cli = bin('.', 'eslint/bin/eslint.js')
  if (!cli) return missing('G2', 'node_modules/eslint')
  const outFile = path.join(TMP, 'eslint.json')
  const r = await run('G2/G5/R1/R2 eslint', process.execPath, [cli, 'api', 'web', '--format', 'json', '--output-file', outFile])
  let found = 0
  if (!existsSync(outFile)) {
    infra.push(`ESLint saiu com código ${r.code} sem relatório:\n${tail(r.stdout + r.stderr)}`)
    return report(r, found)
  }
  let results
  try {
    results = JSON.parse(readFileSync(outFile, 'utf8'))
  } catch (err) {
    infra.push(`ESLint gerou relatório ilegível: ${err.message}`)
    return report(r, found)
  }
  for (const file of results) {
    for (const msg of file.messages) {
      const prefixed = msg.message.match(/^(G5|R1|R2) /)
      const id = prefixed ? prefixed[1] : 'G2'
      add(id, file.filePath, `(linha ${msg.line || 0}: ${msg.ruleId || (msg.fatal ? 'erro de parse' : 'eslint')})`)
      found++
    }
  }
  if (r.code !== 0 && found === 0) infra.push(`ESLint saiu com código ${r.code} sem apontar arquivo:\n${tail(r.stdout + r.stderr)}`)
  return report(r, found)
}

// ----------------------------------------------------------- G3: Vitest
async function g3() {
  const vitest = bin('api', 'vitest/vitest.mjs')
  if (!vitest) return missing('G3', 'api/node_modules/vitest')
  const outFile = path.join(TMP, 'vitest.json')
  const r = await run('G3 vitest api', process.execPath, [vitest, 'run', '--reporter=json', `--outputFile=${outFile}`], {
    cwd: path.join(ROOT, 'api'),
  })
  let found = 0
  if (!existsSync(outFile)) {
    infra.push(`Vitest saiu com código ${r.code} sem relatório:\n${tail(r.stdout + r.stderr)}`)
    return report(r, found)
  }
  let data
  try {
    data = JSON.parse(readFileSync(outFile, 'utf8'))
  } catch (err) {
    infra.push(`Vitest gerou relatório ilegível: ${err.message}`)
    return report(r, found)
  }
  for (const file of data.testResults || []) {
    const failed = file.status !== 'passed' || (file.assertionResults || []).some((a) => a.status === 'failed')
    if (failed) {
      add('G3', file.name)
      found++
    }
  }
  if (r.code !== 0 && found === 0) infra.push(`Vitest saiu com código ${r.code} sem apontar arquivo:\n${tail(r.stdout + r.stderr)}`)
  if (!data.numTotalTests) infra.push('Vitest não encontrou nenhum teste em api/src/**/*.test.ts.')
  return report(r, found)
}

// ------------------------------------- G4 / G6 / G7 / G8 / G9: dependency-cruiser
async function depcruise() {
  const cli = bin('.', 'dependency-cruiser/bin/dependency-cruiser.mjs')
  if (!cli) return missing('G4-G9', 'node_modules/dependency-cruiser')
  const targets = ['api/src', 'api/prisma', 'api/test', 'web/src', 'web/vite.config.ts'].filter((t) => existsSync(path.join(ROOT, t)))
  const r = await run('G4/G6/G7/G8/G9 dependency-cruiser', process.execPath, [
    cli,
    ...targets,
    '--config',
    '.dependency-cruiser.cjs',
    '--output-type',
    'json',
  ])
  let found = 0
  let data
  try {
    data = JSON.parse(r.stdout)
  } catch {
    infra.push(`dependency-cruiser saiu com código ${r.code} sem relatório:\n${tail(r.stderr || r.stdout)}`)
    return report(r, found)
  }
  for (const v of data.summary.violations || []) {
    const id = v.rule.name
    if (id === 'G9' && Array.isArray(v.cycle)) {
      add(id, v.from)
      for (const step of v.cycle) add(id, typeof step === 'string' ? step : step.name)
    } else {
      add(id, v.from, `-> ${v.to}`)
    }
    found++
  }
  if (!data.modules || data.modules.length === 0) infra.push('dependency-cruiser não analisou nenhum arquivo.')
  return report(r, found)
}

// ------------------------------------------------------------ G10: Knip
const KNIP_KINDS = {
  files: 'arquivo sem uso',
  dependencies: 'dependência sem uso',
  devDependencies: 'devDependency sem uso',
  optionalPeerDependencies: 'peerDependency sem uso',
  unlisted: 'dependência usada e não declarada',
  binaries: 'binário não declarado',
  unresolved: 'import não resolvido',
  exports: 'export sem uso',
  nsExports: 'export sem uso (namespace)',
  types: 'tipo exportado sem uso',
  nsTypes: 'tipo exportado sem uso (namespace)',
  enumMembers: 'membro de enum sem uso',
  classMembers: 'membro de classe sem uso',
  duplicates: 'export duplicado',
}

async function g10(pkg) {
  const cli = bin('.', 'knip/bin/knip.js')
  if (!cli) return missing('G10', 'node_modules/knip')
  const r = await run(`G10 knip ${pkg}`, process.execPath, [cli, '--directory', pkg, '--reporter', 'json', '--no-progress'])
  let found = 0
  let data
  try {
    data = JSON.parse(r.stdout)
  } catch {
    infra.push(`Knip em ${pkg} saiu com código ${r.code} sem relatório:\n${tail(r.stderr || r.stdout)}`)
    return report(r, found)
  }
  for (const issue of data.issues || []) {
    const file = path.join(pkg, issue.file)
    for (const [kind, label] of Object.entries(KNIP_KINDS)) {
      const list = issue[kind]
      if (!Array.isArray(list) || list.length === 0) continue
      for (const item of list) {
        const name = item.name || (Array.isArray(item) ? item.map((x) => x.name).join(', ') : '')
        const isDep = /ependencies$|^unlisted$|^binaries$/.test(kind)
        add('G10', file, isDep ? `${name} (${label})` : kind === 'files' ? `(${label})` : `${name} (${label})`)
        found++
      }
    }
  }
  if (r.code !== 0 && found === 0) infra.push(`Knip em ${pkg} saiu com código ${r.code} sem apontar arquivo:\n${tail(r.stderr || r.stdout)}`)
  return report(r, found)
}

function report(r, found) {
  const status = found > 0 ? `${found} violação(ões)` : r.code === 0 ? 'ok' : `código ${r.code}`
  console.log(`- ${r.label}: ${status} (${(r.ms / 1000).toFixed(1)}s)`)
}

console.log('Gates do Balcão: rodando todas as verificações...')
await Promise.allSettled([g1('api'), g1('web'), eslint(), g3(), depcruise(), g10('api'), g10('web')]).then((results) => {
  for (const res of results) if (res.status === 'rejected') infra.push(`erro no orquestrador: ${res.reason?.stack || res.reason}`)
})
rmSync(TMP, { recursive: true, force: true })

// Lista final: uma linha por violação, sem repetir a mesma linha.
const order = (id) => (id.startsWith('G') ? Number(id.slice(1)) : 100 + Number(id.slice(1)))
const seen = new Set()
const lines = []
for (const v of violations.sort((a, b) => order(a.id) - order(b.id) || a.file.localeCompare(b.file))) {
  const line = `${v.id} ${v.file}${v.extra ? ` ${v.extra}` : ''}`
  if (!seen.has(line)) {
    seen.add(line)
    lines.push(line)
  }
}

console.log('')
if (infra.length > 0) {
  console.log('Falhas de ferramenta (não são violações de código, mas reprovam os gates):')
  for (const msg of infra) console.log(`ERRO-FERRAMENTA ${msg}`)
  console.log('')
}
if (lines.length === 0 && infra.length === 0) {
  console.log('Gates: tudo passou (G1-G10, R1, R2).')
  process.exit(0)
}
console.log(`Violações (${lines.length}):`)
for (const line of lines) console.log(line)
process.exit(1)
