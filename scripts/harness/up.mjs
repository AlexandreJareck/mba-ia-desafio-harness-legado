#!/usr/bin/env node
// npm run up: sobe uma cópia isolada do Balcão (banco, API, worker e front)
// a partir desta pasta. Pode rodar de novo sem derrubar. Detalhes: docs/ambiente.md
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  HarnessError,
  acquireLock,
  allocatePorts,
  checkRecord,
  checkDocker,
  checkGit,
  checkNode,
  compose,
  composeDbPort,
  fail,
  identity,
  killOrphans,
  killRecorded,
  loadState,
  log,
  parseEnv,
  procCommand,
  procInfo,
  readFrom,
  readJson,
  renderEnv,
  saveState,
  sh,
  sha256,
  shToLog,
  sleep,
  tailFile,
  tcpOpen,
  verifyRecord,
  warn,
  writeIfChanged,
  writeJsonAtomic,
} from './lib/core.mjs'

const MAX_PORT_RETRIES = 3

checkNode()
checkGit()
const ident = identity()
const API_DIR = path.join(ident.root, 'api')
const WEB_DIR = path.join(ident.root, 'web')
const logFile = (name) => path.join(ident.logsDir, `${name}.log`)

let state
let releaseLock = () => {}
const startedNow = new Set()

function cleanupStarted() {
  for (const name of startedNow) {
    const rec = state?.services[name]
    if (rec && verifyRecord(rec)) killRecorded(rec)
    else if (rec) killOrphans(rec, ident.root)
    if (state) delete state.services[name]
  }
  startedNow.clear()
  if (state) saveState(ident, state)
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    console.error(`\n[balcao] ${sig} recebido: encerrando o que esta subida iniciou (o banco fica).`)
    try {
      cleanupStarted()
    } finally {
      releaseLock()
      process.exit(130)
    }
  })
}

// ------------------------------------------------------------ instalação
function lockHash(dir) {
  const lock = path.join(dir, 'package-lock.json')
  if (!fs.existsSync(lock)) fail(`${path.relative(ident.root, lock) || lock} não existe: sem ele a instalação não é determinística.`)
  const major = process.versions.node.split('.')[0]
  return sha256(fs.readFileSync(lock, 'utf8') + `|node${major}|${process.platform}|${process.arch}`)
}
const installStamp = (dir) => path.join(dir, 'node_modules', '.balcao-install.json')
const needsInstall = (dir) => readJson(installStamp(dir))?.hash !== lockHash(dir)

