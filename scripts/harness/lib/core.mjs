// Núcleo do harness de ambiente (npm run up / npm run down).
// Só usa a biblioteca padrão do Node (>= 22) e ferramentas POSIX presentes em
// Linux e macOS (ps, git, docker). Detalhes: docs/ambiente.md
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url))

export class HarnessError extends Error {}
export const fail = (msg) => {
  throw new HarnessError(msg)
}
export const log = (msg) => console.log(`[balcao] ${msg}`)
export const warn = (msg) => console.error(`[balcao] aviso: ${msg}`)
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex')

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

export function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n')
  fs.renameSync(tmp, file)
}

// Executa um comando e captura a saída (sem shell).
export function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd,
    env: opts.env || process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: opts.timeout,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (r.error) return { code: -1, stdout: '', stderr: String(r.error.message || r.error), error: r.error }
  return { code: r.status ?? -1, stdout: r.stdout || '', stderr: r.stderr || '' }
}

// Executa um comando mandando stdout/stderr para um arquivo de log.
export function shToLog(cmd, args, { cwd, env, logFile, label }) {
  fs.appendFileSync(logFile, `\n=== ${new Date().toISOString()} ${label || [cmd, ...args].join(' ')} (em ${cwd})\n`)
  const fd = fs.openSync(logFile, 'a')
  try {
    const r = spawnSync(cmd, args, { cwd, env: env || process.env, stdio: ['ignore', fd, fd] })
    if (r.error) return -1
    return r.status ?? -1
  } finally {
    fs.closeSync(fd)
  }
}

export function tailFile(file, n = 25) {
  try {
    return fs.readFileSync(file, 'utf8').trimEnd().split('\n').slice(-n).join('\n')
  } catch {
    return ''
  }
}

export function readFrom(file, offset) {
  try {
    const buf = fs.readFileSync(file)
    return buf.subarray(Math.min(offset, buf.length)).toString('utf8')
  } catch {
    return ''
  }
}

// ------------------------------------------------------------ identidade
export function identity() {
  const guess = path.resolve(LIB_DIR, '..', '..', '..')
  const r = sh('git', ['rev-parse', '--show-toplevel'], { cwd: guess })
  if (r.code !== 0) fail(`não consegui descobrir a raiz do repositório com git em ${guess}:\n${r.stderr.trim()}`)
  const root = fs.realpathSync(r.stdout.trim())
  const id = sha256(root)
  const base =
    path
      .basename(root)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[^a-z0-9]+|-+$/g, '')
      .slice(0, 30) || 'copia'
  const project = `balcao-${base}-${id.slice(0, 8)}`
  const stateDir = path.join(root, '.balcao')
  return {
    root,
    id,
    project,
    stateDir,
    statePath: path.join(stateDir, 'state.json'),
    logsDir: path.join(stateDir, 'logs'),
    uploadsDir: path.join(stateDir, 'uploads'),
    lockDir: path.join(stateDir, 'lock'),
    composeFile: path.join(root, 'docker-compose.yml'),
  }
}

export function loadState(ident) {
  const s = readJson(ident.statePath)
  if (!s || s.root !== ident.root || s.id !== ident.id) {
    // Estado ausente ou copiado de outra pasta: não vale para esta cópia.
    return { version: 1, root: ident.root, id: ident.id, project: ident.project, ports: {}, services: {} }
  }
  s.ports = s.ports || {}
  s.services = s.services || {}
  s.project = ident.project
  return s
}

export function saveState(ident, state) {
  state.updatedAt = new Date().toISOString()
  fs.mkdirSync(ident.stateDir, { recursive: true })
  writeJsonAtomic(ident.statePath, state)
}

// ------------------------------------------------------------ pré-requisitos
export function checkNode() {
  const major = Number(process.versions.node.split('.')[0])
  if (major < 22) fail(`Node.js ${process.versions.node} encontrado; o Balcão precisa do Node 22 ou superior.`)
}

export function checkGit() {
  if (sh('git', ['--version']).code !== 0) fail('git não encontrado no PATH. Instale o Git.')
}

