import { PrismaClient } from '@prisma/client'
import { loadDatabaseConfig } from '../config/env'

const config = loadDatabaseConfig()

export const prisma = new PrismaClient({
  datasources: { db: { url: config.DATABASE_URL } },
  log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
})
