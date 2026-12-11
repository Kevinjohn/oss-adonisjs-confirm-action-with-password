/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { Exception } from '@adonisjs/core/exceptions'
import { ExceptionHandler, type HttpContext } from '@adonisjs/core/http'

class ThrottledExceptionRenderer extends ExceptionHandler {
  protected debug = false

  render(error: PasswordConfirmationThrottledException, ctx: HttpContext) {
    return this.renderError(this.toHttpError(error), ctx)
  }
}

const throttledExceptionRenderer = new ThrottledExceptionRenderer()

/** The confirmation is missing, spent, expired, or bound to another session, credential or request. */
export class PasswordConfirmationRequiredException extends Exception {
  static code = 'E_PASSWORD_CONFIRMATION_REQUIRED'
  static status = 403
  static message = 'Confirm this action again.'

  constructor() {
    super()
  }
}

/** The password did not match. It already counts against the built-in per-account throttle. */
export class PasswordConfirmationDeniedException extends Exception {
  static code = 'E_PASSWORD_CONFIRMATION_DENIED'
  static status = 403
  static message = 'Incorrect password.'

  constructor() {
    super()
  }
}

/** Too many wrong passwords for this account; retry after `retryAfterSeconds`. */
export class PasswordConfirmationThrottledException extends Exception {
  static code = 'E_PASSWORD_CONFIRMATION_THROTTLED'
  static status = 429
  static message = 'Too many attempts. Try again later.'
  constructor(readonly retryAfterSeconds: number) {
    super()
  }

  /** Sends the retry delay in `Retry-After` and renders the standard 429 response. */
  handle(error: PasswordConfirmationThrottledException, ctx: HttpContext) {
    ctx.response.header('Retry-After', String(error.retryAfterSeconds))
    return throttledExceptionRenderer.render(error, ctx)
  }
}

/** The window passed between the password check and issue. */
export class PasswordConfirmationStaleException extends Exception {
  static code = 'E_PASSWORD_CONFIRMATION_STALE'
  static status = 403
  static message = 'Confirm this action again.'

  constructor() {
    super()
  }
}

/** The host authorisation callback (`authorize`) refused the operation. */
export class PasswordConfirmationForbiddenException extends Exception {
  static code = 'E_PASSWORD_CONFIRMATION_FORBIDDEN'
  static status = 403
  static message = 'This action is not allowed.'

  constructor() {
    super()
  }
}

/** `operation`, `scope` or `intent` is malformed. */
export class InvalidPasswordConfirmationRequestException extends Exception {
  static code = 'E_PASSWORD_CONFIRMATION_INVALID_REQUEST'
  static status = 400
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
