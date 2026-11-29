import { z } from 'zod'

// Variável vazia (ex.: `OPENAI_API_KEY=` no .env) conta como ausente, igual ao
// `process.env.X || padrão` que o código usava antes.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema)

const appSchema = z.object({
  NODE_ENV: optional(z.enum(['development', 'test', 'production']).default('development')),
  JWT_SECRET: optional(z.string().default('dev-secret')),
  // Qualquer valor diferente de "openai" mantém a IA fake (comportamento legado).
  AI_MODE: optional(z.string().optional()).transform((mode): AiMode => (mode === 'openai' ? 'openai' : 'fake')),
  OPENAI_API_KEY: optional(z.string().optional()),
  UPLOAD_DIR: optional(z.string().default('/tmp/balcao/uploads')),
  PORT: optional(z.coerce.number().int().positive().default(4000)),
  TRIAGE_INTERVAL_MS: optional(z.coerce.number().positive().default(2000)),
  WEB_ORIGIN: optional(z.string().default('http://localhost:5173')).transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  ),
})

const databaseSchema = z.object({
  DATABASE_URL: z.string().min(1),
  NODE_ENV: appSchema.shape.NODE_ENV,
})

type AiMode = 'fake' | 'openai'
type AppConfig = z.infer<typeof appSchema>
type DatabaseConfig = z.infer<typeof databaseSchema>

let appConfig: AppConfig | undefined
let databaseConfig: DatabaseConfig | undefined

/** Configuração da API e do worker (sem o banco), lida uma vez de process.env. */
export function loadConfig(): AppConfig {
  appConfig ??= appSchema.parse(process.env)
  return appConfig
}

/** Configuração do banco: só o cliente Prisma (api/src/repositories/prisma.ts) usa. */
export function loadDatabaseConfig(): DatabaseConfig {
  databaseConfig ??= databaseSchema.parse(process.env)
  return databaseConfig
}
