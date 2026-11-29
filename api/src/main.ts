import { loadConfig } from './config/env'
import { createApp } from './http/app'
import { createAiClient } from './integrations/ai-client'
import { attachmentRepository } from './repositories/attachment-repository'
import { healthRepository } from './repositories/health-repository'
import { replyRepository } from './repositories/reply-repository'
import { statsRepository } from './repositories/stats-repository'
import { ticketRepository } from './repositories/ticket-repository'
import { userRepository } from './repositories/user-repository'
import { AttachmentService } from './services/attachment-service'
import { AuthService } from './services/auth-service'
import { HealthService } from './services/health-service'
import { StatsService } from './services/stats-service'
import { SuggestionService } from './services/suggestion-service'
import { TicketService } from './services/ticket-service'

// Raiz de composição da API: lê a configuração e monta repositórios, serviços e o app HTTP.
const config = loadConfig()
const ai = createAiClient({ mode: config.AI_MODE, openaiApiKey: config.OPENAI_API_KEY })
const tickets = new TicketService(ticketRepository, replyRepository)

const app = createApp({
  webOrigins: config.WEB_ORIGIN,
  jwtSecret: config.JWT_SECRET,
  services: {
    auth: new AuthService(userRepository),
    tickets,
    attachments: new AttachmentService(attachmentRepository, tickets, config.UPLOAD_DIR),
    suggestions: new SuggestionService(tickets, userRepository, ai),
    stats: new StatsService(statsRepository),
    health: new HealthService(healthRepository),
  },
})

app.listen(config.PORT, () => {
  console.log(`API rodando na porta ${config.PORT}`)
})
