import OpenAI from 'openai'
import { TICKET_CATEGORIES, TICKET_PRIORITIES, TicketCategory, TicketPriority } from '../domain/ticket'

type Classification = {
  category: TicketCategory
  priority: TicketPriority
}

type TicketInput = {
  title: string
  description: string
}

type SuggestionInput = {
  customerName: string
  title: string
  description: string
}

type AiClientOptions = {
  mode: 'fake' | 'openai'
  openaiApiKey?: string
}

export interface AiClient {
  classify(ticket: TicketInput): Promise<Classification>
  suggestReply(input: SuggestionInput): Promise<string | null>
}

const MODEL = 'gpt-4o-mini'

function normalize(text: string) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
}

function containsAny(text: string, words: string[]) {
  return words.some((w) => text.includes(w))
}

export function classifyFake(ticket: TicketInput): Classification {
  if (ticket.title.toLowerCase().includes('[falha-ia]')) {
    throw new Error('classificacao falhou')
  }
  const text = normalize(`${ticket.title} ${ticket.description}`)

  let category: TicketCategory = 'other'
  if (containsAny(text, ['fatura', 'cobranca', 'boleto', 'pagamento', 'reembolso'])) category = 'billing'
  else if (containsAny(text, ['senha', 'login', 'acesso', 'conta bloqueada'])) category = 'account'
  else if (containsAny(text, ['erro', 'bug', 'falha', 'nao funciona', 'travou'])) category = 'technical'

  let priority: TicketPriority = 'medium'
  if (containsAny(text, ['urgente', 'fora do ar', 'parado'])) priority = 'urgent'
  else if (containsAny(text, ['nao consigo', 'bloquead'])) priority = 'high'
  else if (containsAny(text, ['duvida', 'sugestao'])) priority = 'low'

  return { category, priority }
}

export function suggestReplyFake(input: { customerName: string; title: string }) {
  return `Olá, ${input.customerName}! Recebemos o seu chamado "${input.title}" e a nossa equipe já está analisando.`
}

function isCategory(value: unknown): value is TicketCategory {
  return TICKET_CATEGORIES.includes(value as TicketCategory)
}

function isPriority(value: unknown): value is TicketPriority {
  return TICKET_PRIORITIES.includes(value as TicketPriority)
}

function createOpenAiClient(apiKey: string | undefined): AiClient {
  const openai = () => new OpenAI({ apiKey })

  return {
    async classify(ticket) {
      const completion = await openai().chat.completions.create({
        model: MODEL,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Você classifica chamados de suporte. Responda só com JSON no formato {"category": "...", "priority": "..."}. ' +
              `category: ${TICKET_CATEGORIES.join(', ')}. priority: ${TICKET_PRIORITIES.join(', ')}.`,
          },
          { role: 'user', content: `Título: ${ticket.title}\n\nDescrição: ${ticket.description}` },
        ],
      })
      const data: { category?: unknown; priority?: unknown } = JSON.parse(completion.choices[0].message.content || '{}')
      if (!isCategory(data.category) || !isPriority(data.priority)) {
        throw new Error('resposta da IA fora do formato')
      }
      return { category: data.category, priority: data.priority }
    },

    async suggestReply(input) {
      const completion = await openai().chat.completions.create({
        model: MODEL,
        messages: [
          {
            role: 'system',
            content: 'Você é um atendente de suporte. Escreva uma resposta curta e educada, em português, para o chamado.',
          },
          { role: 'user', content: `Cliente: ${input.customerName}\nTítulo: ${input.title}\n\n${input.description}` },
        ],
      })
      return completion.choices[0].message.content
    },
  }
}

const fakeClient: AiClient = {
  async classify(ticket) {
    return classifyFake(ticket)
  },
  async suggestReply(input) {
    return suggestReplyFake(input)
  },
}

/** Cliente de IA: fake por padrão; `openai` só quando configurado explicitamente. */
export function createAiClient(options: AiClientOptions = { mode: 'fake' }): AiClient {
  return options.mode === 'openai' ? createOpenAiClient(options.openaiApiKey) : fakeClient
}
