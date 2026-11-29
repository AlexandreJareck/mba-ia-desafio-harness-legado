import type { HealthRepository } from '../repositories/health-repository'

export class HealthService {
  constructor(private health: HealthRepository) {}

  /** Rejeita se o banco não responder. */
  checkDatabase() {
    return this.health.pingDatabase()
  }
}
