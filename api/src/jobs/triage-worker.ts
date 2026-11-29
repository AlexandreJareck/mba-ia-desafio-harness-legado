import { loadConfig } from '../config/env'
import { createAiClient } from '../integrations/ai-client'
import { ticketRepository } from '../repositories/ticket-repository'
import { TriageService } from '../services/triage-service'

// Raiz de composição do worker de triagem (processo separado da API).
const config = loadConfig()
const interval = config.TRIAGE_INTERVAL_MS
const triage = new TriageService(
  ticketRepository,
  createAiClient({ mode: config.AI_MODE, openaiApiKey: config.OPENAI_API_KEY }),
)

async function loop() {
  try {
    await triage.runOnce()
  } catch (err) {
    console.log('erro no worker', err)
  }
  setTimeout(loop, interval)
}

console.log(`worker de triagem rodando a cada ${interval}ms`)
loop()