function install(dir) {
  const rel = path.relative(ident.root, dir) || '.'
  log(`instalando dependências em ${rel} (npm ci)...`)
  const code = shToLog('npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir, logFile: logFile('install'), label: `npm ci (${rel})` })
  if (code !== 0) fail(`npm ci falhou em ${rel}. Fim do log (${logFile('install')}):\n${tailFile(logFile('install'))}`)
  writeJsonAtomic(installStamp(dir), { hash: lockHash(dir), at: new Date().toISOString() })
}

function prismaHash() {
  return sha256(fs.readFileSync(path.join(API_DIR, 'prisma', 'schema.prisma'), 'utf8') + lockHash(API_DIR))
}
const prismaStamp = () => path.join(API_DIR, 'node_modules', '.balcao-prisma.json')
function needsGenerate() {
  const client = path.join(API_DIR, 'node_modules', '.prisma', 'client', 'index.js')
  return !fs.existsSync(client) || readJson(prismaStamp())?.hash !== prismaHash()
}
const prismaBin = () => path.join(API_DIR, 'node_modules', '.bin', 'prisma')

// ------------------------------------------------------------ configuração
function activateHook() {
  const hook = path.join(ident.root, '.githooks', 'pre-commit')
  if (!fs.existsSync(hook)) fail('.githooks/pre-commit não existe nesta cópia.')
  if ((fs.statSync(hook).mode & 0o111) === 0) fs.chmodSync(hook, 0o755)
  const set = sh('git', ['config', 'core.hooksPath', '.githooks'], { cwd: ident.root })
  const got = sh('git', ['config', '--get', 'core.hooksPath'], { cwd: ident.root }).stdout.trim()
  if (set.code !== 0 || got !== '.githooks') fail(`não consegui ativar o hook (core.hooksPath = "${got}"): ${set.stderr.trim()}`)
}

const dbUrl = (port, db) => `postgresql://balcao:balcao@localhost:${port}/${db}`

function writeEnvFiles(ports) {
  const examplePath = path.join(API_DIR, '.env.example')
  const envPath = path.join(API_DIR, '.env')
  const example = fs.readFileSync(examplePath, 'utf8')
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : null
  const current = parseEnv(existing)
  const managed = {
    DATABASE_URL: dbUrl(ports.db, 'balcao'),
    DATABASE_URL_TEST: dbUrl(ports.db, 'balcao_test'),
    UPLOAD_DIR: ident.uploadsDir,
    PORT: String(ports.api),
    TRIAGE_INTERVAL_MS: current.TRIAGE_INTERVAL_MS || '2000',
    WEB_ORIGIN: `http://localhost:${ports.web},http://127.0.0.1:${ports.web}`,
  }
  const apiText = renderEnv(example, existing, managed)
  writeIfChanged(envPath, apiText)
  const webPath = path.join(WEB_DIR, '.env.local')
  const webExisting = fs.existsSync(webPath) ? fs.readFileSync(webPath, 'utf8') : null
  const webText = renderEnv('', webExisting, { VITE_API_URL: `http://localhost:${ports.api}` })
  writeIfChanged(webPath, webText)
  return { apiText, webText }
}

// Ambiente dos filhos: os valores do .env vencem variáveis soltas do shell
// (o --env-file do Node e o Vite dariam preferência ao shell).
const apiEnv = (texts) => ({ ...process.env, ...parseEnv(texts.apiText) })
const webEnv = (texts) => ({ ...process.env, ...parseEnv(texts.webText) })

// ------------------------------------------------------------ banco
async function startDb(port) {
  log(`subindo o Postgres (projeto compose ${ident.project}, porta ${port})...`)
  const r = compose(ident, ['up', '-d', 'db'], { dbPort: port, timeout: 300000 })
  if (r.code !== 0) {
    const out = r.stderr + r.stdout
    if (/port is already allocated|address already in use|ports are not available|bind/i.test(out)) return 'port-conflict'
    fail(`docker compose up falhou:\n${out.trim()}`)
  }
  const deadline = Date.now() + 120000
  while (Date.now() < deadline) {
    const ready = compose(ident, ['exec', '-T', 'db', 'pg_isready', '-h', '127.0.0.1', '-U', 'balcao', '-d', 'balcao'])
    if (ready.code === 0 && (await tcpOpen(port))) {
      const published = composeDbPort(ident)
      if (published !== port) fail(`o contêiner do banco publicou a porta ${published}, esperava ${port}.`)
      return 'ok'
    }
    await sleep(1000)
  }
  fail(`o Postgres não ficou pronto em 120 s. Veja: docker compose -p ${ident.project} logs db`)
}

function psql(sql) {
  return compose(ident, ['exec', '-T', 'db', 'psql', '-U', 'balcao', '-d', 'balcao', '-tAc', sql])
}

async function migrate(url, label) {
  for (let attempt = 1; ; attempt++) {
    const code = shToLog(prismaBin(), ['migrate', 'deploy'], {
      cwd: API_DIR,
      env: { ...process.env, DATABASE_URL: url },
      logFile: logFile('db'),
      label: `prisma migrate deploy (${label})`,
    })
    if (code === 0) return
    if (attempt >= 3) fail(`prisma migrate deploy falhou (${label}). Fim do log (${logFile('db')}):\n${tailFile(logFile('db'))}`)
    await sleep(2000)
  }
}

// ------------------------------------------------------------ serviços
const SERVICES = {
  api: { dir: API_DIR, args: () => ['run', 'dev'], env: apiEnv },
  worker: { dir: API_DIR, args: () => ['run', 'worker'], env: apiEnv },
  web: { dir: WEB_DIR, args: (ports) => ['run', 'dev', '--', '--port', String(ports.web), '--strictPort'], env: webEnv },
}

function serviceHash(name, ports, texts) {
  const s = SERVICES[name]
  return sha256(JSON.stringify([s.args(ports), name === 'web' ? texts.webText : texts.apiText]))
}

async function startService(name, ports, texts) {
  const s = SERVICES[name]
  const file = logFile(name)
  fs.appendFileSync(file, `\n=== ${new Date().toISOString()} npm ${s.args(ports).join(' ')}\n`)
  const offset = fs.statSync(file).size
  const fd = fs.openSync(file, 'a')
  const child = spawn('npm', s.args(ports), { cwd: s.dir, env: s.env(texts), detached: true, stdio: ['ignore', fd, fd] })
  fs.closeSync(fd)
  let spawnError = null
  child.once('error', (e) => (spawnError = e))
  child.unref()
  const t0 = Date.now()
  const self = procCommand(process.pid)
  let prev = null
  let rec = { pid: child.pid, pgid: child.pid, log: file, logOffset: offset }
  // Espera o comando estabilizar (npm troca o título do processo ao iniciar)
  // antes de gravar a identidade usada pelo down.
  for (let i = 0; i < 40; i++) {
    await sleep(200)
    if (spawnError) fail(`não consegui iniciar ${name}: ${spawnError.message}`)
    const info = procInfo(child.pid)
    if (!info) break
    const cmd = procCommand(child.pid)
    if (cmd && cmd !== self && cmd === prev && Date.now() - t0 > 1200) {
      rec = { ...rec, pgid: info.pgid, lstart: info.lstart, startKey: info.startKey, command: cmd }
      break
    }
    prev = cmd
  }
  rec.hash = serviceHash(name, ports, texts)
  rec.startedAt = new Date().toISOString()
  state.services[name] = rec
  startedNow.add(name)
  saveState(ident, state)
  return rec
}

function stopService(name, why) {
  const rec = state.services[name]
  if (!rec) return
  if (verifyRecord(rec)) {
    log(`parando ${name} (pid ${rec.pid}): ${why}`)
    killRecorded(rec)
  } else {
    killOrphans(rec, ident.root)
  }
  delete state.services[name]
  startedNow.delete(name)
  saveState(ident, state)
}

async function getJson(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) })
    return { status: res.status, body: await res.json().catch(() => null) }
  } catch {
    return null
  }
}