export function checkDocker() {
  if (sh('docker', ['--version']).code !== 0) fail('docker não encontrado no PATH. Instale o Docker.')
  if (sh('docker', ['compose', 'version']).code !== 0) fail('`docker compose` (plugin v2) não encontrado. Instale o Docker Compose v2.')
  const r = sh('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 30000 })
  if (r.code !== 0 || !r.stdout.trim()) {
    fail(`o daemon do Docker não responde (o Docker está aberto/rodando?):\n${(r.stderr || r.stdout).trim()}`)
  }
}

// ------------------------------------------------------------ processos
// ps sem COLUMNS herdado: evita aviso de tela "bogus" e corte de saída.
const PS_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'COLUMNS' && k !== 'LINES'))

export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

// Marca de início imutável. No Linux, o campo starttime de /proc/<pid>/stat
// (ticks desde o boot): o lstart do ps é calculado a partir do btime, que muda
// quando o relógio é ajustado (acontece no WSL), e aí o mesmo processo
// "começa" em outro segundo. Sem /proc (macOS), vale o lstart, que lá é fixo.
function procStartTicks(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    return /^\d+$/.test(fields[19]) ? fields[19] : null
  } catch {
    return null
  }
}

// pgid, hora de início (lstart, legível) e marca de início (startKey) de um
// pid; null se não existe ou é zumbi.
export function procInfo(pid) {
  if (!isAlive(pid)) return null
  const r = sh('ps', ['-o', 'pgid=', '-o', 'stat=', '-o', 'lstart=', '-p', String(pid)], { env: PS_ENV })
  const line = r.stdout.trim()
  if (r.code !== 0 || !line) return null
  const [pgid, stat, ...rest] = line.split(/\s+/)
  if (stat.startsWith('Z')) return null
  const lstart = rest.join(' ')
  const ticks = procStartTicks(pid)
  return { pid, pgid: Number(pgid), lstart, startKey: ticks ? `ticks:${ticks}` : `lstart:${lstart}` }
}

