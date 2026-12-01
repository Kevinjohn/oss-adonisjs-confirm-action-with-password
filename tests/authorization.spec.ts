/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { test } from '@japa/runner'
import { PasswordConfirmationAuthorization } from '../src/authorization.ts'
import { InvalidArgumentsException, RuntimeException } from '@adonisjs/core/exceptions'
import type { Fixture } from './helpers.ts'
import { bootFixture, readCallResult } from './helpers.ts'
import { defineConfig } from '../src/define_config.ts'
import type { PasswordConfirmationsConfig } from '../src/types.ts'

const PW = 'pw-one-Original-7'
const request = { operation: 'transfer-ownership', scope: 'company-1', intent: {} }

/** Boots an app with `config/password_confirmations.ts` set to `defineConfig(config)`. */
async function bootWith(config: PasswordConfirmationsConfig = {}) {
  const fixture = await bootFixture()
  fixture.app.config.set('password_confirmations', defineConfig(config))
  return fixture
}

/** Confirms the password for a new account through the container's service. */
async function confirmThroughService(fixture: Fixture, email = 'diana.prince@example.test') {
  await fixture.createUser(email, PW)
  const input = await fixture.login(email, PW)
  const service = await fixture.app.container.make('password_confirmations.manager')
  return readCallResult(service.confirmPassword(input, { ...request, password: PW }))
}

