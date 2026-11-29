import { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { AppError } from '../../domain/errors'
import { CurrentUser, Role } from '../../domain/ticket'

// req.user é preenchido pelo requireAuth.
declare module 'express-serve-static-core' {
  interface Request {
    user?: CurrentUser
  }
}

export type AuthMiddleware = {
  signToken(user: { id: string; role: string }): string
  requireAuth(req: Request, res: Response, next: NextFunction): void
}

export function createAuthMiddleware(secret: string): AuthMiddleware {
  return {
    signToken(user) {
      return jwt.sign({ sub: user.id, role: user.role }, secret, { expiresIn: '8h' })
    },

    requireAuth(req, res, next) {
      const header = req.headers.authorization
      if (!header || !header.startsWith('Bearer ')) {
        res.status(401).json({ error: 'unauthorized', message: 'Token ausente' })
        return
      }
      try {
        const payload = jwt.verify(header.slice(7), secret)
        const claims = typeof payload === 'string' ? {} : payload
        req.user = { id: claims.sub, role: claims.role } as CurrentUser
        next()
      } catch {
        res.status(401).json({ error: 'unauthorized', message: 'Token inválido' })
      }
    },
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.user
    if (!user || !roles.includes(user.role)) {
      res.status(403).json({ error: 'forbidden', message: 'Sem permissão' })
      return
    }
    next()
  }
}

/** Usuário autenticado pelo requireAuth; as rotas protegidas sempre passam por ele antes. */
export function currentUser(req: Request): CurrentUser {
  if (!req.user) {
    throw new AppError(401, 'unauthorized', 'Token ausente')
  }
  return req.user
}
