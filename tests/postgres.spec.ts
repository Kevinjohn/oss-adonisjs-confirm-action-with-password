import { setTimeout as delay } from 'node:timers/promises'
import { MigrationRunner } from '@adonisjs/lucid/migration'
import { test } from '@japa/runner'
import { bootFixture, readCallResult, testDatabaseClient } from './helpers.ts'

const password = 'Postgres-test-password-7'
const request = {
  operation: 'transfer-ownership',
  scope: 'company-1',
  intent: { toUserId: 'u2' },
}

test('PostgreSQL migrates the confirmation table and enforces its session cascade and bigint timestamps', async ({
  assert,
  cleanup,
}) => {
  const fixture = await bootFixture()
  cleanup(() => fixture.close())
  const { app, db, clock } = fixture
  const email = 'postgres-schema@example.test'
  await fixture.createUser(email, password)
  const input = await fixture.login(email, password)
  const service = fixture.makePasswordConfirmations()
  const { confirmationId, expiresAt } = await service.confirmPassword(input, {
    ...request,
    password,
  })
  const rows = () => db.from('password_confirmations').where('id', confirmationId)
  const issued = await rows().firstOrFail()
  assert.strictEqual(issued.verified_at, String(clock.now))
  assert.strictEqual(issued.issued_at, String(clock.now))
  assert.strictEqual(issued.expires_at, String(expiresAt))
  assert.isNull(issued.consumed_at)

  const columns = await db
    .from('information_schema.columns')
    .whereRaw('table_schema = current_schema()')
    .whereIn('table_name', ['account_sessions', 'password_confirmations'])
    .whereIn('column_name', ['id', 'account_session_id'])
    .select('table_name', 'column_name', 'data_type')
  const sessionId = columns.find(
    (column) => column.table_name === 'account_sessions' && column.column_name === 'id'
  )
  const reference = columns.find((column) => column.column_name === 'account_session_id')
  assert.isString(sessionId?.data_type)
  assert.equal(reference?.data_type, sessionId?.data_type)
  const indexes = await db
    .from('pg_indexes')
    .whereRaw('schemaname = current_schema()')
    .where('tablename', 'password_confirmations')
    .select('indexname')
  assert.includeMembers(
    indexes.map((index) => index.indexname),
    ['user_id', 'account_session_id', 'expires_at', 'consumed_at'].map(
      (column) => `password_confirmations_${column}_index`
    )
  )

  clock.now++
  await service.withConfirmation(input, { ...request, confirmationId }, async () => {})
  const spent = await rows().firstOrFail()
  assert.strictEqual(spent.consumed_at, String(clock.now))
  assert.equal(await db.from('account_sessions').where('id', issued.account_session_id).delete(), 1)
  assert.isNull(await rows().first())
  assert.equal(await service.prune(), 0)

  const rollback = new MigrationRunner(db, app, { direction: 'down', dryRun: false, step: 1 })
  await rollback.run()
  if (rollback.error) throw rollback.error
  assert.isFalse(await db.connection().schema.hasTable('password_confirmations'))
  assert.isTrue(await db.connection().schema.hasTable('account_sessions'))
  const migrate = new MigrationRunner(db, app, { direction: 'up', dryRun: false })
  await migrate.run()
  if (migrate.error) throw migrate.error
  assert.isTrue(await db.connection().schema.hasTable('password_confirmations'))
})
  .skip(testDatabaseClient !== 'pg')
  .timeout(30_000)