// -ww: largura ilimitada (Linux e macOS), para o comando nunca sair cortado.
export function procCommand(pid) {
  const r = sh('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { env: PS_ENV })
  return r.code === 0 ? r.stdout.trim().replace(/\s+/g, ' ') : null
}

export function listProcs() {
  const r = sh('ps', ['-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'pgid='], { env: PS_ENV })
  return r.stdout
    .trim()
    .split('\n')
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter((a) => a.length === 3 && a.every(Number.isInteger))
    .map(([pid, ppid, pgid]) => ({ pid, ppid, pgid }))
}

function descendants(pid, procs) {
  const out = new Set()
  const queue = [pid]
  while (queue.length) {
    const p = queue.shift()
    for (const c of procs) {
      if (c.ppid === p && !out.has(c.pid)) {
        out.add(c.pid)
        queue.push(c.pid)
      }
    }
  }
  return out
}

// Confere se o registro ainda aponta para o mesmo processo que a subida iniciou:
// vivo, mesmo grupo, mesma marca de início e mesmo comando.
export function checkRecord(rec) {
  if (!rec || !rec.pid) return { ok: false, reason: 'sem pid' }
  const info = procInfo(rec.pid)
  if (!info) return { ok: false, reason: `pid ${rec.pid} não existe mais` }
  if (info.pgid !== rec.pgid) return { ok: false, reason: `grupo ${info.pgid} != ${rec.pgid}` }
  if (rec.startKey ? info.startKey !== rec.startKey : info.lstart !== rec.lstart) {
    return { ok: false, reason: `início ${info.startKey} (${info.lstart}) != ${rec.startKey} (${rec.lstart})` }
  }
  const cmd = procCommand(rec.pid)
  if (cmd !== rec.command) return { ok: false, reason: `comando "${cmd}" != "${rec.command}"` }
  return { ok: true, reason: '' }
}
export const verifyRecord = (rec) => checkRecord(rec).ok

const OWN_PGID = (() => {
  const r = sh('ps', ['-o', 'pgid=', '-p', String(process.pid)], { env: PS_ENV })
  return Number(r.stdout.trim()) || -1
})()

function signal(pid, sig) {
  try {
    process.kill(pid, sig)
    return true
  } catch {
    return false
  }
}

// Encerra um serviço registrado: grupo de processos inteiro + descendentes
// que tenham saído do grupo. SIGTERM, espera, SIGKILL só no que sobrou.
// Só deve ser chamada depois de verifyRecord(rec) === true.
export function killRecorded(rec, graceMs = 10000) {
  const pgid = rec.pgid
  if (!pgid || pgid <= 1 || pgid === OWN_PGID) return
  const procs = listProcs()
  const targets = new Set(procs.filter((p) => p.pgid === pgid).map((p) => p.pid))
  for (const d of descendants(rec.pid, procs)) targets.add(d)
  targets.add(rec.pid)
  signal(-pgid, 'SIGTERM')
  for (const t of targets) signal(t, 'SIGTERM')
  const deadline = Date.now() + graceMs
  const remaining = () => [...targets].filter((t) => procInfo(t))
  while (Date.now() < deadline && remaining().length) sleepSync(150)
  const left = remaining()
  if (left.length) {
    signal(-pgid, 'SIGKILL')
    for (const t of left) signal(t, 'SIGKILL')
    sleepSync(300)
  }
}

// Diretório de trabalho de um pid: /proc no Linux, lsof no macOS. null se não
// der para saber (aí o processo nunca é tratado como nosso).
export function procCwd(pid) {
  try {
    return fs.readlinkSync(`/proc/${pid}/cwd`)
  } catch {
    /* sem /proc: macOS */
  }
  const r = sh('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { env: PS_ENV })
  const line = r.code === 0 ? r.stdout.split('\n').find((l) => l.startsWith('n')) : null
  return line ? line.slice(1) : null
}

const inside = (dir, root) => dir === root || dir.startsWith(root.endsWith(path.sep) ? root : root + path.sep)

// Registro cujo líder morreu (ou foi trocado): encerra só os órfãos que ainda
// estão no grupo dele E trabalham dentro desta cópia (cwd sob `root`). Um
// número de grupo reaproveitado por outro programa (depois de um reboot, por
// exemplo) nunca é sinalizado. Devolve quantos encerrou.
export function killOrphans(rec, root) {
  const pgid = rec?.pgid
  if (!pgid || pgid <= 1 || pgid === OWN_PGID || !root) return 0
  const procs = listProcs()
  if (procs.some((p) => p.pid === pgid)) return 0 // o número virou de outro processo líder
  const ours = procs.filter((p) => p.pgid === pgid).filter((p) => {
    const cwd = procCwd(p.pid)
    return cwd !== null && inside(cwd, root)
  })
  if (!ours.length) return 0
  for (const p of ours) signal(p.pid, 'SIGTERM')
  const deadline = Date.now() + 5000
  const remaining = () => ours.filter((p) => procInfo(p.pid)?.pgid === pgid)
  while (Date.now() < deadline && remaining().length) sleepSync(150)
  for (const p of remaining()) signal(p.pid, 'SIGKILL')
  return ours.length
}

// Por que um registro não é mais o processo que a subida iniciou, em português
// para a saída do up/down: inexistente ou trocado por outro programa.
export function describeStale(rec) {
  const check = checkRecord(rec)
  if (check.ok) return ''
  return procInfo(rec.pid)
    ? `o pid ${rec.pid} agora é de outro processo (${check.reason}); não foi sinalizado`
    : `o processo registrado (pid ${rec.pid}) já não existe`
}

// ------------------------------------------------------------ travas (mkdir atômico)
function lockOwner() {
  const info = procInfo(process.pid)
  return { pid: process.pid, startKey: info?.startKey || null, at: Date.now(), host: os.hostname() }
}

function lockIsStale(owner, maxAgeMs) {
  if (!owner) return true
  if (owner.host && owner.host !== os.hostname()) return false
  const info = procInfo(owner.pid)
  if (!info) return true
  if (owner.startKey) return info.startKey !== owner.startKey
  // Sem marca de início não dá para provar que é o mesmo processo: só a idade decide.
  return Boolean(maxAgeMs && Date.now() - owner.at > maxAgeMs)
}

const sameOwner = (a, b) => Boolean(a && b && a.pid === b.pid && a.at === b.at && a.startKey === b.startKey)

// Cria a trava como um diretório já com o dono dentro (mkdir tmp + rename):
// nunca existe trava sem dono. Devolve a função que libera.
export async function acquireLock(dir, { what, waitMs, maxAgeMs }) {
  const ownerFile = path.join(dir, 'owner.json')
  const deadline = Date.now() + waitMs
  let told = false
  fs.mkdirSync(path.dirname(dir), { recursive: true })
  for (;;) {
    const tmp = `${dir}.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
    fs.mkdirSync(tmp)
    fs.writeFileSync(path.join(tmp, 'owner.json'), JSON.stringify(lockOwner()))
    try {
      fs.renameSync(tmp, dir)
      const release = () => {
        const o = readJson(ownerFile)
        if (o && o.pid === process.pid) fs.rmSync(dir, { recursive: true, force: true })
      }
      return release
    } catch (e) {
      fs.rmSync(tmp, { recursive: true, force: true })
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM', 'EISDIR'].includes(e.code)) throw e
    }
    const owner = readJson(ownerFile)
    // Sem dono legível, a trava acabou de ser liberada ou trocada: tenta de novo.
    if (!owner || !fs.existsSync(dir)) continue
    if (lockIsStale(owner, maxAgeMs)) {
      // Trava abandonada (processo morreu): tira do caminho e tenta de novo.
      // Se outro processo quebrou a mesma trava antes e já criou a sua, o que
      // foi movido é a trava nova dele: devolve no lugar em vez de apagar.
      const grave = `${dir}.stale.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
      try {
        fs.renameSync(dir, grave)
      } catch {
        continue // outro processo já tirou do caminho
      }
      if (sameOwner(readJson(path.join(grave, 'owner.json')), owner)) {
        fs.rmSync(grave, { recursive: true, force: true })
      } else {
        try {
          fs.renameSync(grave, dir)
        } catch {
          fs.rmSync(grave, { recursive: true, force: true })
        }
      }
      continue
    }
    if (!told) {
      log(`${what} ocupada pelo pid ${owner?.pid}; esperando...`)
      told = true
    }
    if (Date.now() > deadline) fail(`${what} continua ocupada pelo pid ${owner?.pid} (trava em ${dir}).`)
    await sleep(250)
  }
}

// ------------------------------------------------------------ portas
export const HARNESS_TMP = path.join(os.tmpdir(), 'balcao-harness')
const REGISTRY_DIR = path.join(HARNESS_TMP, 'registry')
export const PORTS_LOCK = path.join(HARNESS_TMP, 'ports.lock')
const BASES = { api: 4000, web: 5173, db: 5432 }

function canBind(port, host) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', (e) => resolve(e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT' ? 'n/a' : false))
    srv.listen({ port, host, exclusive: true }, () => srv.close(() => resolve(true)))
  })
}

