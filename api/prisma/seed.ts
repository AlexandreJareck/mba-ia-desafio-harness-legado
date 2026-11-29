// Seed idempotente: pode rodar quantas vezes quiser no mesmo banco.
// - Usuários: upsert pelo e-mail sem atualizar nada (senha e nome que o
//   usuário mudou continuam como estão).
// - Chamados de exemplo: IDs fixos; cada um só é criado se nem o ID nem um
//   chamado com o mesmo título do cliente da seed existirem (cobre bancos
//   antigos, semeados antes dos IDs fixos). Nada já existente é alterado,
//   então um chamado triado pelo worker nunca volta para "pendente".
import { PrismaClient, Prisma } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

const TICKET_IDS = {
  boleto: '5eed0000-0000-4000-8000-000000000001',
  perfil: '5eed0000-0000-4000-8000-000000000002',
  senha: '5eed0000-0000-4000-8000-000000000003',
}
const REPLY_IDS = {
  perfil1: '5eed0000-0000-4000-8000-000000000101',
  senha1: '5eed0000-0000-4000-8000-000000000201',
  senha2: '5eed0000-0000-4000-8000-000000000202',
}

type SeedUser = { name: string; email: string; password: string; role: 'admin' | 'agent' | 'customer' }

const USERS: SeedUser[] = [
  { name: 'Admin', email: 'admin@balcao.dev', password: 'Admin@123', role: 'admin' },
  { name: 'Ana Atendente', email: 'agente@balcao.dev', password: 'Agente@123', role: 'agent' },
  { name: 'Carlos Cliente', email: 'cliente@balcao.dev', password: 'Cliente@123', role: 'customer' },
]

async function ensureTicket(tx: Prisma.TransactionClient, data: Prisma.TicketUncheckedCreateInput): Promise<boolean> {
  const existing = await tx.ticket.findFirst({
    where: { OR: [{ id: data.id }, { title: data.title, customerId: data.customerId }] },
    select: { id: true },
  })
  if (existing) return false
  await tx.ticket.create({ data })
  return true
}

async function main() {
  const hashes = await Promise.all(USERS.map((u) => bcrypt.hash(u.password, 10)))

  const result = await prisma.$transaction(async (tx) => {
    // Em sequência, na mesma ordem da seed original.
    const users: { id: string; email: string }[] = []
    for (const [i, u] of USERS.entries()) {
      users.push(
        await tx.user.upsert({
          where: { email: u.email },
          update: {},
          create: { name: u.name, email: u.email, passwordHash: hashes[i], role: u.role },
        }),
      )
    }
    const [admin, agent, customer] = users

    const created: boolean[] = []
    created.push(
      await ensureTicket(tx, {
        id: TICKET_IDS.boleto,
        title: 'Não consigo emitir a segunda via do boleto',
        description: 'Quando clico em segunda via aparece uma tela em branco. Preciso pagar até sexta.',
        customerId: customer.id,
      }),
    )
    created.push(
      await ensureTicket(tx, {
        id: TICKET_IDS.perfil,
        title: 'Erro ao salvar o perfil',
        description: 'Ao alterar o telefone no perfil aparece a mensagem "erro inesperado".',
        status: 'in_progress',
        category: 'technical',
        priority: 'medium',
        triageStatus: 'done',
        customerId: customer.id,
        assigneeId: agent.id,
        replies: {
          create: [{ id: REPLY_IDS.perfil1, authorId: agent.id, body: 'Oi, Carlos! Já estamos olhando o problema.' }],
        },
      }),
    )
    created.push(
      await ensureTicket(tx, {
        id: TICKET_IDS.senha,
        title: 'Dúvida sobre troca de senha',
        description: 'Qual o tamanho mínimo de senha que o sistema aceita?',
        status: 'resolved',
        category: 'account',
        priority: 'low',
        triageStatus: 'done',
        customerId: customer.id,
        assigneeId: agent.id,
        replies: {
          create: [
            { id: REPLY_IDS.senha1, authorId: agent.id, body: 'A senha precisa ter pelo menos 8 caracteres.' },
            { id: REPLY_IDS.senha2, authorId: customer.id, body: 'Obrigado!' },
          ],
        },
      }),
    )
    return { emails: [admin.email, agent.email, customer.email], createdTickets: created.filter(Boolean).length }
  })

  console.log(`seed ok: ${result.emails.join(', ')} (chamados de exemplo criados agora: ${result.createdTickets})`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
