import { AppError } from '../domain/errors'
import { CurrentUser } from '../domain/ticket'
import type { AiClient } from '../integrations/ai-client'
import type { UserRepository } from '../repositories/user-repository'
import type { TicketService } from './ticket-service'

export class SuggestionService {
  constructor(
    private tickets: Pick<TicketService, 'getById'>,
    private users: UserRepository,
    private ai: AiClient,
  ) {}

  async suggestReply(user: CurrentUser, ticketId: string) {
    if (user.role === 'customer') {
      throw new AppError(403, 'forbidden', 'Só atendentes e admins podem pedir sugestão')
    }
    const ticket = await this.tickets.getById(user, ticketId)
    const customer = await this.users.findById(ticket.customerId)
    const customerName = customer ? customer.name : 'cliente'
    return this.ai.suggestReply({ customerName, title: ticket.title, description: ticket.description })
  }
}