async function getStatus(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) })
    await res.arrayBuffer()
    return res.status
  } catch {
    return null
  }
}

// 'ok' | 'port-conflict' | lança erro com o log.
async function waitReady(name, rec, ports, { timeoutMs, fresh }) {
  const deadline = Date.now() + timeoutMs
  const since = fresh ? rec.logOffset : fs.existsSync(rec.log) ? fs.statSync(rec.log).size : 0
  const t0 = Date.now()
  const conflict = name === 'api' ? /EADDRINUSE/ : name === 'web' ? /already in use|EADDRINUSE/i : null
  while (Date.now() < deadline) {
    const out = readFrom(rec.log, since)
    if (conflict && conflict.test(out)) return 'port-conflict'
    const alive = rec.startKey ? verifyRecord(rec) : false
    if (!alive) {
      if (!fresh) return 'dead'
      fail(`${name} morreu logo depois de subir. Fim do log (${rec.log}):\n${tailFile(rec.log)}`)
    }
    if (name === 'api') {
      const r = await getJson(`http://127.0.0.1:${ports.api}/api/health`)
      if (r && r.status === 200 && r.body?.status === 'ok' && r.body?.db === 'ok') return 'ok'
    } else if (name === 'web') {
      if ((await getStatus(`http://localhost:${ports.web}/`)) === 200) return 'ok'
    } else if (name === 'worker') {
      if (!fresh) return 'ok'
      // Pronto = anunciou o laço e passou um ciclo inicial sem erro capturado.
      if (/erro no worker/.test(out)) fail(`worker falhou no primeiro ciclo de triagem. Fim do log (${rec.log}):\n${tailFile(rec.log)}`)
      if (/worker de triagem rodando/.test(out) && Date.now() - t0 > 3000) return 'ok'
    }
    await sleep(500)
  }
  if (!fresh) return 'dead'
  fail(`${name} não ficou pronto em ${Math.round(timeoutMs / 1000)} s. Fim do log (${rec.log}):\n${tailFile(rec.log)}`)
}

