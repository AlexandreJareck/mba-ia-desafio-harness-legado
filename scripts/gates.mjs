#!/usr/bin/env node
// Comando único de gates do Balcão: `npm run gates` (na raiz).
//
// Roda TODAS as verificações, mesmo quando uma falha, e termina com a lista
// final: uma linha por violação, "<ID> <arquivo>" (G10 de dependência traz
// também o nome do pacote). Sai com código 1 se houver violação ou se alguma
// ferramenta quebrar sem produzir diagnóstico (falha de infraestrutura, que
// nunca vira "gate verde" nem violação inventada).
//
//   G1  tsc --noEmit em api/ e web/ (código e arquivos de configuração)
//   G2  ESLint (sem warning) em api/ e web/
//   G3  Vitest: api/src/**/*.test.ts
//   G4 G6 G7 G8 G9  dependency-cruiser (.dependency-cruiser.cjs)
//   G5 R1 R2  ESLint no-restricted-syntax (eslint.config.mjs)
//   G10 Knip em api/ e web/ (api/knip.json, web/knip.json)
//
// Detalhes: docs/gates.md
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TMP = mkdtempSync(path.join(tmpdir(), 'balcao-gates-'))
const violations = []
const infra = []

const rel = (p) => path.relative(ROOT, path.isAbsolute(p) ? p : path.join(ROOT, p)).split(path.sep).join('/')
const add = (id, file, extra = '') => violations.push({ id, file: rel(file), extra })

// Ferramentas em execução: num Ctrl+C, são encerradas antes de apagar o TMP
// (senão o Vitest recria o diretório ao gravar o relatório).
const children = new Set()

function run(label, cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(cmd, args, {
      cwd: opts.cwd || ROOT,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true, // grupo próprio: o Ctrl+C encerra a ferramenta e os workers dela de uma vez
    })
    children.add(child)
    child.on('exit', () => children.delete(child))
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

// Verificações que dependem do node_modules e dos tsconfigs de cada pacote.
const DEPENDENT = { api: 'G1, G3 e G10 de api', web: 'G1 e G10 de web' }

// Projetos do tsc por pacote: o código (src, testes, seed) e os arquivos de
// configuração das ferramentas (vite.config.ts, vitest*.config.mts).
const TSCONFIGS = {
  api: ['api/tsconfig.json', 'api/tsconfig.config.json'],
  web: ['web/tsconfig.json', 'web/tsconfig.node.json'],
}

// Antes de rodar, confere o que as ferramentas de cada pacote precisam: o
// node_modules do pacote e tsconfigs legíveis. Sem isso, tsc, Vitest e Knip
// apontariam violações inventadas (tipos de node_modules, testes "quebrados",
// arquivos "sem uso"). O pacote com problema vira ERRO-FERRAMENTA e as
// verificações que dependem dele não rodam; os gates reprovam do mesmo jeito.
async function preflight(pkg) {
  if (!existsSync(path.join(ROOT, pkg, 'node_modules'))) {
    infra.push(`${pkg}/node_modules não existe: ${DEPENDENT[pkg]} não rodaram. Instale com \`npm run up\` (ou \`npm ci\` em ${pkg}/).`)
    return false
  }
  const tsLib = bin(pkg, 'typescript/lib/typescript.js')
  if (!tsLib) return true // g1 acusa a falta do TypeScript
  // O próprio parser do TypeScript do pacote: `tsc --showConfig` aceita JSON
  // quebrado em silêncio e descarta as opções, o que geraria erros de tipo falsos.
  const ts = createRequire(import.meta.url)(tsLib)
  let ok = true
  for (const cfg of TSCONFIGS[pkg]) {
    const file = path.join(ROOT, cfg)
    const read = ts.readConfigFile(file, ts.sys.readFile)
    const errors = read.error ? [read.error] : ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(file)).errors
    const real = errors.filter((d) => d.code !== 18003) // 18003: include sem arquivo, não é config quebrada
    if (real.length) {
      const text = real.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n')
      infra.push(`${cfg} inválido: ${DEPENDENT[pkg]} não rodaram:\n${tail(text)}`)
      ok = false
    }
  }
  return ok
}

// ---------------------------------------------------------------- G1: tsc
async function g1(pkg, cfg) {
  const tsc = bin(pkg, 'typescript/bin/tsc')
  if (!tsc) return missing('G1', `${pkg}/node_modules/typescript`)
  const r = await run(`G1 tsc ${cfg}`, process.execPath, [tsc, '-p', cfg, '--noEmit', '--pretty', 'false'])
  const out = r.stdout + r.stderr
  let found = 0
  const strange = []
  for (const line of out.split('\n')) {
    if (!/error TS\d+/.test(line)) continue
    const m = line.match(/^(.+?)\((\d+),\d+\): error (TS\d+)/)
    const file = m ? rel(m[1].trim()) : ''
    // Erro sem arquivo, num tsconfig ou fora do pacote (node_modules, por
    // exemplo) é problema da ferramenta, não violação de código.
    if (m && file.startsWith(`${pkg}/`) && !file.includes('/node_modules/') && !/\/tsconfig[^/]*\.json$/.test(file)) {
      add('G1', file, `(linha ${m[2]}: ${m[3]})`)
      found++
    } else {
      strange.push(line.trim())
    }
  }
  if (strange.length) infra.push(`G1 tsc em ${cfg} acusou erro fora do código do pacote:\n${tail(strange.join('\n'))}`)
  else if (r.code !== 0 && found === 0) infra.push(`G1 tsc em ${cfg} saiu com código ${r.code} sem apontar arquivo:\n${tail(out)}`)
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

// Interrompido (Ctrl+C, hook cancelado): não deixa o diretório temporário para trás.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    for (const child of children) {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
    rmSync(TMP, { recursive: true, force: true })
    process.exit(1)
  })
}

console.log('Gates do Balcão: rodando todas as verificações...')
const [apiOk, webOk] = await Promise.all([preflight('api'), preflight('web')])
const checks = [eslint(), depcruise()]
if (apiOk) checks.push(...TSCONFIGS.api.map((cfg) => g1('api', cfg)), g3(), g10('api'))
if (webOk) checks.push(...TSCONFIGS.web.map((cfg) => g1('web', cfg)), g10('web'))
await Promise.allSettled(checks).then((results) => {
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
if (lines.length === 0) {
  console.log("Nenhuma violação de código apontada; os gates reprovam pelas falhas de ferramenta acima.")
  process.exit(1)
}
console.log(`Violações (${lines.length}):`)
for (const line of lines) console.log(line)
process.exit(1)