test('PostgreSQL commits exactly one of two overlapping protected spends', async ({
  assert,
  cleanup,
}) => {
  const fixture = await bootFixture()
  cleanup(() => fixture.close())
  const { db } = fixture
  const email = 'postgres-spend@example.test'
  await fixture.createUser(email, password)
  const input = await fixture.login(email, password)
  const service = fixture.makePasswordConfirmations()
  const { confirmationId } = await service.confirmPassword(input, { ...request, password })
  const spend = { ...request, confirmationId }
  const firstInside = Promise.withResolvers<number>()
  const release = Promise.withResolvers<void>()
  const client = db.connection().getWriteClient()
  let contenderUpdated = false
  const observeQuery = ({ sql }: { sql: string }) => {
    if (sql.startsWith('update "password_confirmations"')) contenderUpdated = true
  }

  const first = readCallResult(
    service.withConfirmation(input, spend, async ({ trx }) => {
      await trx.table('effects').insert({ label: 'first' })
      const { rows } = await trx.rawQuery('SELECT pg_backend_pid() AS pid')
      firstInside.resolve(Number(rows[0].pid))
      await release.promise
    })
  )
  let second: Promise<string> | undefined
  try {
    const firstPid = await Promise.race([
      firstInside.promise,
      first.then((code) => {
        throw new Error(`First spend completed before holding the account lock: ${code}`)
      }),
    ])
    client.on('query', observeQuery)
    second = readCallResult(
      service.withConfirmation(input, spend, async ({ trx }) => {
        await trx.table('effects').insert({ label: 'second' })
      })
    )
    const deadline = Date.now() + 3_000
    let blocked = false
    while (!blocked && Date.now() < deadline) {
      // Account Kit locks the user row before calling the confirmation UPDATE.
      const { rows } = await db.rawQuery(
        `SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database()
          AND pid <> ?
          AND query LIKE 'select "id" from "users"%for update%'
          AND ? = ANY(pg_blocking_pids(pid))
        ) AS blocked`,
        [firstPid, firstPid]
      )
      blocked = rows[0].blocked === true
      if (!blocked) await delay(20)
    }
    assert.isTrue(blocked, 'the second spend is waiting for the first account transaction')
    assert.isFalse(contenderUpdated, 'the contender has not reached the confirmation update')
  } finally {
    release.resolve()
    await Promise.allSettled([first, second])
    client.off('query', observeQuery)
  }
  assert.equal(await first, 'resolved')
  assert.equal(await second, 'E_PASSWORD_CONFIRMATION_REQUIRED')
  assert.isTrue(contenderUpdated, 'the contender attempted the confirmation update after release')
  assert.deepEqual(await db.from('effects').select('label'), [{ label: 'first' }])
})
  .skip(testDatabaseClient !== 'pg')
  .timeout(30_000)

test('PostgreSQL issuance and prune can contend for an expired confirmation', async ({
  assert,
  cleanup,
}) => {
  const fixture = await bootFixture()
  cleanup(() => fixture.close())
  const { db, clock } = fixture
  const email = 'postgres-prune@example.test'
  await fixture.createUser(email, password)
  const input = await fixture.login(email, password)
  const service = fixture.makePasswordConfirmations()
  const command = { ...request, password }
  const expired = await service.confirmPassword(input, command)
  clock.now = expired.expiresAt

  const lock = await db.transaction()
  const client = db.connection().getWriteClient()
  const pruning = Promise.withResolvers<string>()
  const issuing = Promise.withResolvers<string>()
  const observeDelete = ({ sql }: { sql: string }) => {
    if (!sql.startsWith('delete from "password_confirmations"')) return
    if (sql.includes('"account_session_id"')) issuing.resolve('issuing')
    else if (sql.includes('"expires_at" <=')) pruning.resolve('pruning')
  }
  let prune: ReturnType<typeof service.prune> | undefined
  let issue: ReturnType<typeof service.confirmPassword> | undefined
  try {
    await lock
      .from('password_confirmations')
      .where('id', expired.confirmationId)
      .forUpdate()
      .firstOrFail()
    client.on('query', observeDelete)
    prune = service.prune()
    issue = service.confirmPassword(input, command)
    assert.deepEqual(
      await Promise.race([Promise.all([pruning.promise, issuing.promise]), prune, issue]),
      ['pruning', 'issuing']
    )
    await lock.commit()
  } finally {
    client.off('query', observeDelete)
    if (!lock.isCompleted) await lock.rollback()
    await Promise.allSettled([prune, issue])
  }

  const removed = await prune
  const fresh = await issue
  assert.include([0, 1], removed)
  assert.isString(fresh?.confirmationId)
  assert.deepEqual(await db.from('password_confirmations').select('id'), [
    { id: fresh!.confirmationId },
  ])
  await service.withConfirmation(
    input,
    { ...request, confirmationId: fresh!.confirmationId },
    async () => {}
  )
  assert.strictEqual(await service.prune(), 1)
  assert.lengthOf(await db.from('password_confirmations'), 0)
})
  .skip(testDatabaseClient !== 'pg')
  .timeout(30_000)