// ------------------------------------------------------------ fluxo principal
async function main() {
  checkDocker()
  fs.mkdirSync(ident.logsDir, { recursive: true })
  fs.mkdirSync(ident.uploadsDir, { recursive: true })
  releaseLock = await acquireLock(ident.lockDir, { what: 'esta cópia (outro up/down em andamento)', waitMs: 15 * 60000 })
  state = loadState(ident)

  // Registros de processos: mantém só os que ainda são os mesmos processos.
  const alive = {}
  for (const name of Object.keys(SERVICES)) {
    const rec = state.services[name]
    if (!rec) continue
    const check = checkRecord(rec)
    if (check.ok) alive[name] = rec
    else {
      log(`${name}: registro anterior descartado (${check.reason}).`)
      const n = killOrphans(rec, ident.root)
      if (n) log(`${name}: encerrei ${n} processo(s) órfão(s) de uma subida anterior.`)
      delete state.services[name]
    }
  }
  saveState(ident, state)

  activateHook()

  // Dependências (npm ci só quando o lockfile mudou ou falta node_modules).
  if (needsInstall(ident.root)) install(ident.root)
  if (needsInstall(API_DIR)) {
    for (const n of ['api', 'worker']) if (alive[n]) (stopService(n, 'dependências da API vão ser reinstaladas'), delete alive[n])
    install(API_DIR)
  }
  if (needsInstall(WEB_DIR)) {
    if (alive.web) (stopService('web', 'dependências do front vão ser reinstaladas'), delete alive.web)
    install(WEB_DIR)
  }
  if (needsGenerate()) {
    for (const n of ['api', 'worker']) if (alive[n]) (stopService(n, 'cliente Prisma vai ser gerado de novo'), delete alive[n])
    log('gerando o cliente Prisma...')
    const code = shToLog(prismaBin(), ['generate'], { cwd: API_DIR, logFile: logFile('install'), label: 'prisma generate' })
    if (code !== 0) fail(`prisma generate falhou. Fim do log (${logFile('install')}):\n${tailFile(logFile('install'))}`)
    writeJsonAtomic(prismaStamp(), { hash: prismaHash(), at: new Date().toISOString() })
  }

  // Portas.
  const bad = { api: new Set(), web: new Set(), db: new Set() }
  const runningDb = composeDbPort(ident)
  let ports = await allocatePorts(ident, state.ports, {
    keep: { db: runningDb !== null && runningDb === state.ports.db, api: Boolean(alive.api), web: Boolean(alive.web) },
    bad,
  })
  state.ports = ports
  saveState(ident, state)

  // Banco.
  for (let attempt = 0; ; attempt++) {
    if ((await startDb(ports.db)) === 'ok') break
    if (attempt >= MAX_PORT_RETRIES) fail(`a porta do banco continua em conflito depois de ${attempt + 1} tentativas.`)
    warn(`porta ${ports.db} do banco em uso por outro processo; escolhendo outra.`)
    bad.db.add(ports.db)
    ports = await allocatePorts(ident, ports, { bad, only: ['db'] })
    state.ports = ports
    saveState(ident, state)
  }
  let texts = writeEnvFiles(ports)
  log('aplicando migrations...')
  await migrate(dbUrl(ports.db, 'balcao'), 'balcao')
  if (!psql("SELECT 1 FROM pg_database WHERE datname='balcao_test'").stdout.includes('1')) {
    const c = compose(ident, ['exec', '-T', 'db', 'createdb', '-U', 'balcao', 'balcao_test'])
    if (c.code !== 0 && !/already exists/.test(c.stderr)) fail(`não consegui criar o banco balcao_test: ${c.stderr.trim()}`)
  }
  await migrate(dbUrl(ports.db, 'balcao_test'), 'balcao_test')
  log('carregando a seed...')
  const seedCode = shToLog('npm', ['run', 'seed'], { cwd: API_DIR, env: apiEnv(texts), logFile: logFile('seed'), label: 'npm run seed' })
  if (seedCode !== 0) fail(`a seed falhou. Fim do log (${logFile('seed')}):\n${tailFile(logFile('seed'))}`)

  // Processos: API, worker (processo separado) e front.
  const status = {}
  for (const name of ['api', 'worker', 'web']) {
    for (let attempt = 0; ; attempt++) {
      const want = serviceHash(name, ports, texts)
      const rec = state.services[name]
      if (rec && !startedNow.has(name)) {
        if (rec.hash === want && (await waitReady(name, rec, ports, { timeoutMs: 15000, fresh: false })) === 'ok') {
          status[name] = `já estava rodando (pid ${rec.pid})`
          break
        }
        stopService(name, rec.hash === want ? 'não respondeu' : 'configuração mudou')
      }
      log(`iniciando ${name}...`)
      const started = await startService(name, ports, texts)
      const result = await waitReady(name, started, ports, { timeoutMs: name === 'worker' ? 60000 : 120000, fresh: true })
      if (result === 'ok') {
        status[name] = `iniciado (pid ${started.pid})`
        break
      }
      // EADDRINUSE: outro processo pegou a porta depois da escolha.
      stopService(name, 'porta em uso')
      if (attempt >= MAX_PORT_RETRIES) fail(`${name}: porta continua em conflito depois de ${attempt + 1} tentativas. Veja ${started.log}`)
      const key = name === 'web' ? 'web' : 'api'
      warn(`porta ${ports[key]} de ${name} foi tomada por outro processo; escolhendo outra.`)
      bad[key].add(ports[key])
      ports = await allocatePorts(ident, ports, { bad, only: [key] })
      state.ports = ports
      saveState(ident, state)
      texts = writeEnvFiles(ports)
    }
  }
  startedNow.clear()
  saveState(ident, state)

  const container = compose(ident, ['ps', '--format', '{{.Name}}', 'db']).stdout.trim() || `${ident.project}-db-1`
  const lines = [
    '',
    `Balcão no ar — cópia ${ident.root}`,
    `  API:            http://localhost:${ports.api}   (saúde: http://localhost:${ports.api}/api/health) — ${status.api}`,
    `  Front:          http://localhost:${ports.web}   — ${status.web}`,
    `  Worker:         ${status.worker}`,
    `  Banco:          ${dbUrl(ports.db, 'balcao')}`,
    `                  (testes: ${dbUrl(ports.db, 'balcao_test')})`,
    `                  projeto compose ${ident.project}, contêiner ${container}, volume ${ident.project}_pgdata`,
    `  Anexos:         ${ident.uploadsDir}`,
    `  Logs:           ${ident.logsDir}`,
    `  Estado:         ${ident.statePath}`,
    `  Para derrubar:  npm run down   (nesta pasta)`,
    '',
  ]
  console.log(lines.join('\n'))
}

main()
  .then(() => {
    releaseLock()
    process.exit(0)
  })
  .catch((err) => {
    console.error(`\n[balcao] ERRO: ${err instanceof HarnessError ? err.message : err.stack || err}`)
    try {
      if (startedNow.size) console.error('[balcao] encerrando os processos que esta subida iniciou; o banco e os dados ficam.')
      cleanupStarted()
    } catch (e) {
      console.error(`[balcao] falha ao limpar: ${e.message}`)
    }
    releaseLock()
    process.exit(1)
  })
