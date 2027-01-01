/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { test } from '@japa/runner'
import type { Exception } from '@adonisjs/core/exceptions'
import { HttpContextFactory } from '@adonisjs/core/factories/http'
import { ExceptionHandler } from '@adonisjs/core/http'
import {
  E_PASSWORD_CONFIRMATION_DENIED,
  E_PASSWORD_CONFIRMATION_FORBIDDEN,
  E_PASSWORD_CONFIRMATION_INVALID_REQUEST,
  E_PASSWORD_CONFIRMATION_REQUIRED,
  E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED,
  E_PASSWORD_CONFIRMATION_STALE,
  E_PASSWORD_CONFIRMATION_THROTTLED,
} from '../src/errors.ts'

test.group('errors', () => {
  test('fixed exceptions keep their code, status and message when a caller passes options', ({
    assert,
  }) => {
    const override = { code: 'E_OTHER', status: 200 }
    const fixedErrors = [
      E_PASSWORD_CONFIRMATION_REQUIRED,
      E_PASSWORD_CONFIRMATION_DENIED,
      E_PASSWORD_CONFIRMATION_STALE,
      E_PASSWORD_CONFIRMATION_FORBIDDEN,
      E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED,
    ]
    for (const ErrorType of fixedErrors) {
      const error: Exception = Reflect.construct(ErrorType, ['another message', override])
      assert.equal(error.code, ErrorType.code, ErrorType.name)
      assert.equal(error.status, ErrorType.status, ErrorType.name)
      assert.equal(error.message, ErrorType.message, ErrorType.name)
    }
  })

  test('{code} answers {status} with no-store and its fixed message')
    .with([
      {
        error: new E_PASSWORD_CONFIRMATION_REQUIRED(),
        code: 'E_PASSWORD_CONFIRMATION_REQUIRED',
        status: 403,
        message: 'Confirm this action again.',
      },
      {
        error: new E_PASSWORD_CONFIRMATION_DENIED(),
        code: 'E_PASSWORD_CONFIRMATION_DENIED',
        status: 403,
        message: 'Incorrect password.',
      },
      {
        error: new E_PASSWORD_CONFIRMATION_THROTTLED(30),
        code: 'E_PASSWORD_CONFIRMATION_THROTTLED',
        status: 429,
        message: 'Too many attempts. Try again later.',
        retryAfter: '30',
      },
      {
        error: new E_PASSWORD_CONFIRMATION_STALE(),
        code: 'E_PASSWORD_CONFIRMATION_STALE',
        status: 403,
        message: 'Confirm this action again.',
      },
      {
        error: new E_PASSWORD_CONFIRMATION_FORBIDDEN(),
        code: 'E_PASSWORD_CONFIRMATION_FORBIDDEN',
        status: 403,
        message: 'This action is not allowed.',
      },
      {
        error: new E_PASSWORD_CONFIRMATION_INVALID_REQUEST('scope cannot contain a NUL character'),
        code: 'E_PASSWORD_CONFIRMATION_INVALID_REQUEST',
        status: 400,
        message: 'Invalid password confirmation request.',
      },
    ])
    .run(async ({ assert }, { error, code, status, message, retryAfter }) => {
      const ctx = new HttpContextFactory().create()
      ctx.request.request.headers.accept = 'text/html'
      ctx.response.type('html').header('Cache-Control', 'public')
      await new ExceptionHandler().handle(error, ctx)
      assert.equal(ctx.response.getStatus(), status)
      assert.equal(ctx.response.getHeader('cache-control'), 'no-store')
      assert.equal(ctx.response.getHeader('content-type'), 'application/json; charset=utf-8')
      assert.equal(ctx.response.getHeader('retry-after'), retryAfter)
      assert.deepEqual(ctx.response.getBody(), { errors: [{ code, message }] })

      const i18n = { t: (...args: unknown[]) => JSON.stringify(args) }
      const translated = Object.assign(new HttpContextFactory().create(), { i18n })
      await error.handle(error as never, translated)
      const [entry] = translated.response.getBody().errors
      assert.deepEqual(JSON.parse(entry.message), [`errors.${code}`, {}, message])
    })

  test('keeps the reason of an invalid request on the exception', ({ assert }) => {
    const error = new E_PASSWORD_CONFIRMATION_INVALID_REQUEST('intent is required')
    assert.equal(error.message, 'Invalid password confirmation request: intent is required')
  })

  test('leaves the host setup fault to the application exception handler', ({ assert }) => {
    assert.notProperty(new E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED(), 'handle')
  })
})
