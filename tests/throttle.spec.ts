/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { ExceptionHandler } from '@adonisjs/core/http'
import { test } from '@japa/runner'
import type { Limiter } from '@adonisjs/limiter'
import { PasswordConfirmations } from '../src/password_confirmations.ts'
import { E_PASSWORD_CONFIRMATION_THROTTLED } from '../src/errors.ts'
import { defineConfig } from '../src/define_config.ts'
import type { ConfirmationThrottle, PasswordConfirmationsConfig } from '../src/types.ts'
import type { Fixture } from './helpers.ts'
import { bootFixture, configureDirectService, readCallResult } from './helpers.ts'

const PW = 'pw-one-Original-7'
const request = { operation: 'transfer-ownership', scope: 'company-1', intent: { toUserId: 'u2' } }

let fixture: Fixture
let users = 0
async function signInTestUser() {
  const email = `throttled-${++users}@x.test`
  await fixture.createUser(email, PW)
  return { email, input: await fixture.login(email, PW) }
}

/** Resolves `reached` once `markArrival()` has been called `count` times: a stage announcing itself. */
function makeLimiterEntry(count = 1) {
  const reached = Promise.withResolvers<void>()
  let seen = 0
  return {
    reached: reached.promise,
    markArrival() {
      if (++seen === count) reached.resolve()
    },
  }
}

/** The three limiter keys the package derives for an account. */
function buildThrottleKeys(userId: string | number) {
  const attempts = `password_confirmations:${createHash('sha256').update(String(userId)).digest('hex')}`
  return { attempts, failed: `${attempts}:failed`, blocked: `${attempts}:blocked` }
}

/**
 * A PasswordConfirmations on the fixture whose limiter calls can be held: `hold[name]` makes every
 * `name` call wait until it is resolved, to pin an ordering the real store only reaches by chance.
 * `seen[name]` is called with the key as each `name` call arrives, before it is held.
 */
async function withHeldLimiter(
  config: PasswordConfirmationsConfig,
  hold: Partial<Record<'consume' | 'delete', Promise<void>>>,
  seen: Partial<Record<string, (key: string) => void>> = {}
) {
  const manager = await fixture.app.container.make('limiter.manager')
  const hash = await fixture.app.container.make('hash')
  const wrapHeldLimiter = (limiter: Limiter): Limiter =>
    new Proxy(limiter, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver)
        const gate = hold[property as keyof typeof hold]
        const notice = seen[property as string]
        if (typeof value !== 'function' || (!gate && !notice)) {
          return typeof value === 'function' ? value.bind(target) : value
        }
        return async (...args: unknown[]) => {
          notice?.(args[0] as string)
          await gate
          return value.apply(target, args)
        }
      },
    })
  return new PasswordConfirmations({
    kit: fixture.kit,
    db: fixture.db,
    limiter: {
      use: ((options: ConfirmationThrottle) =>
        wrapHeldLimiter(manager.use(options))) as unknown as typeof manager.use,
    },
    config: configureDirectService(config),
    verifyPassword: (hashed, password) => hash.verify(hashed, password),
    now: () => fixture.clock.now,
  })
}

