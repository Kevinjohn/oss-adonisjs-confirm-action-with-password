/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { Exception } from '@adonisjs/core/exceptions'
import type { HttpContext } from '@adonisjs/core/http'

/** The slice of `@adonisjs/i18n`'s translator the error handler uses. */
interface Translator {
  t(key: string, data: Record<string, unknown>, fallback: string): string
}

/** Shared HTTP response for the refusals a client can act on. */
class PasswordConfirmationException extends Exception {
  /**
   * Sends the exception's status, `Cache-Control: no-store` and `{ errors: [{ code, message }] }`.
   * The message is `ctx.i18n.t('errors.<code>', {}, <English>)` when `ctx.i18n` exists. The English
   * is the class's fixed message, never an instance's internal reason.
   */
  async handle(error: this, ctx: HttpContext): Promise<void> {
    const english = (error.constructor as typeof Exception).message!
    const i18n = (ctx as { i18n?: Translator }).i18n
    const message = i18n ? i18n.t(`errors.${error.code}`, {}, english) : english
    ctx.response
      .status(error.status)
      .header('Cache-Control', 'no-store')
      .type('json')
      .json({ errors: [{ code: error.code, message }] })
  }
}

/** The confirmation is missing, spent, expired, or bound to another session, credential or request. */
export class PasswordConfirmationRequiredException extends PasswordConfirmationException {
  static code = 'E_PASSWORD_CONFIRMATION_REQUIRED'
  static status = 403
  static message = 'Confirm this action again.'

  constructor() {
    super()
  }
}

/** The password did not match. It already counts against the built-in per-account throttle. */
export class PasswordConfirmationDeniedException extends PasswordConfirmationException {
  static code = 'E_PASSWORD_CONFIRMATION_DENIED'
  static status = 403
  static message = 'Incorrect password.'

  constructor() {
    super()
  }
}

/** Too many wrong passwords for this account; retry after `retryAfterSeconds`. */
export class PasswordConfirmationThrottledException extends PasswordConfirmationException {
  static code = 'E_PASSWORD_CONFIRMATION_THROTTLED'
  static status = 429
  static message = 'Too many attempts. Try again later.'
  constructor(readonly retryAfterSeconds: number) {
    super()
  }

  /** Adds the retry delay in `Retry-After` to the shared response. */
  override async handle(error: this, ctx: HttpContext): Promise<void> {
    ctx.response.header('Retry-After', String(error.retryAfterSeconds))
    await super.handle(error, ctx)
  }
}

/** The window passed between the password check and issue. */
export class PasswordConfirmationStaleException extends PasswordConfirmationException {
  static code = 'E_PASSWORD_CONFIRMATION_STALE'
  static status = 403
  static message = 'Confirm this action again.'

  constructor() {
    super()
  }
}

/** The host authorisation callback (`authorize`) refused the operation. */
export class PasswordConfirmationForbiddenException extends PasswordConfirmationException {
  static code = 'E_PASSWORD_CONFIRMATION_FORBIDDEN'
  static status = 403
  static message = 'This action is not allowed.'

  constructor() {
    super()
  }
}

/**
 * `operation`, `scope` or `intent` is malformed. `message` names the reason for logs; the HTTP
 * response carries only the class's fixed message.
 */
export class InvalidPasswordConfirmationRequestException extends PasswordConfirmationException {
  static code = 'E_PASSWORD_CONFIRMATION_INVALID_REQUEST'
  static status = 400
  static message = 'Invalid password confirmation request.'

  constructor(reason: string) {
    super(`Invalid password confirmation request: ${reason}`)
  }
}

/**
 * Account Kit gave no sign-in id: confirmations need the session strategy with `sessionManagement`
 * enabled, because they bind to the sign-in registry row.
 */
export class SessionRegistryRequiredException extends Exception {
  static code = 'E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED'
  static status = 500
  static message =
    'Password confirmations need Account Kit session login with sessionManagement enabled (no signInId).'

  constructor() {
    super()
  }
}

/** Error constructor for a missing, spent, expired or request-mismatched confirmation. */
export const E_PASSWORD_CONFIRMATION_REQUIRED = PasswordConfirmationRequiredException
/** Error constructor for a rejected password; the attempt counts against the throttle. */
export const E_PASSWORD_CONFIRMATION_DENIED = PasswordConfirmationDeniedException
/** Error constructor for an account whose password attempts are currently blocked. */
export const E_PASSWORD_CONFIRMATION_THROTTLED = PasswordConfirmationThrottledException
/** Error constructor when the confirmation window elapses during issuance. */
export const E_PASSWORD_CONFIRMATION_STALE = PasswordConfirmationStaleException
/** Error constructor when the host authorisation callback refuses the operation. */
export const E_PASSWORD_CONFIRMATION_FORBIDDEN = PasswordConfirmationForbiddenException
/** Error constructor for malformed operation, scope or intent input. */
export const E_PASSWORD_CONFIRMATION_INVALID_REQUEST = InvalidPasswordConfirmationRequestException
/** Error constructor when Account Kit has no required session registry row. */
export const E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED = SessionRegistryRequiredException
