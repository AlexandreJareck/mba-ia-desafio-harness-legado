/**
 * Erro de regra de negócio. Os serviços lançam este erro e a camada HTTP o
 * traduz para `{ error: code, message }` com o status indicado.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'AppError'
  }
}