test.group('Wrong-password throttling', (group) => {
  group.setup(async () => {
    fixture = await bootFixture()
    return () => fixture.close()
  })
  group.each.setup(() => {
    fixture.clock.now = Date.now()
  })
  group.each.timeout(60_000)

  test('throttled exception sends Retry-After while preserving negotiated HTTP errors', async ({
    assert,
  }) => {
    const confirmations = fixture.makePasswordConfirmations({ throttle: { requests: 1 } })
    const { input } = await signInTestUser()
    const server = await fixture.app.container.make('server')
    let actualRetryAfter: number | undefined
    server.errorHandler(async () => ({ default: ExceptionHandler }))
    server.getRouter().post('/confirm', async () => {
      try {
        return await confirmations.confirmPassword(input, { ...request, password: 'nope' })
      } catch (error) {
        if (error instanceof E_PASSWORD_CONFIRMATION_THROTTLED)
          actualRetryAfter = error.retryAfterSeconds
        throw error
      }
    })
    await server.boot()
    const listener = createServer(server.handle.bind(server))
    listener.listen(0, '127.0.0.1')
    await once(listener, 'listening')
    try {
      const address = listener.address()
      if (!address || typeof address === 'string')
        throw new Error('HTTP test listener did not start')
      const send = (accept: string) =>
        fetch(`http://127.0.0.1:${address.port}/confirm`, { method: 'POST', headers: { accept } })
      const denied = await send('application/json')
      assert.equal(denied.status, 403)
      assert.isNull(denied.headers.get('retry-after'))
      await denied.arrayBuffer()

      for (const accept of ['application/json', 'application/vnd.api+json']) {
        const response = await send(accept)
        assert.equal(response.status, 429)
        assert.isAbove(actualRetryAfter!, 0)
        assert.equal(response.headers.get('retry-after'), String(actualRetryAfter))
        const body = await response.json()
        const message = 'Too many attempts. Try again later.'
        if (accept === 'application/json') {
          assert.deepEqual(body, { message })
        } else {
          assert.deepEqual(body, {
            errors: [{ title: message, code: 'E_PASSWORD_CONFIRMATION_THROTTLED', status: 429 }],
          })
        }
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        listener.close((error) => (error ? reject(error) : resolve()))
      )
    }
  })

  test('a late wrong password does not increment a counter beneath an active block', async ({
    assert,
  }) => {
    const gate = Promise.withResolvers<void>()
    const hashing = makeLimiterEntry()
    const manager = await fixture.app.container.make('limiter.manager')
    const config = { requests: 1, duration: '1 minute' }
    const limiter = manager.use({ ...config })
    let blocks = 0
    const confirmations = await withHeldLimiter(
      {
        throttle: config,
        verifyPassword: async (_hashed, password) => {
          if (password === 'gotham') {
            hashing.markArrival()
            await gate.promise
          }
          return false
        },
      },
      {},
      {
        set: () => {
          blocks++
        },
      }
    )
    const email = 'selina.kyle@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const keys = buildThrottleKeys(input.userId)
    const slow = readCallResult(
      confirmations.confirmPassword(input, { ...request, password: 'gotham' })
    )
    await hashing.reached
    // Model expiry of the in-flight reservation before the next request.
    await limiter.delete(keys.attempts)
    const fast = readCallResult(
      confirmations.confirmPassword(input, { ...request, password: 'nope' })
    )
    assert.equal(await fast, 'E_PASSWORD_CONFIRMATION_DENIED')
    const block = await limiter.get(keys.blocked)
    assert.isNotNull(block)

    // This attempt started before the block. Its late refusal must neither arm a second block
    // nor recreate either counting key after the first block took over.
    gate.resolve()
    assert.equal(await slow, 'E_PASSWORD_CONFIRMATION_DENIED')
    assert.isNull(await limiter.get(keys.attempts))
    assert.isNull(await limiter.get(keys.failed))
    const currentBlock = await limiter.get(keys.blocked)
    assert.equal(currentBlock?.consumed, block?.consumed)
    assert.equal(blocks, 1)
  })

  test('a block armed during reservation prevents the password check', async ({ assert }) => {
    const reserving = makeLimiterEntry()
    const blocked = Promise.withResolvers<void>()
    const manager = await fixture.app.container.make('limiter.manager')
    const config = { requests: 1, duration: '1 minute' }
    const limiter = manager.use({ ...config })
    let checked = false
    const confirmations = await withHeldLimiter(
      {
        throttle: config,
        verifyPassword: async () => {
          checked = true
          return true
        },
      },
      { consume: blocked.promise },
      { consume: reserving.markArrival }
    )
    const email = 'jennifer.walters@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const keys = buildThrottleKeys(input.userId)
    const issuance = readCallResult(
      confirmations.confirmPassword(input, { ...request, password: PW })
    )
    await reserving.reached
    await limiter.set(keys.blocked, 1, '20 minutes')
    blocked.resolve()
    assert.equal(await issuance, 'E_PASSWORD_CONFIRMATION_THROTTLED')
    assert.isFalse(checked)
    const attempts = await limiter.get(keys.attempts)
    assert.equal(attempts?.consumed ?? 0, 0)
    assert.isNotNull(await limiter.get(keys.blocked))
  })

  test('a wrong password settling during a reset leaves a counted failure', async ({ assert }) => {
    const hashing = makeLimiterEntry()
    const wrongPassword = Promise.withResolvers<void>()
    const resetting = makeLimiterEntry()
    const reset = Promise.withResolvers<void>()
    const manager = await fixture.app.container.make('limiter.manager')
    const config = { requests: 2, duration: '1 minute' }
    const limiter = manager.use(config)
    const confirmations = await withHeldLimiter(
      {
        throttle: config,
        verifyPassword: async (_hashed, password) => {
          if (password === PW) return true
          hashing.markArrival()
          await wrongPassword.promise
          return false
        },
      },
      { delete: reset.promise },
      { delete: resetting.markArrival }
    )
    const email = 'natasha.romanoff@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const keys = buildThrottleKeys(input.userId)
    const refusal = readCallResult(
      confirmations.confirmPassword(input, { ...request, password: 'nope' })
    )
    await hashing.reached
    const issuance = readCallResult(
      confirmations.confirmPassword(input, { ...request, password: PW })
    )
    await resetting.reached
    wrongPassword.resolve()
    // Drain the immediate continuations of the wrong password before permitting any deletion.
    await new Promise<void>((resolve) => setImmediate(resolve))
    reset.resolve()

    assert.deepEqual(await Promise.all([refusal, issuance]), [
      'E_PASSWORD_CONFIRMATION_DENIED',
      'resolved',
    ])
    const failures = await limiter.get(keys.failed)
    assert.equal(failures?.consumed, 1)
    assert.isNull(await limiter.get(keys.blocked))
  })

  test('a delayed throttle reset starts after stage two commits', async ({ assert }) => {
    const reset = Promise.withResolvers<void>()
    const resetting = makeLimiterEntry()
    const confirmations = await withHeldLimiter(
      { window: '2m' },
      { delete: reset.promise },
      { delete: resetting.markArrival }
    )
    const email = 'jessica.jones@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const issuing = readCallResult(
      confirmations.confirmPassword(input, { ...request, password: PW })
    )
    await resetting.reached
    const row = await fixture.db
      .from('password_confirmations')
      .where('user_id', input.userId)
      .first()
    fixture.clock.now += 2 * 60_000
    reset.resolve()
    assert.isNotNull(row)
    assert.equal(await issuing, 'resolved')
  })

  for (const refusal of ['forbidden', 'stale'] as const) {
    test(`stage two ${refusal} refusal leaves the throttle counters intact`, async ({ assert }) => {
      const manager = await fixture.app.container.make('limiter.manager')
      const config = { requests: 3, duration: '1 minute' }
      const limiter = manager.use(config)
      let authorizationChecks = 0
      const confirmations = fixture.makePasswordConfirmations({
        throttle: config,
        window: '2m',
        authorize: async () => {
          if (++authorizationChecks !== 2) return true
          if (refusal === 'stale') fixture.clock.now += 2 * 60_000
          return refusal !== 'forbidden'
        },
      })
      const email = `sue.storm+${refusal}@example.test`
      await fixture.createUser(email, PW)
      const input = await fixture.login(email, PW)
      const keys = buildThrottleKeys(input.userId)
      await limiter.set(keys.attempts, 1)
      await limiter.set(keys.failed, 1)
      assert.equal(
        await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
        `E_PASSWORD_CONFIRMATION_${refusal.toUpperCase()}`
      )
      const attempts = await limiter.get(keys.attempts)
      const failures = await limiter.get(keys.failed)
      assert.equal(attempts?.consumed, 2)
      assert.equal(failures?.consumed, 1)
      assert.lengthOf(
        await fixture.db.from('password_confirmations').where('user_id', input.userId),
        0
      )
    })
  }

  test('a store fault while arming a block leaves the account refused until the counting window ends', async ({
    assert,
  }) => {
    const manager = await fixture.app.container.make('limiter.manager')
    const config = { requests: 1, duration: '4s', blockDuration: '1s' }
    const limiter = manager.use({ requests: config.requests, duration: config.duration })
    const { input } = await signInTestUser()
    const keys = buildThrottleKeys(input.userId)
    const storeFault = new Error('attempt counter deletion failed')
    let isFaulting = true
    const confirmations = await withHeldLimiter(
      { throttle: config },
      {},
      {
        delete: (key) => {
          if (isFaulting && key === keys.attempts) throw storeFault
        },
      }
    )
    const armedAt = Date.now()
    const arming = await confirmations
      .confirmPassword(input, { ...request, password: 'nope' })
      .catch((failure: unknown) => failure)
    isFaulting = false
    // The block was written before the failed deletion, which surfaces as the store error.
    assert.strictEqual(arming, storeFault)
    assert.isNotNull(await limiter.get(keys.blocked))
    const attempts = await limiter.get(keys.attempts)
    assert.equal(attempts?.consumed, 1)
    // The 1 s block has lifted, but the saturated counter still refuses the right password.
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    assert.isNull(await limiter.get(keys.blocked))
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_THROTTLED'
    )
    // Once the 4 s counting window ends, the same password succeeds.
    await new Promise((resolve) => setTimeout(resolve, armedAt + 4_500 - Date.now()))
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'resolved'
    )
  })

  test('a store fault clearing the failure counter lets the next wrong password re-arm the block', async ({
    assert,
  }) => {
    const manager = await fixture.app.container.make('limiter.manager')
    const config = { requests: 2, duration: '4s', blockDuration: '1s' }
    const limiter = manager.use({ requests: config.requests, duration: config.duration })
    const { input } = await signInTestUser()
    const keys = buildThrottleKeys(input.userId)
    const storeFault = new Error('failure counter deletion failed')
    let isFaulting = true
    const confirmations = await withHeldLimiter(
      { throttle: config },
      {},
      {
        delete: (key) => {
          if (isFaulting && key === keys.failed) throw storeFault
        },
      }
    )
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: 'nope' })),
      'E_PASSWORD_CONFIRMATION_DENIED'
    )
    const arming = await confirmations
      .confirmPassword(input, { ...request, password: 'nope' })
      .catch((failure: unknown) => failure)
    isFaulting = false
    assert.strictEqual(arming, storeFault)
    assert.isNull(await limiter.get(keys.attempts))
    const failures = await limiter.get(keys.failed)
    assert.equal(failures?.consumed, 2)
    // After the 1 s block lifts, one wrong password inside the counting window arms it again.
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    assert.isNull(await limiter.get(keys.blocked))
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: 'nope' })),
      'E_PASSWORD_CONFIRMATION_DENIED'
    )
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_THROTTLED'
    )
  })

  test('a failed reset leaves a concurrently armed block in place', async ({ assert }) => {
    const verifying = makeLimiterEntry()
    const gate = Promise.withResolvers<void>()
    const manager = await fixture.app.container.make('limiter.manager')
    const config = { requests: 1, duration: '1 minute' }
    const limiter = manager.use({ ...config })
    const email = 'ororo.munroe@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const keys = buildThrottleKeys(input.userId)
    const storeFault = new Error('failure counter deletion failed')
    const confirmations = await withHeldLimiter(
      {
        throttle: config,
        verifyPassword: async () => {
          verifying.markArrival()
          await gate.promise
          return true
        },
      },
      {},
      {
        delete: (key) => {
          if (key === keys.failed) throw storeFault
        },
      }
    )
    const issuing = confirmations
      .confirmPassword(input, { ...request, password: PW })
      .catch((failure: unknown) => failure)
    await verifying.reached
    await limiter.set(keys.blocked, 1, '20 minutes')
    await limiter.set(keys.failed, 1)
    gate.resolve()
    assert.strictEqual(await issuing, storeFault)
    const block = await limiter.get(keys.blocked)
    const failures = await limiter.get(keys.failed)
    assert.equal(block?.consumed, 1)
    assert.equal(failures?.consumed, 1)
    assert.lengthOf(
      await fixture.db.from('password_confirmations').where('user_id', input.userId),
      1
    )
  })

  for (const nextWindow of ['missing', 'started'] as const) {
    test(`an expired limiter reservation leaves the ${nextWindow} counter untouched`, async ({
      assert,
    }) => {
      const verifying = makeLimiterEntry()
      const gate = Promise.withResolvers<void>()
      const manager = await fixture.app.container.make('limiter.manager')
      const config = { requests: 2, duration: '1 minute' }
      const limiter = manager.use({ ...config })
      const email = `scott.summers+${nextWindow}@example.test`
      await fixture.createUser(email, PW)
      const input = await fixture.login(email, PW)
      const keys = buildThrottleKeys(input.userId)
      const verifierFault = new Error('hash backend down')
      const confirmations = fixture.makePasswordConfirmations({
        throttle: config,
        verifyPassword: async () => {
          verifying.markArrival()
          await gate.promise
          throw verifierFault
        },
      })
      if (nextWindow === 'started') await limiter.set(keys.attempts, 1, '1s')
      const faulted = confirmations
        .confirmPassword(input, { ...request, password: PW })
        .catch((failure: unknown) => failure)
      await verifying.reached
      const attempts = await limiter.get(keys.attempts)
      assert.equal(attempts?.consumed, nextWindow === 'started' ? 2 : 1)
      // Model expiry of that bucket while hashing and, in one case, a new reservation.
      await limiter.delete(keys.attempts)
      if (nextWindow === 'started') await limiter.consume(keys.attempts)
      gate.resolve()
      assert.strictEqual(await faulted, verifierFault)
      const current = await limiter.get(keys.attempts)
      assert.equal(current?.consumed, nextWindow === 'started' ? 1 : undefined)
    })
  }

  test('a burst behind a full budget is refused, right password included', async ({ assert }) => {
    const hash = await fixture.app.container.make('hash')
    const hashGate = Promise.withResolvers<void>()
    const hashing = makeLimiterEntry(5)
    let verified = 0
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 5, duration: '1 minute', blockDuration: '20 minutes' },
      verifyPassword: async (hashed, password) => {
        verified++
        hashing.markArrival()
        await hashGate.promise
        return hash.verify(hashed, password)
      },
    })
    const { input } = await signInTestUser()
    const admitted = Array.from({ length: 5 }, (_, i) =>
      readCallResult(confirmations.confirmPassword(input, { ...request, password: `nope-${i}` }))
    )
    // All five checks hold the budget before anything else is submitted.
    await hashing.reached
    const late = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        readCallResult(
          confirmations.confirmPassword(input, {
            ...request,
            password: i === 24 ? PW : `late-${i}`,
          })
        )
      )
    )
    assert.deepEqual(new Set(late), new Set(['E_PASSWORD_CONFIRMATION_THROTTLED']))
    hashGate.resolve()
    assert.deepEqual(
      new Set(await Promise.all(admitted)),
      new Set(['E_PASSWORD_CONFIRMATION_DENIED'])
    )
    assert.equal(verified, 5)
    // Five wrong passwords completed, so the right one is refused afterwards too.
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_THROTTLED'
    )
  })

  test('the right password inside the budget wins while wrong ones are still in flight', async ({
    assert,
  }) => {
    const hash = await fixture.app.container.make('hash')
    const wrongGate = Promise.withResolvers<void>()
    const hashing = makeLimiterEntry(4)
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 5, duration: '1 minute', blockDuration: '20 minutes' },
      verifyPassword: async (hashed, password) => {
        if (password !== PW) {
          hashing.markArrival()
          await wrongGate.promise
        }
        return hash.verify(hashed, password)
      },
    })
    const { input } = await signInTestUser()
    const wrong = Array.from({ length: 4 }, (_, i) =>
      readCallResult(confirmations.confirmPassword(input, { ...request, password: `nope-${i}` }))
    )
    await hashing.reached
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'resolved'
    )
    wrongGate.resolve()
    assert.deepEqual(new Set(await Promise.all(wrong)), new Set(['E_PASSWORD_CONFIRMATION_DENIED']))
  })

  test('the block outlasts the counting window and then lifts', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 2, duration: '1s', blockDuration: '4s' },
    })
    const { input } = await signInTestUser()
    for (let i = 0; i < 2; i++) {
      assert.equal(
        await readCallResult(
          confirmations.confirmPassword(input, { ...request, password: 'nope' })
        ),
        'E_PASSWORD_CONFIRMATION_DENIED'
      )
    }
    const blocked = await confirmations
      .confirmPassword(input, { ...request, password: PW })
      .catch((e) => e)
    assert.equal(blocked.code, 'E_PASSWORD_CONFIRMATION_THROTTLED')
    assert.isAbove(blocked.retryAfterSeconds, 1)
    // Past the 1 s counting window, still inside the 4 s block.
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_THROTTLED'
    )
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'resolved'
    )
  })

  test('the budget is per account across operations and scopes', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations({ throttle: { requests: 3 } })
    const { input } = await signInTestUser()
    for (const changed of [
      { ...request, operation: 'import' },
      { ...request, scope: 'company-2' },
      { ...request, operation: 'anonymise', intent: {} },
    ]) {
      assert.equal(
        await readCallResult(
          confirmations.confirmPassword(input, { ...changed, password: 'nope' })
        ),
        'E_PASSWORD_CONFIRMATION_DENIED'
      )
    }
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_THROTTLED'
    )
  })

  test('a non-string password is refused like a wrong one and counts', async ({ assert }) => {
    const hash = await fixture.app.container.make('hash')
    const hashed: unknown[] = []
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 2 },
      verifyPassword: async (stored, password) => {
        hashed.push(password)
        return hash.verify(stored, password)
      },
    })
    const { input } = await signInTestUser()
    for (const password of [123, null]) {
      assert.equal(
        await readCallResult(
          confirmations.confirmPassword(input, {
            ...request,
            password: password as unknown as string,
          })
        ),
        'E_PASSWORD_CONFIRMATION_DENIED'
      )
    }
    // Refused before the hash: a non-string never reaches the hash service.
    assert.deepEqual(hashed, [])
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_THROTTLED'
    )
  })

  test('a hash failure is not a wrong guess and gives the attempt back', async ({ assert }) => {
    const hash = await fixture.app.container.make('hash')
    let broken = true
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 1 },
      verifyPassword: async (hashed, password) => {
        if (broken) throw new Error('hash backend down')
        return hash.verify(hashed, password)
      },
    })
    const { input } = await signInTestUser()
    for (let i = 0; i < 3; i++) {
      const error = await confirmations
        .confirmPassword(input, { ...request, password: PW })
        .catch((e) => e)
      assert.equal(error.message, 'hash backend down')
    }
    broken = false
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'resolved'
    )
  })

  test('a failed refund keeps the verifier fault that caused it', async ({ assert }) => {
    const manager = await fixture.app.container.make('limiter.manager')
    const verifierFault = new Error('hash backend down')
    const refundFault = new Error('limiter store down')
    const confirmations = new PasswordConfirmations({
      kit: fixture.kit,
      db: fixture.db,
      limiter: {
        use: ((options: ConfirmationThrottle) =>
          new Proxy(manager.use(options), {
            get(target, property, receiver) {
              if (property === 'decrement') return async () => Promise.reject(refundFault)
              const value = Reflect.get(target, property, receiver)
              return typeof value === 'function' ? value.bind(target) : value
            },
          })) as unknown as typeof manager.use,
      },
      config: defineConfig({ authorization: 'password-only', throttle: { requests: 1 } }),
      verifyPassword: async () => Promise.reject(verifierFault),
    })
    const { input } = await signInTestUser()
    const error = await confirmations
      .confirmPassword(input, { ...request, password: PW })
      .catch((e) => e)
    assert.instanceOf(error, AggregateError)
    assert.deepEqual(error.errors, [verifierFault, refundFault])
    assert.strictEqual(error.cause, verifierFault)
  })

  test('a throttled attempt does not eat the refund of a faulted one', async ({ assert }) => {
    const hash = await fixture.app.container.make('hash')
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const hashing = makeLimiterEntry()
    let fault = true
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 1 },
      verifyPassword: async (hashed, password) => {
        if (fault) {
          fault = false
          hashing.markArrival()
          await gate
          throw new Error('hash backend down')
        }
        return hash.verify(hashed, password)
      },
    })
    const { input } = await signInTestUser()
    // A holds the only slot while its hash hangs; B arrives and is throttled; then A faults.
    const first = confirmations.confirmPassword(input, { ...request, password: PW }).catch((e) => e)
    await hashing.reached
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_THROTTLED'
    )
    release()
    const faulted = await first
    assert.equal(faulted.message, 'hash backend down')
    // A's slot came back in full, so the right password goes through.
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'resolved'
    )
  })

  test('a check still in flight is not a failure and does not arm the block', async ({
    assert,
  }) => {
    const hash = await fixture.app.container.make('hash')
    const faultGate = Promise.withResolvers<void>()
    const hashing = makeLimiterEntry()
    let fault = true
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 2 },
      verifyPassword: async (hashed, password) => {
        if (fault) {
          fault = false
          hashing.markArrival()
          await faultGate.promise
          throw new Error('hash backend down')
        }
        return hash.verify(hashed, password)
      },
    })
    const { input } = await signInTestUser()
    // Two checks hold the whole budget; only one of them ends as a wrong password.
    const faulting = confirmations
      .confirmPassword(input, { ...request, password: PW })
      .catch((e) => e)
    await hashing.reached
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: 'nope' })),
      'E_PASSWORD_CONFIRMATION_DENIED'
    )
    faultGate.resolve()
    const faulted = await faulting
    assert.equal(faulted.message, 'hash backend down')
    // One failure against a budget of two: the right password still goes through.
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'resolved'
    )
  })

  test('a fault after reset leaves the new attempt budget full', async ({ assert }) => {
    const faultGate = Promise.withResolvers<void>()
    const freshGate = Promise.withResolvers<void>()
    const oldHashing = makeLimiterEntry()
    const freshHashing = makeLimiterEntry(3)
    const verifierFault = new Error('hash backend down')
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 3 },
      verifyPassword: async (_hashed, password) => {
        if (password === 'gotham') {
          oldHashing.markArrival()
          await faultGate.promise
          throw verifierFault
        }
        if (password === PW) return true
        freshHashing.markArrival()
        await freshGate.promise
        return false
      },
    })
    const email = 'bruce.wayne@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const faulting = confirmations
      .confirmPassword(input, { ...request, password: 'gotham' })
      .catch((failure: unknown) => failure)
    await oldHashing.reached
    await confirmations.confirmPassword(input, { ...request, password: PW })
    const fresh = Array.from({ length: 3 }, () =>
      readCallResult(confirmations.confirmPassword(input, { ...request, password: 'nope' }))
    )
    await freshHashing.reached

    faultGate.resolve()
    assert.strictEqual(await faulting, verifierFault)
    const lateAdmission = await readCallResult(
      confirmations.confirmPassword(input, { ...request, password: PW })
    )
    freshGate.resolve()
    assert.deepEqual(await Promise.all(fresh), Array(3).fill('E_PASSWORD_CONFIRMATION_DENIED'))
    assert.equal(lateAdmission, 'E_PASSWORD_CONFIRMATION_THROTTLED')
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_THROTTLED'
    )
  })

  test('limiter keys are a fixed width whatever the account id', async ({ assert }) => {
    const keys = new Set<string>()
    const record = (key: string) => void keys.add(key)
    const confirmations = await withHeldLimiter(
      { throttle: { requests: 1 } },
      {},
      { consume: record, get: record, increment: record, set: record, delete: record }
    )
    const { input } = await signInTestUser()
    await readCallResult(confirmations.confirmPassword(input, { ...request, password: 'nope' }))
    await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW }))
    const expected = buildThrottleKeys(input.userId)
    assert.deepEqual([...keys].sort(), Object.values(expected).sort())
    // 23 + 64 + 8: inside the 255-character key column of the limiter's database store.
    for (const key of keys) assert.isAtMost(key.length, 95)
  })

  test('a block shorter than the counting window ends when it says it will', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 2, duration: '1 minute', blockDuration: '1s' },
    })
    const { input } = await signInTestUser()
    for (let i = 0; i < 2; i++) {
      assert.equal(
        await readCallResult(
          confirmations.confirmPassword(input, { ...request, password: 'nope' })
        ),
        'E_PASSWORD_CONFIRMATION_DENIED'
      )
    }
    const blocked = await confirmations
      .confirmPassword(input, { ...request, password: PW })
      .catch((e) => e)
    assert.equal(blocked.code, 'E_PASSWORD_CONFIRMATION_THROTTLED')
    assert.isAtMost(blocked.retryAfterSeconds, 1)
    // This wait measures the block's own time-to-live; the counting window has 58 s left.
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'resolved'
    )
  })

  test('a throttled retry during the block never extends it', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 2, duration: '1s', blockDuration: '2s' },
    })
    const { input } = await signInTestUser()
    for (let i = 0; i < 2; i++) {
      assert.equal(
        await readCallResult(
          confirmations.confirmPassword(input, { ...request, password: 'nope' })
        ),
        'E_PASSWORD_CONFIRMATION_DENIED'
      )
    }
    const blockedAt = Date.now()
    // A retry inside the block is refused and must not restart the 2 s clock. These two waits
    // measure the block's own time-to-live.
    await new Promise((resolve) => setTimeout(resolve, 1_300))
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_THROTTLED'
    )
    await new Promise((resolve) => setTimeout(resolve, blockedAt + 2_500 - Date.now()))
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'resolved'
    )
  })

  test('a slow valid password clears a block armed after the counting window lapsed', async ({
    assert,
  }) => {
    const hash = await fixture.app.container.make('hash')
    const validGate = Promise.withResolvers<void>()
    const validHashing = makeLimiterEntry()
    let holdFirstValid = true
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 1, duration: '1s', blockDuration: '20 minutes' },
      verifyPassword: async (hashed, password) => {
        if (password === PW && holdFirstValid) {
          holdFirstValid = false
          validHashing.markArrival()
          await validGate.promise
        }
        return hash.verify(hashed, password)
      },
    })
    const { input } = await signInTestUser()
    const slowValid = readCallResult(
      confirmations.confirmPassword(input, { ...request, password: PW })
    )
    await validHashing.reached
    // Let the 1 s counting window expire while the valid password check is still in flight.
    await new Promise((resolve) => setTimeout(resolve, 1_200))
    // A concurrent wrong password in the fresh window arms blockKey for 20 minutes.
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: 'nope' })),
      'E_PASSWORD_CONFIRMATION_DENIED'
    )
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_THROTTLED'
    )
    // Completing the slow valid password must clear blockKey alongside attemptKey and failureKey.
    validGate.resolve()
    assert.equal(await slowValid, 'resolved')
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'resolved'
    )
  })
})