function someoneListening(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = net.connect({ port, host })
    const done = (v) => {
      s.destroy()
      resolve(v)
    }
    s.setTimeout(400, () => done(false))
    s.once('connect', () => done(true))
    s.once('error', () => done(false))
  })
}

// Portas que o fetch (undici, usado pela suíte caixa-preta) e os navegadores
// recusam ("bad port", lista do padrão Fetch). Uma API na 4190 sobe, mas
// nenhum teste nem front consegue falar com ela.
const FETCH_BLOCKED = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111,
  113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548,
  554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665,
  6666, 6667, 6668, 6669, 6679, 6697, 10080,
])

export async function portFree(port) {
  if (port < 1024 || port > 65535 || FETCH_BLOCKED.has(port)) return false
  for (const host of ['127.0.0.1', '0.0.0.0', '::']) {
    if ((await canBind(port, host)) === false) return false
  }
  return !(await someoneListening(port))
}

export function tcpOpen(port, host = '127.0.0.1') {
  return someoneListening(port, host)
}

// Portas reservadas pelas outras cópias vivas (a pasta delas ainda existe).
function reservations(selfId) {
  const taken = new Map()
  let files = []
  try {
    files = fs.readdirSync(REGISTRY_DIR).filter((f) => f.endsWith('.json'))
  } catch {
    return taken
  }
  for (const f of files) {
    const file = path.join(REGISTRY_DIR, f)
    const entry = readJson(file)
    if (!entry || entry.id === selfId) continue
    if (!entry.path || !fs.existsSync(entry.path)) {
      fs.rmSync(file, { force: true })
      continue
    }
    for (const p of Object.values(entry.ports || {})) taken.set(p, entry.path)
  }
  return taken
}

export function writeReservation(ident, ports) {
  fs.mkdirSync(REGISTRY_DIR, { recursive: true })
  writeJsonAtomic(path.join(REGISTRY_DIR, `${ident.id}.json`), {
    id: ident.id,
    path: ident.root,
    project: ident.project,
    ports,
    updatedAt: new Date().toISOString(),
  })
}