test.group('PasswordConfirmationAuthorization', () => {
  test('a registered authorize reaches the service; registering after resolution throws', async ({
    assert,
  }) => {
    const fixture = await bootWith()
    try {
      const authorization = await fixture.app.container.make(PasswordConfirmationAuthorization)
      const seen: unknown[] = []
      let loads = 0
      authorization.register(async () => {
        loads++
        return async (_context, confirmation) => {
          seen.push(confirmation.operation)
          return false
        }
      })
      assert.equal(loads, 0)
      assert.strictEqual(
        await fixture.app.container.make(PasswordConfirmationAuthorization),
        authorization
      )
      assert.equal(await confirmThroughService(fixture), 'E_PASSWORD_CONFIRMATION_FORBIDDEN')
      await fixture.app.container.make('password_confirmations.manager')
      assert.deepEqual(seen, ['transfer-ownership'])
      assert.equal(loads, 1)
      assert.throws(
        () => authorization.register(() => undefined),
        RuntimeException,
        /authorize must be registered before PasswordConfirmations is first resolved/
      )
    } finally {
      await fixture.close()
    }
  }).timeout(30_000)

  test('a second registration throws', async ({ assert }) => {
    const fixture = await bootWith()
    try {
      const authorization = await fixture.app.container.make(PasswordConfirmationAuthorization)
      authorization.register(() => undefined)
      assert.throws(
        () => authorization.register(() => undefined),
        RuntimeException,
        /authorize is already registered/
      )
    } finally {
      await fixture.close()
    }
  }).timeout(30_000)

  test('rejects a non-function loader without consuming registration', async ({ assert }) => {
    const authorization = new PasswordConfirmationAuthorization()
    assert.throws(
      () => authorization.register(true as never),
      InvalidArgumentsException,
      /authorize loader must be a function/
    )
    const authorize = async () => false
    authorization.register(() => authorize)
    assert.strictEqual(await authorization.resolve(), authorize)
  })

  test('authorize in both the config and the loader throws naming it', async ({ assert }) => {
    const fixture = await bootWith({ authorize: async () => true })
    try {
      const authorization = await fixture.app.container.make(PasswordConfirmationAuthorization)
      authorization.register(() => async () => true)
      await assert.rejects(
        () => fixture.app.container.make('password_confirmations.manager'),
        /Invalid config\/password_confirmations.ts: authorize is set in both/
      )
    } finally {
      await fixture.close()
    }
  }).timeout(30_000)

  test('a registered authorize that is not a function is refused', async ({ assert }) => {
    const fixture = await bootWith()
    try {
      const authorization = await fixture.app.container.make(PasswordConfirmationAuthorization)
      authorization.register(() => true as never)
      await assert.rejects(
        () => fixture.app.container.make('password_confirmations.manager'),
        InvalidArgumentsException,
        /authorize must be a function/
      )
    } finally {
      await fixture.close()
    }
  }).timeout(30_000)

  test('a config that passes authorize keeps working with nothing registered', async ({
    assert,
  }) => {
    const fixture = await bootWith({ authorize: async () => false })
    try {
      assert.equal(await confirmThroughService(fixture), 'E_PASSWORD_CONFIRMATION_FORBIDDEN')
    } finally {
      await fixture.close()
    }
  }).timeout(30_000)

  test('required mode refuses service resolution without a policy', async ({ assert }) => {
    const fixture = await bootWith()
    try {
      await assert.rejects(
        () => fixture.app.container.make('password_confirmations.manager'),
        RuntimeException,
        /register or configure authorize/
      )
    } finally {
      await fixture.close()
    }
  }).timeout(30_000)

  test('a registered loader must return a policy', async ({ assert }) => {
    const fixture = await bootWith()
    try {
      const authorization = await fixture.app.container.make(PasswordConfirmationAuthorization)
      authorization.register(async () => undefined)
      await assert.rejects(
        () => fixture.app.container.make('password_confirmations.manager'),
        RuntimeException,
        /did not load a password confirmation authorize callback/
      )
    } finally {
      await fixture.close()
    }
  }).timeout(30_000)

  test('password-only mode confirms a password without loading a registered policy', async ({
    assert,
  }) => {
    const fixture = await bootWith({ authorization: 'password-only' })
    try {
      const authorization = await fixture.app.container.make(PasswordConfirmationAuthorization)
      let loads = 0
      authorization.register(() => {
        loads++
        return async () => false
      })
      assert.equal(await confirmThroughService(fixture, 'clark.kent@example.test'), 'resolved')
      assert.equal(loads, 0)
    } finally {
      await fixture.close()
    }
  }).timeout(30_000)

  test('concurrent resolution shares an attempt, then retries a rejected loader', async ({
    assert,
  }) => {
    const authorization = new PasswordConfirmationAuthorization()
    const first = Promise.withResolvers<never>()
    const second = Promise.withResolvers<() => Promise<boolean>>()
    const failure = new Error('Diana Prince could not load the policy')
    const authorize = async () => false
    let loads = 0

    authorization.register(() => (++loads === 1 ? first.promise : second.promise))
    const attempt = authorization.resolve()
    const concurrent = authorization.resolve()
    assert.strictEqual(concurrent, attempt)
    assert.throws(
      () => authorization.register(() => authorize),
      /authorize must be registered before PasswordConfirmations is first resolved/
    )
    const outcomes = Promise.allSettled([attempt, concurrent])
    first.reject(failure)
    assert.deepEqual(await outcomes, [
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ])
    assert.throws(
      () => authorization.register(() => authorize),
      /authorize must be registered before PasswordConfirmations is first resolved/
    )
    assert.equal(loads, 1)

    const retry = authorization.resolve()
    const concurrentRetry = authorization.resolve()
    assert.strictEqual(concurrentRetry, retry)
    second.resolve(authorize)
    assert.deepEqual(await Promise.all([retry, concurrentRetry]), [authorize, authorize])
    assert.strictEqual(await authorization.resolve(), authorize)
    assert.equal(loads, 2)
  })

  test('the container retries a loader failure and then shares the authorised service', async ({
    assert,
  }) => {
    const fixture = await bootWith()
    try {
      const authorization = await fixture.app.container.make(PasswordConfirmationAuthorization)
      const failure = new Error('Lois Lane could not load the policy')
      let loads = 0
      authorization.register(() => {
        if (++loads === 1) throw failure
        return async () => false
      })

      await assert.rejects(
        () => fixture.app.container.make('password_confirmations.manager'),
        failure.message
      )
      const [service, concurrent] = await Promise.all([
        fixture.app.container.make('password_confirmations.manager'),
        fixture.app.container.make('password_confirmations.manager'),
      ])
      assert.strictEqual(service, concurrent)
      assert.equal(
        await confirmThroughService(fixture, 'lois.lane@example.test'),
        'E_PASSWORD_CONFIRMATION_FORBIDDEN'
      )
      assert.equal(loads, 2)
    } finally {
      await fixture.close()
    }
  }).timeout(30_000)
})
