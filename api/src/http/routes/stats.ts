import { Router } from 'express'
import { asyncHandler } from '../errors'
import { AuthMiddleware, requireRole } from '../middlewares/auth'
import { StatsService } from '../../services/stats-service'

export function statsRoutes(statsService: StatsService, auth: AuthMiddleware) {
  const router = Router()

  router.get(
    '/',
    auth.requireAuth,
    requireRole('admin'),
    asyncHandler(async (_req, res) => {
      res.json(await statsService.summary())
    }),
  )

  return router
}
