/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto'
import { RuntimeException } from '@adonisjs/core/exceptions'
import { test } from '@japa/runner'
import type { Fixture } from './helpers.ts'
import {
  bootFixture,
  buildThrottleKeys,
  readCallResult,
  makeSessionGuard,
  testDatabaseClient,
} from './helpers.ts'
import type { ConfirmationRequest } from '../src/types.ts'
import { PasswordConfirmations } from '../src/password_confirmations.ts'
import { defineConfig } from '../src/define_config.ts'

const PW = 'pw-one-Original-7'
const PW2 = 'Correct-Horse-9-battery'
const request: ConfirmationRequest = {
  operation: 'transfer-ownership',
  scope: 'company-1',
  intent: { toUserId: 'u2' },
}

let fixture: Fixture
let users = 0
async function signInTestUser() {
  const email = `user-${++users}@x.test`
  await fixture.createUser(email, PW)
  return { email, input: await fixture.login(email, PW) }
}

test.group('PasswordConfirmations lifecycle on Account Kit 0.17.6', (group) => {
  group.setup(async () => {
    fixture = await bootFixture()
    return () => fixture.close()
  })
  group.each.setup(() => {
    fixture.clock.now = Date.now()
  })
  group.each.timeout(30_000)

  test('SQLite retains accepted NUL text in opaque request values', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations({ throttle: false })
    const { input } = await signInTestUser()
    const operation = 'nul\0operation'
    const scope = 'nul\0scope'
    const issued = await confirmations.confirmPassword(input, {
      operation,
      scope,
      intent: {},
      password: PW,
    })
    await confirmations.withConfirmation(
      input,
      { confirmationId: issued.confirmationId, operation, scope, intent: {} },
      async () => {}
    )
    assert.isString(issued.confirmationId)
  }).skip(testDatabaseClient !== 'better-sqlite3')

  test('issues after the password check and spends exactly once, with the product write', async ({
    assert,
  }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    const { confirmationId, expiresAt } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    assert.match(confirmationId, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    assert.equal(expiresAt, fixture.clock.now + 5 * 60_000)
    const row = await fixture.db
      .from('password_confirmations')
      .where('id', confirmationId)
      .firstOrFail()
    assert.equal(Number(row.issued_at), fixture.clock.now)
    assert.equal(Number(row.verified_at), fixture.clock.now)
    assert.equal(Number(row.expires_at), expiresAt)

    await confirmations.withConfirmation(input, { ...request, confirmationId }, async ({ trx }) => {
      await trx.from('users').where('id', input.userId).update({ email: 'spent@x.test' })
    })
    const user = await fixture.db.from('users').where('id', input.userId).firstOrFail()
    assert.equal(user.email, 'spent@x.test')
    assert.equal(
      await readCallResult(
        confirmations.withConfirmation(input, { ...request, confirmationId }, async () => {})
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
  })

  test('issues and spends using prototype getters for the credential', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    class Credential {
      get userId() {
        return input.userId
      }
      get revision() {
        return input.revision
      }
      get tokenId() {
        return undefined
      }
      get sessionHandle() {
        return input.sessionHandle
      }
    }
    const credential = new Credential()
    const { confirmationId } = await confirmations.confirmPassword(credential, {
      ...request,
      password: PW,
    })
    const result = await confirmations.withConfirmation(
      credential,
      { ...request, confirmationId },
      async () => 'spent'
    )
    assert.equal(result, 'spent')
  })

  test('spends an outstanding UUID proof with the released canonical binding and expiry', async ({
    assert,
  }) => {
    const { input } = await signInTestUser()
    const confirmationId = randomUUID()
    const expiresAt = fixture.clock.now + 5 * 60_000
    await fixture.kit.authentication.withCurrent(input, async (context) => {
      await context.trx.table('password_confirmations').insert({
        id: confirmationId,
        user_id: context.account.id,
        account_session_id: context.signInId,
        credential_revision: await context.readCredentialRevision(),
        operation: 'transfer-ownership',
        scope: 'company-1',
        // Released 0.2.2 canonical JSON: {"action":"transfer-ownership","intent":{"toUserId":"u2"},"scope":"company-1"}
        intent_hash: 'cff407e017da38c92a15707b2553a65ac1fcfc27e38f029ea3091ef916052c64',
        verified_at: fixture.clock.now,
        issued_at: fixture.clock.now,
        expires_at: expiresAt,
        consumed_at: null,
      })
    })
    fixture.clock.now = expiresAt - 1
    const service = fixture.makePasswordConfirmations()
    await service.withConfirmation(input, { ...request, confirmationId }, async () => {})
    const row = await fixture.db
      .from('password_confirmations')
      .where('id', confirmationId)
      .firstOrFail()
    assert.equal(Number(row.consumed_at), expiresAt - 1)
    assert.equal(Number(row.expires_at), expiresAt)
  })

  test('a wrong password issues nothing', async ({ assert }) => {
    const { input } = await signInTestUser()
    assert.equal(
      await readCallResult(
        fixture.makePasswordConfirmations().confirmPassword(input, { ...request, password: 'nope' })
      ),
      'E_PASSWORD_CONFIRMATION_DENIED'
    )
    assert.lengthOf(
      await fixture.db.from('password_confirmations').where('user_id', input.userId),
      0
    )
  })

  test('binds to operation, scope and the exact intent', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    for (const changed of [
      { ...request, operation: 'import' },
      { ...request, scope: 'company-2' },
      { ...request, intent: { toUserId: 'u3' } },
    ]) {
      assert.equal(
        await readCallResult(
          confirmations.withConfirmation(input, { ...changed, confirmationId }, async () => {})
        ),
        'E_PASSWORD_CONFIRMATION_REQUIRED'
      )
    }
    await confirmations.withConfirmation(
      input,
      { ...request, intent: { toUserId: 'u2' }, confirmationId },
      async () => {}
    )
  })

  test('binds an explicit host method, path and query in the confirmation intent', async ({
    assert,
  }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    const hostIntent = {
      method: 'POST',
      path: '/companies/company-1/owner',
      query: { notify: 'true', source: 'settings' },
      toUserId: 'u2',
    }
    const binding = { operation: 'transfer-ownership', scope: 'company-1', intent: hostIntent }
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...binding,
      password: PW,
    })

    for (const changed of [
      { ...hostIntent, method: 'PUT' },
      { ...hostIntent, path: '/companies/company-2/owner' },
      { ...hostIntent, query: { notify: 'false', source: 'settings' } },
    ]) {
      assert.equal(
        await readCallResult(
          confirmations.withConfirmation(
            input,
            { ...binding, intent: changed, confirmationId },
            async ({ trx }) => {
              await trx.table('effects').insert({ label: 'mismatched host intent' })
            }
          )
        ),
        'E_PASSWORD_CONFIRMATION_REQUIRED'
      )
      assert.lengthOf(await fixture.db.from('effects').where('label', 'mismatched host intent'), 0)
      const row = await fixture.db
        .from('password_confirmations')
        .where('id', confirmationId)
        .firstOrFail()
      assert.isNull(row.consumed_at)
    }

    await confirmations.withConfirmation(input, { ...binding, confirmationId }, async ({ trx }) => {
      await trx.table('effects').insert({ label: 'matching host intent' })
    })
    assert.lengthOf(await fixture.db.from('effects').where('label', 'matching host intent'), 1)
  })

  test('a throw after the spend rolls the spend back', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    await assert.rejects(
      () =>
        confirmations.withConfirmation(input, { ...request, confirmationId }, async ({ trx }) => {
          await trx.table('effects').insert({ label: 'rolled-back' })
          throw new Error('product failure')
        }),
      'product failure'
    )
    // The product write went with the spend: neither is stored.
    assert.lengthOf(await fixture.db.from('effects').where('label', 'rolled-back'), 0)
    await confirmations.withConfirmation(input, { ...request, confirmationId }, async () => {})
  })

  test('two spends of one confirmation: exactly one wins (serialised by the Kit account lock)', async ({
    assert,
  }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    const ready = Promise.withResolvers<void>()
    let arrivals = 0
    const spend = async () => {
      arrivals++
      if (arrivals === 2) ready.resolve()
      await ready.promise
      return readCallResult(
        confirmations.withConfirmation(input, { ...request, confirmationId }, async ({ trx }) => {
          await trx.table('effects').insert({ label: 'spent-twice' })
        })
      )
    }
    const results = await Promise.all([spend(), spend()])
    assert.deepEqual(results.sort(), ['E_PASSWORD_CONFIRMATION_REQUIRED', 'resolved'])
    assert.lengthOf(await fixture.db.from('effects').where('label', 'spent-twice'), 1)
  })

  test('a window changed after issue never moves the deadline later, and a shorter one applies at once', async ({
    assert,
  }) => {
    const { input } = await signInTestUser()
    const short = fixture.makePasswordConfirmations({ window: '2m' })
    const long = fixture.makePasswordConfirmations({ window: '5m' })
    const fromShort = await short.confirmPassword(input, { ...request, password: PW })
    const fromLong = await long.confirmPassword(input, { ...request, password: PW })
    assert.equal(fromShort.expiresAt, fixture.clock.now + 2 * 60_000)
    fixture.clock.now += 2 * 60_000
    // Issued under 2 minutes, spent by a process configured for 5: the returned deadline holds.
    assert.equal(
      await readCallResult(
        long.withConfirmation(
          input,
          { ...request, confirmationId: fromShort.confirmationId },
          async () => {}
        )
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
    // Issued under 5 minutes, spent by a process tightened to 2: the tighter window applies.
    assert.equal(
      await readCallResult(
        short.withConfirmation(
          input,
          { ...request, confirmationId: fromLong.confirmationId },
          async () => {}
        )
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
    await long.withConfirmation(
      input,
      { ...request, confirmationId: fromLong.confirmationId },
      async () => {}
    )
  })

  test('a longer pruning window still respects each stored deadline', async ({ assert }) => {
    await fixture.db.from('password_confirmations').delete()
    const { email, input } = await signInTestUser()
    const expired = await fixture
      .makePasswordConfirmations({ window: '2m' })
      .confirmPassword(input, { ...request, password: PW })
    const live = await fixture
      .makePasswordConfirmations({ window: '5m' })
      .confirmPassword(await fixture.login(email, PW), { ...request, password: PW })
    fixture.clock.now += 2 * 60_000
    assert.equal(await fixture.makePasswordConfirmations({ window: '10m' }).prune(), 1)
    const rows = await fixture.db.from('password_confirmations').select('id')
    assert.deepEqual(
      rows.map((row) => row.id),
      [live.confirmationId]
    )
    assert.notEqual(expired.confirmationId, live.confirmationId)
  })

  test('prune removes a row at its shortened live deadline', async ({ assert }) => {
    await fixture.db.from('password_confirmations').delete()
    const email = 'steve.rogers@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const long = fixture.makePasswordConfirmations({ window: '5m', throttle: false })
    const short = fixture.makePasswordConfirmations({ window: '2m', throttle: false })
    const { confirmationId } = await long.confirmPassword(input, { ...request, password: PW })
    fixture.clock.now += short.windowMs - 1
    assert.equal(await short.prune(), 0)
    fixture.clock.now++
    assert.equal(
      await readCallResult(
        short.withConfirmation(input, { ...request, confirmationId }, async () => {})
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
    assert.equal(await short.prune(), 1)
  })

  test('prune predicates remain eligible for the prune indexes', async ({ assert }) => {
    await fixture.db.from('password_confirmations').delete()
    const { email, input } = await signInTestUser()
    const confirmations = fixture.makePasswordConfirmations({ throttle: false })
    for (let issued = 0; issued < 3; issued++) {
      await confirmations.confirmPassword(await fixture.login(email, PW), {
        ...request,
        password: PW,
      })
    }
    await confirmations.confirmPassword(input, { ...request, password: PW })
    const client = fixture.db.connection().getWriteClient()
    const deletes: { sql: string; bindings: number[] }[] = []
    const transactions: string[] = []
    const capture = (query: { sql: string; bindings?: readonly unknown[] }) => {
      if (/^delete\b/i.test(query.sql)) {
        const bindings = [...(query.bindings ?? [])]
        if (!bindings.every((binding) => typeof binding === 'number')) {
          throw new Error('Prune binds only epoch millisecond cutoffs')
        }
        deletes.push({ sql: query.sql, bindings })
      } else if (/^(begin|start transaction|savepoint)\b/i.test(query.sql)) {
        transactions.push(query.sql)
      }
    }
    client.on('query', capture)
    try {
      fixture.clock.now += 5 * 60_000
      assert.equal(await confirmations.prune(), 4)
    } finally {
      client.off('query', capture)
    }
    assert.lengthOf(deletes, 3)
    // Each delete commits on its own, so prune never holds one delete's locks during the next.
    assert.deepEqual(transactions, [])
    for (const { sql, bindings } of deletes) {
      if (fixture.db.connection().dialect.name === 'postgres') {
        // With four rows PostgreSQL can prefer a sequential scan. Check that the predicate
        // admits an index-backed plan without depending on the planner's cost estimates.
        await fixture.db.transaction(async (trx) => {
          await trx.rawQuery('SET LOCAL enable_seqscan = off')
          // Knex emitted PostgreSQL's native placeholders. rawQuery expects Knex placeholders.
          const plan = await trx.rawQuery(`EXPLAIN ${sql.replace(/\$\d+/g, '?')}`, [...bindings])
          const steps = plan.rows.map((step: { 'QUERY PLAN': string }) => step['QUERY PLAN'])
          assert.match(steps.join('\n'), /password_confirmations_(?:consumed|expires)_at_index/)
        })
      } else {
        const plan = await fixture.db.rawQuery(`EXPLAIN QUERY PLAN ${sql}`, [...bindings])
        const steps = (plan as { detail: string }[]).map((step) => step.detail)
        assert.notInclude(steps.join('\n'), 'SCAN password_confirmations', sql)
      }
    }
  })

  test('issuance removes shortened-window rows only on the current sign-in', async ({ assert }) => {
    const email = 'diana.prince@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const other = await fixture.login(email, PW)
    const long = fixture.makePasswordConfirmations({ window: '5m', throttle: false })
    const short = fixture.makePasswordConfirmations({ window: '2m', throttle: false })
    const command = { ...request, password: PW }
    const expired = await long.confirmPassword(input, command)
    const untouched = await long.confirmPassword(other, command)
    fixture.clock.now += short.windowMs - 1
    const live = await long.confirmPassword(input, command)
    fixture.clock.now++
    const issued = await short.confirmPassword(input, command)

    const ids = [expired, untouched, live, issued].map(({ confirmationId }) => confirmationId)
    const remaining = await fixture.db
      .from('password_confirmations')
      .whereIn('id', ids)
      .select('id')
    assert.sameMembers(
      remaining.map(({ id }) => id),
      ids.slice(1)
    )
  })

  test('a clock step back cannot issue or spend before verification', async ({ assert }) => {
    const email = 'barry.allen@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const verifiedAt = fixture.clock.now
    let calls = 0
    const confirmations = fixture.makePasswordConfirmations({
      throttle: false,
      authorize: async () => {
        if (++calls === 2) fixture.clock.now--
        return true
      },
    })
    const { confirmationId, expiresAt } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    const row = await fixture.db
      .from('password_confirmations')
      .where('id', confirmationId)
      .firstOrFail()
    assert.equal(Number(row.issued_at), verifiedAt)
    assert.equal(Number(row.verified_at), verifiedAt)
    assert.equal(expiresAt, verifiedAt + confirmations.windowMs)
    const spend = { ...request, confirmationId }
    assert.equal(
      await readCallResult(confirmations.withConfirmation(input, spend, async () => {})),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
    fixture.clock.now = verifiedAt
    await confirmations.withConfirmation(input, spend, async () => {})
    const spent = await fixture.db
      .from('password_confirmations')
      .where('id', confirmationId)
      .firstOrFail()
    assert.equal(Number(spent.consumed_at), verifiedAt)
  })

  test('stage two refuses a different sign-in returned for the same account', async ({
    assert,
  }) => {
    const email = 'matt.murdock@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const other = await fixture.login(email, PW)
    const { authentication } = fixture.kit
    const otherSignInId = await authentication.withCurrent(other, async ({ signInId }) => signInId)
    let stages = 0
    const confirmations = new PasswordConfirmations({
      kit: {
        authentication: {
          withCurrent: (current, run) =>
            authentication.withCurrent(current, (context) =>
              run(++stages === 2 ? { ...context, signInId: otherSignInId } : context)
            ),
        } as typeof authentication,
      },
      db: fixture.db,
      config: defineConfig({ authorization: 'password-only', throttle: false }),
      verifyPassword: async () => true,
      now: () => fixture.clock.now,
    })

    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
    assert.equal(stages, 2)
    assert.lengthOf(
      await fixture.db.from('password_confirmations').where('user_id', input.userId),
      0
    )
  })

  test('the generated migration rejects invalid confirmation timestamps', async ({ assert }) => {
    const email = 'bruce.banner@example.test'
    await fixture.createUser(email, PW)
    const input = await fixture.login(email, PW)
    const confirmations = fixture.makePasswordConfirmations({ throttle: false })
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    const row = () => fixture.db.from('password_confirmations').where('id', confirmationId)
    const issued = await row().firstOrFail()
    const verifiedAt = Number(issued.verified_at)
    for (const [invalid, rule] of [
      [{ expires_at: verifiedAt }, 'expires_at > verified_at'],
      [{ issued_at: verifiedAt - 1 }, 'issued_at >= verified_at'],
      [{ consumed_at: verifiedAt - 1 }, 'consumed_at >= verified_at'],
    ] as const) {
      const error = await row()
        .update(invalid)
        .catch((failure: unknown) => failure)
      if (fixture.db.connection().dialect.name === 'postgres') {
        assert.propertyVal(error, 'code', '23514')
      } else {
        assert.propertyVal(error, 'code', 'SQLITE_CONSTRAINT_CHECK')
        assert.include((error as Error).message, rule)
      }
      assert.deepEqual(await row().firstOrFail(), issued)
    }
  })

  test('issuance stays on the sign-in whose password was checked when the host mutates its input', async ({
    assert,
  }) => {
    const hash = await fixture.app.container.make('hash')
    const owner = await signInTestUser()
    const other = await signInTestUser()
    const input = { ...owner.input }
    const confirmations = fixture.makePasswordConfirmations({
      // A host that refreshes its credential object in place while the hash runs.
      verifyPassword: async (hashed, password) => {
        Object.assign(input, other.input)
        return hash.verify(hashed, password)
      },
    })
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    const row = await fixture.db
      .from('password_confirmations')
      .where('id', confirmationId)
      .firstOrFail()
    assert.equal(String(row.user_id), owner.input.userId)
  })

  test('another sign-in of the same account cannot spend it', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { email, input } = await signInTestUser()
    const other = await fixture.login(email, PW)
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    assert.equal(
      await readCallResult(
        confirmations.withConfirmation(other, { ...request, confirmationId }, async () => {})
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
  })

  test('the window runs from verified_at and is checked at spend', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations({ window: '2m' })
    const { input } = await signInTestUser()
    const { confirmationId: early } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    fixture.clock.now += 2 * 60_000 - 1
    const { confirmationId: late } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    fixture.clock.now += 1
    assert.equal(
      await readCallResult(
        confirmations.withConfirmation(input, { ...request, confirmationId: early }, async () => {})
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
    await confirmations.withConfirmation(
      input,
      { ...request, confirmationId: late },
      async () => {}
    )
  })

  test('a fixed-seed proof sequence refuses reuse and expiry at the exact deadline', async ({
    assert,
  }) => {
    const confirmations = fixture.makePasswordConfirmations({ window: '2m' })
    const { input } = await signInTestUser()
    let seed = 0x5eed
    const issued = await confirmations.confirmPassword(input, { ...request, password: PW })
    const expiresAtProof = await confirmations.confirmPassword(input, { ...request, password: PW })
    const effectsAtStart = await fixture.db.from('effects').count('* as total').firstOrFail()
    const operations = ['spend', 'reuse', 'expire'] as const
    const outcomes: string[] = []

    for (let step = 0; step < 3; step++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const operation = operations[seed % operations.length]
      const proof = operation === 'expire' ? expiresAtProof : issued
      if (operation === 'expire') fixture.clock.now = expiresAtProof.expiresAt
      const result = await readCallResult(
        confirmations.withConfirmation(
          input,
          { ...request, confirmationId: proof.confirmationId },
          async ({ trx }) => {
            await trx.table('effects').insert({ label: `seeded proof step ${step}` })
          }
        )
      )
      outcomes.push(`${operation}:${result}`)
      const effectCount = await fixture.db.from('effects').count('* as total').firstOrFail()
      assert.equal(
        Number(effectCount.total),
        Number(effectsAtStart.total) + 1,
        `step ${step}: effects`
      )
      const row = await fixture.db
        .from('password_confirmations')
        .where('id', proof.confirmationId)
        .firstOrFail()
      if (operation === 'spend') {
        assert.equal(result, 'resolved', `step ${step}: first spend`)
        assert.equal(Number(row.consumed_at), fixture.clock.now, `step ${step}: spent row`)
      } else if (operation === 'reuse') {
        assert.equal(result, 'E_PASSWORD_CONFIRMATION_REQUIRED', `step ${step}: reuse refused`)
        assert.equal(Number(row.consumed_at), issued.expiresAt - 2 * 60_000)
      } else {
        assert.equal(result, 'E_PASSWORD_CONFIRMATION_REQUIRED', `step ${step}: expiry refused`)
        assert.isNull(row.consumed_at, `step ${step}: expired row stays unspent`)
      }
    }

    assert.deepEqual(outcomes, [
      'spend:resolved',
      'reuse:E_PASSWORD_CONFIRMATION_REQUIRED',
      'expire:E_PASSWORD_CONFIRMATION_REQUIRED',
    ])
    assert.lengthOf(await fixture.db.from('effects').where('label', 'seeded proof step 0'), 1)
    assert.lengthOf(await fixture.db.from('effects').where('label', 'seeded proof step 1'), 0)
    assert.lengthOf(await fixture.db.from('effects').where('label', 'seeded proof step 2'), 0)
    const row = await fixture.db
      .from('password_confirmations')
      .where('id', issued.confirmationId)
      .firstOrFail()
    assert.equal(Number(row.consumed_at), issued.expiresAt - 2 * 60_000)
    const expiredRow = await fixture.db
      .from('password_confirmations')
      .where('id', expiresAtProof.confirmationId)
      .firstOrFail()
    assert.isNull(expiredRow.consumed_at)
  })

  test('a stall between the hash and issue past the window issues nothing', async ({ assert }) => {
    let calls = 0
    const confirmations = fixture.makePasswordConfirmations({
      authorize: async () => {
        // The second call runs in stage 2, after the hash.
        if (++calls === 2) fixture.clock.now += 5 * 60_000
        return true
      },
    })
    const { input } = await signInTestUser()
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_STALE'
    )
  })

  test('an Account Kit transaction opened inside withConfirmation rolls the spend back', async ({
    assert,
  }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    const nested = confirmations.withConfirmation(
      input,
      { ...request, confirmationId },
      async () => {
        await fixture.kit.emailPasswordManagement.changePassword({
          actorId: input.userId,
          currentPassword: PW,
          newPassword: PW2,
          keepCurrent: { sessionHandle: input.sessionHandle },
        })
      }
    )
    await assert.rejects(() => nested, /Account kit transactions cannot be nested/)
    // The password did not change, and the refused spend left the confirmation spendable.
    assert.equal(
      await confirmations.withConfirmation(
        input,
        { ...request, confirmationId },
        async () => 'spent'
      ),
      'spent'
    )
  })

  test('a password change during the hash refuses stage 2', async ({ assert }) => {
    const { input } = await signInTestUser()
    const hash = await fixture.app.container.make('hash')
    const confirmations = fixture.makePasswordConfirmations({
      verifyPassword: async (hashed, password) => {
        const ok = await hash.verify(hashed, password)
        await fixture.kit.emailPasswordManagement.changePassword({
          actorId: input.userId,
          currentPassword: PW,
          newPassword: PW2,
          keepCurrent: { sessionHandle: input.sessionHandle },
        })
        return ok
      },
    })
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_ACCOUNT_KIT_INVALID_SESSION'
    )
  })

  test('a password change that keeps the session kills earlier confirmations', async ({
    assert,
  }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    assert.isNull(input.revision)
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    const { revision } = await fixture.kit.emailPasswordManagement.changePassword({
      actorId: input.userId,
      currentPassword: PW,
      newPassword: PW2,
      keepCurrent: { sessionHandle: input.sessionHandle },
    })
    const kept = { ...input, revision }
    // The kept session is valid; the caller passes nothing that could widen the old confirmation.
    await fixture.kit.authentication.current(kept)
    assert.equal(
      await readCallResult(
        confirmations.withConfirmation(kept, { ...request, confirmationId }, async () => {})
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
    const fresh = await confirmations.confirmPassword(kept, { ...request, password: PW2 })
    await confirmations.withConfirmation(
      kept,
      { ...request, confirmationId: fresh.confirmationId },
      async () => {}
    )
  })

  test('sign-out ends the confirmation and deletes its row', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    await fixture.kit.authentication.revokeCredential(makeSessionGuard(), undefined, input)
    assert.equal(
      await readCallResult(
        confirmations.withConfirmation(input, { ...request, confirmationId }, async () => {})
      ),
      'E_ACCOUNT_KIT_INVALID_SESSION'
    )
    assert.isNull(
      await fixture.db.from('password_confirmations').where('id', confirmationId).first()
    )
  })

  test('host authorisation runs at both issuance stages and at spend', async ({ assert }) => {
    const { input } = await signInTestUser()
    let allow = [true, false]
    const stageTwo = fixture.makePasswordConfirmations({
      authorize: async () => allow.shift() ?? false,
    })
    assert.equal(
      await readCallResult(stageTwo.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_FORBIDDEN'
    )
    allow = [false]
    assert.equal(
      await readCallResult(stageTwo.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_FORBIDDEN'
    )
    const { confirmationId } = await fixture
      .makePasswordConfirmations()
      .confirmPassword(input, { ...request, password: PW })
    const atSpend = fixture.makePasswordConfirmations({ authorize: async () => false })
    assert.equal(
      await readCallResult(
        atSpend.withConfirmation(input, { ...request, confirmationId }, async () => {})
      ),
      'E_PASSWORD_CONFIRMATION_FORBIDDEN'
    )
  })

  test('issuance, spend policy and protected writes use frozen canonical requests', async ({
    assert,
  }) => {
    const { input } = await signInTestUser()
    const seen: Readonly<ConfirmationRequest>[] = []
    const reads = { operation: 0, scope: 0, intent: 0 }
    const contents = {
      changes: [{ toUserId: 'u2', adjustment: -0 }],
      [Symbol('metadata')]: 'local only',
    }
    class Transfer {
      get operation() {
        reads.operation++
        return 'transfer-ownership'
      }

      get scope() {
        reads.scope++
        return 'company-1'
      }

      get intent() {
        reads.intent++
        return contents
      }
    }
    const confirmations = fixture.makePasswordConfirmations({
      authorize: async (_context, confirmed) => {
        seen.push(confirmed)
        return true
      },
    })
    const { confirmationId } = await confirmations.confirmPassword(
      input,
      Object.assign(new Transfer(), { password: PW })
    )
    assert.deepEqual(reads, { operation: 1, scope: 1, intent: 1 })
    assert.lengthOf(seen, 2)
    assert.strictEqual(seen[0], seen[1])
    assert.notStrictEqual(seen[0].intent, contents)
    assert.deepEqual(seen[0], {
      operation: 'transfer-ownership',
      scope: 'company-1',
      intent: { changes: [{ toUserId: 'u2', adjustment: 0 }] },
    })
    const projection = seen[0].intent as typeof contents
    for (const value of [seen[0], projection, projection.changes, projection.changes[0]]) {
      assert.isTrue(Object.isFrozen(value))
    }

    await confirmations.withConfirmation(
      input,
      Object.assign(new Transfer(), { confirmationId }),
      async ({ trx }, confirmed) => {
        assert.strictEqual(confirmed, seen[2])
        assert.deepEqual(confirmed, seen[0])
        await trx
          .from('users')
          .where('id', input.userId)
          .update({ email: `${confirmed.scope}@x.test` })
      }
    )
    assert.deepEqual(reads, { operation: 2, scope: 2, intent: 2 })
    const updatedUser = await fixture.db.from('users').where('id', input.userId).firstOrFail()
    assert.equal(updatedUser.email, 'company-1@x.test')

    const { confirmationId: nextConfirmationId } = await confirmations.confirmPassword(input, {
      ...seen[0],
      password: PW,
    })
    await fixture.kit.authentication.withCurrent(input, (context) =>
      confirmations.consume(
        context,
        Object.assign(new Transfer(), { confirmationId: nextConfirmationId })
      )
    )
    assert.deepEqual(reads, { operation: 3, scope: 3, intent: 3 })
    assert.deepEqual(seen[5], seen[0])
    assert.isTrue(Object.isFrozen(seen[5]))
  })

  test('consume works inside a caller-owned withCurrent and refuses a missing confirmation id', async ({
    assert,
  }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    await fixture.kit.authentication.withCurrent(input, (context) =>
      confirmations.consume(context, { ...request, confirmationId })
    )
    assert.equal(
      await readCallResult(
        fixture.kit.authentication.withCurrent(input, (context) =>
          confirmations.consume(context, { ...request, confirmationId: '' })
        )
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
  })

  test('prune removes spent and expired confirmations and keeps live ones', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations()
    await fixture.db.from('password_confirmations').delete()
    const { email, input } = await signInTestUser()
    await confirmations.confirmPassword(input, { ...request, password: PW })
    const spent = await confirmations.confirmPassword(input, { ...request, password: PW })
    await confirmations.withConfirmation(
      input,
      { ...request, confirmationId: spent.confirmationId },
      async () => {}
    )
    fixture.clock.now += 5 * 60_000
    // Issued on another sign-in, so issuance does not clean the first sign-in's rows.
    const live = await confirmations.confirmPassword(await fixture.login(email, PW), {
      ...request,
      password: PW,
    })
    assert.equal(await confirmations.prune(), 2)
    const rows = await fixture.db.from('password_confirmations').select('id')
    const left = rows.map((row) => row.id)
    assert.deepEqual(left, [live.confirmationId])
  })

  test('prune removes a spent confirmation that is still inside its window', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations()
    await fixture.db.from('password_confirmations').delete()
    const { email, input } = await signInTestUser()
    const spent = await confirmations.confirmPassword(input, { ...request, password: PW })
    await confirmations.withConfirmation(
      input,
      { ...request, confirmationId: spent.confirmationId },
      async () => {}
    )
    const live = await confirmations.confirmPassword(await fixture.login(email, PW), {
      ...request,
      password: PW,
    })
    assert.equal(await confirmations.prune(), 1)
    const rows = await fixture.db.from('password_confirmations').select('id')
    assert.deepEqual(
      rows.map((row) => row.id),
      [live.confirmationId]
    )
  })

  test('issuance clears spent and expired confirmations of the same sign-in', async ({
    assert,
  }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    const first = await confirmations.confirmPassword(input, { ...request, password: PW })
    await confirmations.withConfirmation(
      input,
      { ...request, confirmationId: first.confirmationId },
      async () => {}
    )
    const unspent = await confirmations.confirmPassword(input, { ...request, password: PW })
    assert.isNull(
      await fixture.db.from('password_confirmations').where('id', first.confirmationId).first()
    )
    assert.isNotNull(
      await fixture.db.from('password_confirmations').where('id', unspent.confirmationId).first()
    )
    fixture.clock.now += confirmations.windowMs
    await confirmations.confirmPassword(input, { ...request, password: PW })
    assert.isNull(
      await fixture.db.from('password_confirmations').where('id', unspent.confirmationId).first()
    )
  })

  test('an unknown well-formed confirmation id fails exactly like a spent or mismatched one', async ({
    assert,
  }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    // Issued before the spend: a later issuance would delete the spent row, and the comparison
    // below would then be between two missing rows.
    const other = await confirmations.confirmPassword(input, { ...request, password: PW })
    await confirmations.withConfirmation(input, { ...request, confirmationId }, async () => {})
    const failures = await Promise.all(
      [
        { ...request, confirmationId: randomUUID() },
        { ...request, confirmationId },
        { ...request, scope: 'company-2', confirmationId: other.confirmationId },
      ].map((spend) =>
        confirmations
          .withConfirmation(input, spend, async () => {})
          .then(
            () => null,
            (error) => ({ code: error.code, status: error.status, message: error.message })
          )
      )
    )
    const spentRow = await fixture.db
      .from('password_confirmations')
      .where('id', confirmationId)
      .firstOrFail()
    assert.isNotNull(spentRow.consumed_at)
    assert.deepEqual(failures[0], failures[1])
    assert.deepEqual(failures[0], failures[2])
    assert.deepEqual(failures[0], {
      code: 'E_PASSWORD_CONFIRMATION_REQUIRED',
      status: 403,
      message: 'Confirm this action again.',
    })
  })

  test('the spend window runs from verified_at, not issued_at', async ({ assert }) => {
    const windowMs = 5 * 60_000
    let calls = 0
    const confirmations = fixture.makePasswordConfirmations({
      authorize: async () => {
        // Stall stage 2 (second call) for most of the window: issued_at = verified_at + window - 1 s.
        if (++calls === 2) fixture.clock.now += windowMs - 1_000
        return true
      },
    })
    const { input } = await signInTestUser()
    const verifiedAt = fixture.clock.now
    const { confirmationId, expiresAt } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    const row = await fixture.db
      .from('password_confirmations')
      .where('id', confirmationId)
      .firstOrFail()
    assert.equal(Number(row.verified_at), verifiedAt)
    assert.equal(Number(row.issued_at), verifiedAt + windowMs - 1_000)
    assert.equal(expiresAt, verifiedAt + windowMs)
    fixture.clock.now += 2_000
    // 1 s after issue, but past verified_at + window.
    assert.equal(
      await readCallResult(
        fixture
          .makePasswordConfirmations()
          .withConfirmation(input, { ...request, confirmationId }, async () => {})
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
  })

  test('the product callback never runs when the spend fails', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    let ran = 0
    for (const confirmationId of [randomUUID(), '']) {
      assert.equal(
        await readCallResult(
          confirmations.withConfirmation(
            input,
            { ...request, confirmationId },
            async () => void ran++
          )
        ),
        'E_PASSWORD_CONFIRMATION_REQUIRED'
      )
    }
    assert.equal(ran, 0)
  })

  test('a confirmation row bound to another account is refused even on a matching sign-in id', async ({
    assert,
  }) => {
    // Models sign-in id reuse across accounts: the account binding must hold on its own.
    const confirmations = fixture.makePasswordConfirmations()
    const owner = await signInTestUser()
    const intruder = await signInTestUser()
    const { confirmationId } = await confirmations.confirmPassword(owner.input, {
      ...request,
      password: PW,
    })
    const intruderSignIn = await fixture.kit.authentication.withCurrent(
      intruder.input,
      async ({ signInId }) => signInId!
    )
    await fixture.db
      .from('password_confirmations')
      .where('id', confirmationId)
      .update({ account_session_id: intruderSignIn, credential_revision: null })
    assert.equal(
      await readCallResult(
        confirmations.withConfirmation(
          intruder.input,
          { ...request, confirmationId },
          async () => {}
        )
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
  })

  test('host authorisation callback never sees the password', async ({ assert }) => {
    const seen: unknown[] = []
    const confirmations = fixture.makePasswordConfirmations({
      authorize: async (_context, authorisedRequest) => {
        seen.push(authorisedRequest)
        return true
      },
    })
    const { input } = await signInTestUser()
    const { confirmationId } = await confirmations.confirmPassword(input, {
      ...request,
      password: PW,
    })
    await confirmations.withConfirmation(input, { ...request, confirmationId }, async () => {})
    assert.lengthOf(seen, 3)
    for (const authorisedRequest of seen) {
      assert.deepEqual(authorisedRequest, request)
    }
  })

  test('an account with no stored password fails closed', async ({ assert }) => {
    const { input } = await signInTestUser()
    let hashed = 0
    const confirmations = fixture.makePasswordConfirmations({
      readPasswordHash: async () => null,
      verifyPassword: async () => {
        hashed++
        return true
      },
    })
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_DENIED'
    )
    // Fails closed before the hash, whatever the hash service would say.
    assert.equal(hashed, 0)
    // A custom reader is trusted: its null counts as a wrong password.
    const limiterManager = await fixture.app.container.make('limiter.manager')
    const limiter = limiterManager.use({ requests: 5, duration: '1 minute' })
    const failures = await limiter.get(buildThrottleKeys(input.userId).failed)
    assert.equal(failures?.consumed, 1)
  })

  test('the default hash reader refuses a usersTable that does not hold the Kit account', async ({
    assert,
  }) => {
    const { input } = await signInTestUser()
    const hash = await fixture.app.container.make('hash')
    const limiterManager = await fixture.app.container.make('limiter.manager')
    const limiter = limiterManager.use({ requests: 5, duration: '1 minute' })
    const keys = buildThrottleKeys(input.userId)
    const confirmations = fixture.makePasswordConfirmations({ usersTable: 'legacy_users' })
    const readRefusal = async (password: string) => {
      const error = await confirmations.confirmPassword(input, { ...request, password }).then(
        () => undefined,
        (rejection: unknown) => rejection
      )
      assert.instanceOf(error, RuntimeException)
      assert.include(
        (error as RuntimeException).message,
        "usersTable 'legacy_users' does not hold this Account Kit account"
      )
    }
    // A legacy table sharing the account's ID but holding another account.
    await fixture.db.rawQuery(
      'CREATE TABLE legacy_users (id integer PRIMARY KEY, email varchar(255), password varchar(255))'
    )
    try {
      await fixture.db.table('legacy_users').insert({
        id: input.userId,
        email: 'legacy@x.test',
        password: await hash.make('legacy-pass'),
      })
      // The legacy row's password must not confirm this account, and the owner's real password
      // must not be charged as a wrong guess.
      await readRefusal('legacy-pass')
      await readRefusal(PW)

      // The account's own address but no stored hash.
      const { email } = await fixture.db.from('users').where('id', input.userId).firstOrFail()
      await fixture.db
        .from('legacy_users')
        .where('id', input.userId)
        .update({ email, password: null })
      await readRefusal(PW)

      // No row for the account at all.
      await fixture.db.from('legacy_users').where('id', input.userId).delete()
      await readRefusal(PW)

      const issued = await fixture.db.from('password_confirmations').where('user_id', input.userId)
      assert.lengthOf(issued, 0)
      assert.isNull(await limiter.get(keys.attempts))
      assert.isNull(await limiter.get(keys.failed))
    } finally {
      await fixture.db.rawQuery('DROP TABLE legacy_users')
    }
  })

  test('an account the Kit reports as passwordless fails closed despite a stored hash', async ({
    assert,
  }) => {
    const { input } = await signInTestUser()
    const hash = await fixture.app.container.make('hash')
    let hashed = 0
    // A custom users adapter may keep a legacy hash on a social-only account and report
    // hasPassword: false; Account Kit's own sign-in refuses that account.
    const confirmations = new PasswordConfirmations({
      kit: {
        authentication: {
          withCurrent: (current, run) =>
            fixture.kit.authentication.withCurrent(current, (context) =>
              run({ ...context, account: { ...context.account, hasPassword: false } })
            ),
        } as typeof fixture.kit.authentication,
      },
      db: fixture.db,
      config: defineConfig({ authorization: 'password-only', throttle: false }),
      verifyPassword: async (hashedPassword, password) => {
        hashed++
        return hash.verify(hashedPassword, password)
      },
    })
    assert.equal(
      await readCallResult(confirmations.confirmPassword(input, { ...request, password: PW })),
      'E_PASSWORD_CONFIRMATION_DENIED'
    )
    assert.equal(hashed, 0)
  })

  test('null revision: null matches null, null vs non-null does not', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations()
    const { input } = await signInTestUser()
    assert.isNull(input.revision, 'a fresh account has no credential revision')
    const nullBound = await confirmations.confirmPassword(input, { ...request, password: PW })
    const row = await fixture.db
      .from('password_confirmations')
      .where('id', nullBound.confirmationId)
      .firstOrFail()
    assert.isNull(row.credential_revision)
    // null at issue, null live: spendable.
    await confirmations.withConfirmation(
      input,
      { ...request, confirmationId: nullBound.confirmationId },
      async () => {}
    )

    const stale = await confirmations.confirmPassword(input, { ...request, password: PW })
    const { revision } = await fixture.kit.emailPasswordManagement.changePassword({
      actorId: input.userId,
      currentPassword: PW,
      newPassword: PW2,
      keepCurrent: { sessionHandle: input.sessionHandle },
    })
    assert.isNotNull(revision)
    // null at issue, non-null live: dead, even on the kept sign-in.
    assert.equal(
      await readCallResult(
        confirmations.withConfirmation(
          { ...input, revision },
          { ...request, confirmationId: stale.confirmationId },
          async () => {}
        )
      ),
      'E_PASSWORD_CONFIRMATION_REQUIRED'
    )
  })

  test('wrong passwords are throttled per account through the app limiter', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations({
      throttle: { requests: 3, duration: '1 minute', blockDuration: '10 minutes' },
    })
    const { email, input } = await signInTestUser()
    const other = await fixture.login(email, PW)
    for (const who of [input, other, input]) {
      assert.equal(
        await readCallResult(confirmations.confirmPassword(who, { ...request, password: 'nope' })),
        'E_PASSWORD_CONFIRMATION_DENIED'
      )
    }
    const blocked = await confirmations
      .confirmPassword(input, { ...request, password: PW })
      .catch((e) => e)
    assert.equal(blocked.code, 'E_PASSWORD_CONFIRMATION_THROTTLED')
    assert.equal(blocked.status, 429)
    assert.isAbove(blocked.retryAfterSeconds, 0)
    assert.lengthOf(
      await fixture.db.from('password_confirmations').where('user_id', input.userId),
      0
    )
  })

  test('a correct password resets the failed-attempt budget', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations({ throttle: { requests: 3 } })
    const { input } = await signInTestUser()
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 2; i++) {
        assert.equal(
          await readCallResult(
            confirmations.confirmPassword(input, { ...request, password: 'nope' })
          ),
          'E_PASSWORD_CONFIRMATION_DENIED'
        )
      }
      await confirmations.confirmPassword(input, { ...request, password: PW })
    }
  })

  test('throttle: false leaves throttling to the host', async ({ assert }) => {
    const confirmations = fixture.makePasswordConfirmations({ throttle: false })
    const { input } = await signInTestUser()
    for (let i = 0; i < 7; i++) {
      assert.equal(
        await readCallResult(
          confirmations.confirmPassword(input, { ...request, password: 'nope' })
        ),
        'E_PASSWORD_CONFIRMATION_DENIED'
      )
    }
  })

  test('sign-in ids are not reused after the newest row is deleted', async ({ assert }) => {
    const { email } = await signInTestUser()
    const a = await fixture.login(email, PW)
    const [newest] = await fixture.db.from('account_sessions').max('id as id')
    const top = Number(newest.id)
    await fixture.kit.authentication.revokeCredential(makeSessionGuard(), undefined, a)
    const b = await fixture.login(email, PW)
    const id = await fixture.kit.authentication.withCurrent(b, async ({ signInId }) => signInId!)
    assert.isAbove(id, top)
  })
})
