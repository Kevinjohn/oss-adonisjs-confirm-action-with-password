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
      ctx.response.type('html')
      await new ExceptionHandler().handle(error, ctx)
      assert.equal(ctx.response.getStatus(), status)
      assert.equal(ctx.response.getHeader('cache-control'), 'no-store')
      assert.equal(ctx.response.getHeader('content-type'), 'application/json; charset=utf-8')
      assert.equal(ctx.response.getHeader('retry-after'), retryAfter)
      assert.deepEqual(ctx.response.getBody(), { errors: [{ code, message }] })
    })

  test('translates through ctx.i18n with the fixed English fallback', async ({ assert }) => {
    const seen: unknown[] = []
    const ctx = Object.assign(new HttpContextFactory().create(), {
      i18n: {
        t(...args: unknown[]) {
          seen.push(args)
          return 'Demande refusée.'
        },
      },
    })
    const error = new E_PASSWORD_CONFIRMATION_INVALID_REQUEST('intent is required')
    await error.handle(error, ctx)
    assert.equal(error.message, 'Invalid password confirmation request: intent is required')
    assert.deepEqual(seen, [
      [
        'errors.E_PASSWORD_CONFIRMATION_INVALID_REQUEST',
        {},
        'Invalid password confirmation request.',
      ],
    ])
    assert.deepEqual(ctx.response.getBody(), {
      errors: [{ code: 'E_PASSWORD_CONFIRMATION_INVALID_REQUEST', message: 'Demande refusée.' }],
    })
  })

  test('leaves the host setup fault to the application exception handler', ({ assert }) => {
    assert.notProperty(new E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED(), 'handle')
  })
})