// Escolhe as portas da cópia sob a trava global. Reaproveita as salvas quando
// estão livres (ou presas pelos próprios processos/contêiner da cópia: keep).
// bad: portas que falharam nesta execução. only: realoca só esses serviços.
export async function allocatePorts(ident, saved, { keep = {}, bad = {}, only = null } = {}) {
  const release = await acquireLock(PORTS_LOCK, { what: 'a trava global de portas', waitMs: 120000, maxAgeMs: 120000 })
  try {
    const taken = reservations(ident.id)
    const chosen = new Set()
    const ports = {}
    const offset = parseInt(ident.id.slice(0, 8), 16) % 100
    const order = ['db', 'api', 'web']
    for (const svc of order) {
      if (only && !only.includes(svc) && saved[svc]) {
        ports[svc] = saved[svc]
        chosen.add(saved[svc])
      }
    }
    for (const svc of order) {
      if (ports[svc]) continue
      const isBad = (p) => (bad[svc] || new Set()).has(p)
      const p = saved[svc]
      if (p && !taken.has(p) && !chosen.has(p) && !isBad(p) && (keep[svc] || (await portFree(p)))) {
        ports[svc] = p
      } else {
        for (let i = 0; i < 2000 && !ports[svc]; i++) {
          const cand = BASES[svc] + ((offset + i) % 2000)
          if (taken.has(cand) || chosen.has(cand) || isBad(cand)) continue
          if (await portFree(cand)) ports[svc] = cand
        }
        if (!ports[svc]) fail(`não achei porta livre para ${svc} perto de ${BASES[svc]}.`)
      }
      chosen.add(ports[svc])
    }
    writeReservation(ident, ports)
    return ports
  } finally {
    release()
  }
}

// ------------------------------------------------------------ arquivos .env
const KEY_RE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/

export function parseEnv(text) {
  const out = {}
  for (const line of (text || '').split('\n')) {
    const m = KEY_RE.exec(line)
    if (!m || line.trim().startsWith('#')) continue
    let v = m[2].trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    out[m[1]] = v
  }
  return out
}

// Parte do .env que existe (ou do exemplo), troca só as chaves gerenciadas,
// mantém o resto do usuário e acrescenta chaves novas do exemplo.
export function renderEnv(exampleText, existingText, managed) {
  const src = existingText ?? exampleText
  const out = []
  const seen = new Set()
  for (const line of src ? src.replace(/\n$/, '').split('\n') : []) {
    const m = line.trim().startsWith('#') ? null : KEY_RE.exec(line)
    if (m && Object.hasOwn(managed, m[1])) {
      if (seen.has(m[1])) continue
      out.push(`${m[1]}=${managed[m[1]]}`)
    } else {
      out.push(line)
    }
    if (m) seen.add(m[1])
  }
  for (const line of exampleText.split('\n')) {
    const m = line.trim().startsWith('#') ? null : KEY_RE.exec(line)
    if (m && !seen.has(m[1])) {
      out.push(Object.hasOwn(managed, m[1]) ? `${m[1]}=${managed[m[1]]}` : line)
      seen.add(m[1])
    }
  }
  for (const [k, v] of Object.entries(managed)) if (!seen.has(k)) out.push(`${k}=${v}`)
  return out.join('\n') + '\n'
}

export function writeIfChanged(file, text) {
  let old = null
  try {
    old = fs.readFileSync(file, 'utf8')
  } catch {
    /* não existe */
  }
  if (old === text) return false
  fs.writeFileSync(file, text)
  return true
}

// ------------------------------------------------------------ docker compose
export function compose(ident, args, { dbPort, timeout } = {}) {
  const env = { ...process.env }
  if (dbPort) env.BALCAO_DB_PORT = String(dbPort)
  return sh('docker', ['compose', '-p', ident.project, '-f', ident.composeFile, ...args], {
    cwd: ident.root,
    env,
    timeout,
  })
}

// Porta publicada do contêiner db da cópia, ou null se ele não está rodando.
export function composeDbPort(ident) {
  const r = compose(ident, ['port', 'db', '5432'])
  const m = /:(\d+)\s*$/m.exec(r.stdout.trim().split('\n')[0] || '')
  return r.code === 0 && m ? Number(m[1]) : null
}
