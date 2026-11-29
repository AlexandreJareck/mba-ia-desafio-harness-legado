import express from 'express'
import cors from 'cors'
import { healthRoutes } from './routes/health'
import { authRoutes } from './routes/auth'
import { ticketRoutes } from './routes/tickets'
import { attachmentRoutes } from './routes/attachments'
import { statsRoutes } from './routes/stats'
import { errorHandler, notFoundHandler } from './errors'
import { createAuthMiddleware } from './middlewares/auth'
import { AuthService } from '../services/auth-service'
import { TicketService } from '../services/ticket-service'
import { AttachmentService } from '../services/attachment-service'
import { SuggestionService } from '../services/suggestion-service'
import { StatsService } from '../services/stats-service'
import { HealthService } from '../services/health-service'

type AppDependencies = {
  /** Origens liberadas no CORS (WEB_ORIGIN). */
  webOrigins: string[]
  jwtSecret: string
  services: {
    auth: AuthService
    tickets: TicketService
    attachments: AttachmentService
    suggestions: SuggestionService
    stats: StatsService
    health: HealthService
  }
}

export function createApp({ webOrigins, jwtSecret, services }: AppDependencies) {
  const app = express()
  const auth = createAuthMiddleware(jwtSecret)

  // Com uma origem só, o cabeçalho sai fixo como antes; com várias, o cors devolve a que bateu.
  app.use(cors({ origin: webOrigins.length === 1 ? webOrigins[0] : webOrigins }))
  app.use(express.json())

  app.use('/api/health', healthRoutes(services.health))
  app.use('/api/auth', authRoutes(services.auth, auth))
  app.use('/api/tickets', ticketRoutes(services, auth))
  app.use('/api/attachments', attachmentRoutes(services.attachments, auth))
  app.use('/api/stats', statsRoutes(services.stats, auth))

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
