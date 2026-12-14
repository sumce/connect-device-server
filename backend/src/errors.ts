export const PROBLEM_CODES = [
  'INVALID_INPUT',
  'PAIRING_INVALID',
  'RECOVERY_INVALID',
  'INVALID_CREDENTIALS',
  'SESSION_REQUIRED',
  'ORIGIN_REJECTED',
  'REGISTRATION_CLOSED',
  'NOT_FOUND',
  'NAME_TAKEN',
  'LIMIT_REACHED',
  'CONSENT_EXPIRED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'UNAVAILABLE',
] as const

export type ProblemCode = (typeof PROBLEM_CODES)[number]

export class HttpProblem extends Error {
  readonly status: number
  readonly code: ProblemCode

  constructor(status: number, code: ProblemCode, message: string) {
    super(message)
    this.name = 'HttpProblem'
    this.status = status
    this.code = code
  }
}

export interface ProblemBody {
  code: ProblemCode
  message: string
  requestId: string
}
