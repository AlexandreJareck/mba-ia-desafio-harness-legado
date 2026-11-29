#!/usr/bin/env node
// npm run down: derruba só o que o `npm run up` DESTA cópia iniciou.
// Confere a identidade de cada processo antes de sinalizar (nunca mata por
// porta), encerra o grupo inteiro e para o contêiner do banco sem apagar o
// volume (dados e anexos ficam). Pode rodar de novo: sai com 0.
import fs from 'node:fs'
import {
  HarnessError,
  acquireLock,
  checkGit,
  checkNode,
  compose,
  identity,
  killOrphans,
  killRecorded,
  loadState,
  log,
  saveState,
  sh,
  verifyRecord,
} from './lib/core.mjs'

async function main() {
  checkNode()
  checkGit()
  const ident = identity()
  fs.mkdirSync(ident.stateDir, { recursive: true })
  const release = await acquireLock(ident.lockDir, { what: 'esta cópia (outro up/down em andamento)', waitMs: 15 * 60000 })
  try {
    const state = loadState(ident)
    let didSomething = false
    for (const name of ['web', 'worker', 'api']) {
      const rec = state.services[name]
      if (!rec) continue
      if (verifyRecord(rec)) {
        log(`parando ${name} (pid ${rec.pid}, grupo ${rec.pgid})...`)
        killRecorded(rec)
        didSomething = true
      } else {
        const n = killOrphans(rec)
        if (n) {
          log(`${name}: encerrei ${n} processo(s) órfão(s) do grupo ${rec.pgid}.`)
          didSomething = true
        } else {
          log(`${name}: o processo registrado (pid ${rec.pid}) já não existe; registro removido.`)
        }
      }
      delete state.services[name]
      saveState(ident, state)
    }

    const docker = sh('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 30000 })
    if (docker.code !== 0) {
      throw new HarnessError(
        `não consegui falar com o Docker para parar o banco (projeto ${ident.project}):\n${(docker.stderr || docker.stdout).trim()}`,
      )
    }
    const containers = compose(ident, ['ps', '-a', '-q']).stdout.trim()
    if (containers) {
      log(`parando o banco (projeto compose ${ident.project}; o volume ${ident.project}_pgdata fica)...`)
      const r = compose(ident, ['down'], { timeout: 180000 })
      if (r.code !== 0) throw new HarnessError(`docker compose down falhou:\n${(r.stderr + r.stdout).trim()}`)
      didSomething = true
    }
    saveState(ident, state)
    if (didSomething) {
      log(`cópia ${ident.root} derrubada. Dados do banco e anexos (${ident.uploadsDir}) preservados.`)
      log('Para subir de novo: npm run up')
    } else {
      log(`nada rodando para esta cópia (${ident.root}, projeto ${ident.project}).`)
    }
  } finally {
    release()
  }
}

main().catch((err) => {
  console.error(`[balcao] ERRO: ${err instanceof HarnessError ? err.message : err.stack || err}`)
  process.exit(1)
})
