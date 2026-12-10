import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readdir, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { MigrationRunner } from '@adonisjs/lucid/migration'
import { test } from '@japa/runner'
import { bootFixture, readCallResult, testDatabaseClient } from './helpers.ts'
import { PasswordConfirmations } from '../src/password_confirmations.ts'
import { defineConfig } from '../src/define_config.ts'

const password = 'Postgres-test-password-7'
const request = {
  operation: 'transfer-ownership',
  scope: 'company-1',
  intent: { toUserId: 'u2' },
}

const epochColumns = ['verified_at', 'issued_at', 'expires_at', 'consumed_at'] as const
const pg = createRequire(import.meta.url)('pg') as {
  Client: new (config: Record<string, unknown>) => {
    connect(): Promise<void>
    query(sql: string, values: unknown[]): Promise<{ rows: unknown[] }>
    end(): Promise<void>
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs)
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

async function waitForBlockedDeletes(
  db: Awaited<ReturnType<typeof bootFixture>>['db'],
  lockPid: number,
  checkOperationErrors: () => void,
  timeoutMs = 15_000
) {
  const deadline = Date.now() + timeoutMs
  let blocked: { pruning: boolean; issuing: boolean } | undefined
  while (Date.now() < deadline) {
    checkOperationErrors()
    const { rows } = await db.rawQuery(
      `WITH deletes AS (
        SELECT pid,
               query ILIKE '%account_session_id%' AS issuing,
               query ILIKE '%expires_at%<=%' AND query NOT ILIKE '%account_session_id%' AS pruning,
               pg_blocking_pids(pid) AS blockers
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND query ILIKE 'delete%password_confirmations%'
      )
      SELECT
        EXISTS (
          SELECT 1 FROM deletes AS target
          WHERE target.pruning AND (
            ? = ANY(target.blockers)
            OR EXISTS (
              SELECT 1 FROM deletes AS blocker
              WHERE blocker.pid = ANY(target.blockers)
                AND ? = ANY(blocker.blockers)
            )
          )
        ) AS pruning,
        EXISTS (
          SELECT 1 FROM deletes AS target
          WHERE target.issuing AND (
            ? = ANY(target.blockers)
            OR EXISTS (
              SELECT 1 FROM deletes AS blocker
              WHERE blocker.pid = ANY(target.blockers)
                AND ? = ANY(blocker.blockers)
            )
          )
        ) AS issuing`,
      [lockPid, lockPid, lockPid, lockPid]
    )
    blocked = { pruning: rows[0].pruning === true, issuing: rows[0].issuing === true }
    if (blocked.pruning && blocked.issuing) return blocked
    await delay(20)
  }
  const { rows: activeRows } = await db.rawQuery(
    `SELECT pid, query, pg_blocking_pids(pid) AS blockers
     FROM pg_stat_activity
     WHERE datname = current_database() AND state = 'active'
       AND query ILIKE '%password_confirmations%'
       AND (pid = ? OR ? = ANY(pg_blocking_pids(pid)) OR EXISTS (
         SELECT 1 FROM pg_stat_activity AS blocker
         WHERE blocker.pid = ANY(pg_blocking_pids(pid))
           AND ? = ANY(pg_blocking_pids(blocker.pid))
       ))`,
    [lockPid, lockPid, lockPid]
  )
  throw new Error(
    `Timed out waiting for PostgreSQL delete blockers related to backend ${lockPid} (prune=${blocked?.pruning}, issue=${blocked?.issuing}): ${JSON.stringify(activeRows)}`
  )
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
    .whereIn('column_name', ['id', 'account_session_id', ...epochColumns])
    .select('table_name', 'column_name', 'data_type')
  const sessionId = columns.find(
    (column) => column.table_name === 'account_sessions' && column.column_name === 'id'
  )
  const reference = columns.find((column) => column.column_name === 'account_session_id')
  assert.isString(sessionId?.data_type)
  assert.equal(reference?.data_type, sessionId?.data_type)
  assert.deepEqual(
    columns
      .filter((column) => column.table_name === 'password_confirmations')
      .map((column) => [column.column_name, column.data_type])
      .filter(([name]) => epochColumns.includes(name as (typeof epochColumns)[number]))
      .sort(([left], [right]) => String(left).localeCompare(String(right))),
    [...epochColumns]
      .sort((left, right) => left.localeCompare(right))
      .map((column) => [column, 'bigint'])
  )
  const { rows: indexRows } = await db.rawQuery(
    `SELECT index_class.relname AS indexname,
            attribute.attname AS key_column,
            key.ordinality
     FROM pg_catalog.pg_index AS index_info
     JOIN pg_catalog.pg_class AS table_class ON table_class.oid = index_info.indrelid
     JOIN pg_catalog.pg_class AS index_class ON index_class.oid = index_info.indexrelid
     JOIN pg_catalog.pg_namespace AS table_schema ON table_schema.oid = table_class.relnamespace
     JOIN LATERAL unnest(index_info.indkey) WITH ORDINALITY AS key(attnum, ordinality)
       ON key.ordinality <= index_info.indnkeyatts
     JOIN pg_catalog.pg_attribute AS attribute
       ON attribute.attrelid = index_info.indrelid AND attribute.attnum = key.attnum
     WHERE table_schema.nspname = current_schema()
       AND table_class.relname = 'password_confirmations'
     ORDER BY index_class.relname, key.ordinality`
  )
  const indexes = indexRows as Array<{ indexname: string; key_column: string }>
  const expectedIndexes = {
    password_confirmations_user_id_idx: ['user_id'],
    password_confirmations_account_session_id_idx: ['account_session_id'],
    password_confirmations_expires_at_idx: ['expires_at'],
    password_confirmations_consumed_at_idx: ['consumed_at'],
  }
  for (const [indexname, keyColumns] of Object.entries(expectedIndexes)) {
    assert.deepEqual(
      indexes.filter((index) => index.indexname === indexname).map((index) => index.key_column),
      keyColumns
    )
  }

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

test('fixture acquisition removes its PostgreSQL schema and temporary app root after migration failure', async ({
  assert,
}) => {
  let root = ''
  let migrationError: unknown
  try {
    await bootFixture({
      prepareMigrations: async (appRoot) => {
        root = appRoot
        await writeFile(
          join(appRoot, 'database/migrations/9999999999999_fail_fixture.ts'),
          `import { BaseSchema } from '@adonisjs/lucid/schema'
export default class extends BaseSchema {
  async up() { throw new Error('injected fixture migration failure') }
}`
        )
      },
    })
  } catch (error) {
    migrationError = error
  }
  const migrationErrors: unknown[] = [migrationError]
  const migrationMessages: string[] = []
  while (migrationErrors.length) {
    const error = migrationErrors.pop()
    if (error instanceof Error) {
      migrationMessages.push(error.message)
      if (error.cause) migrationErrors.push(error.cause)
      if (error instanceof AggregateError) migrationErrors.push(...error.errors)
    } else if (error !== undefined) {
      migrationMessages.push(String(error))
    }
  }
  assert.include(migrationMessages.join('\n'), 'injected fixture migration failure')
  assert.isNotEmpty(root)
  const schema = 'test_' + createHash('sha256').update(root).digest('hex').slice(0, 32)
  const client = new pg.Client({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER ?? 'package_test',
    password: process.env.DB_PASSWORD ?? 'package_test',
    database: process.env.DB_DATABASE ?? 'package_test',
  })
  await client.connect()
  try {
    const result = await client.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [schema])
    assert.lengthOf(result.rows, 0)
  } finally {
    await client.end()
  }
  await readdir(root).then(
    () => {
      throw new Error('Temporary fixture root remains after failed acquisition.')
    },
    (error: NodeJS.ErrnoException) => {
      assert.equal(error.code, 'ENOENT')
    }
  )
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
      withTimeout(
        firstInside.promise,
        15_000,
        'Timed out waiting for the first spend to hold the account lock'
      ),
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
    const deadline = Date.now() + 15_000
    let blocked = false
    while (!blocked && Date.now() < deadline) {
      // Account Kit locks the user row before calling the confirmation UPDATE.
      const { rows } = await db.rawQuery(
        `SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database()
          AND pid <> ?
          AND query ILIKE '%users%for update%'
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
  let prune: ReturnType<typeof service.prune> | undefined
  let issue: ReturnType<typeof service.confirmPassword> | undefined
  let operationError: unknown
  let hasOperationError = false
  try {
    const { rows: lockRows } = await lock.rawQuery('SELECT pg_backend_pid() AS pid')
    const lockPid = Number(lockRows[0].pid)
    assert.isAbove(lockPid, 0)
    await lock
      .from('password_confirmations')
      .where('id', expired.confirmationId)
      .forUpdate()
      .firstOrFail()
    prune = service.prune()
    void prune.catch((error) => {
      operationError = error
      hasOperationError = true
    })
    issue = service.confirmPassword(input, command)
    void issue.catch((error) => {
      operationError = error
      hasOperationError = true
    })
    const blocked = await waitForBlockedDeletes(db, lockPid, () => {
      if (hasOperationError) throw operationError
    })
    assert.deepEqual(blocked, { pruning: true, issuing: true })
    await lock.commit()
  } finally {
    if (!lock.isCompleted) await lock.rollback()
    await Promise.allSettled([prune, issue])
  }

  const removed = await prune
  const fresh = await issue
  assert.include([0, 1], removed)
  if (!fresh) throw new Error('Issuance did not return a confirmation.')
  assert.isString(fresh.confirmationId)
  assert.deepEqual(await db.from('password_confirmations').select('id'), [
    { id: fresh.confirmationId },
  ])
  await service.withConfirmation(
    input,
    { ...request, confirmationId: fresh.confirmationId },
    async () => {}
  )
  assert.strictEqual(await service.prune(), 1)
  assert.lengthOf(await db.from('password_confirmations'), 0)
})
  .skip(testDatabaseClient !== 'pg')
  .timeout(30_000)

test('PostgreSQL rejects NUL request text before verification or SQL binding', async ({
  assert,
  cleanup,
}) => {
  const fixture = await bootFixture()
  cleanup(() => fixture.close())
  const email = 'postgres-nul@example.test'
  await fixture.createUser(email, password)
  const input = await fixture.login(email, password)
  let verifications = 0
  const dependencies = {
    kit: fixture.kit,
    db: fixture.db,
    limiter: await fixture.app.container.make('limiter.manager'),
    verifyPassword: async () => {
      verifications++
      return true
    },
  }
  const service = new PasswordConfirmations({
    ...dependencies,
    config: defineConfig({ authorization: 'password-only' }),
  })
  for (const invalid of [
    { ...request, operation: 'invalid\0operation' },
    { ...request, scope: 'invalid\0scope' },
  ]) {
    assert.equal(
      await readCallResult(service.confirmPassword(input, { ...invalid, password })),
      'E_PASSWORD_CONFIRMATION_INVALID_REQUEST'
    )
  }
  assert.equal(verifications, 0)
  assert.throws(
    () =>
      new PasswordConfirmations({
        ...dependencies,
        config: defineConfig({ table: 'c'.repeat(64), authorization: 'password-only' }),
      }),
    /at most 63 bytes on PostgreSQL/
  )
  assert.equal(
    await readCallResult(
      service.withConfirmation(input, { ...request, confirmationId: 'invalid\0id' }, async () => {})
    ),
    'E_PASSWORD_CONFIRMATION_REQUIRED'
  )
})
  .skip(testDatabaseClient !== 'pg')
  .timeout(30_000)

test('PostgreSQL contention diagnostics omit unrelated session SQL', async ({
  assert,
  cleanup,
}) => {
  const fixture = await bootFixture()
  cleanup(() => fixture.close())
  const { rows } = await fixture.db.rawQuery('SELECT pg_backend_pid() AS pid')
  const lockPid = Number(rows[0].pid)
  const unrelated = new pg.Client({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER ?? 'package_test',
    password: process.env.DB_PASSWORD ?? 'package_test',
    database: process.env.DB_DATABASE ?? 'package_test',
  })
  await unrelated.connect()
  const query = unrelated
    .query('SELECT pg_sleep(0.5) /* password_confirmations private-session-literal */', [])
    .catch((error: unknown) => error)
  try {
    await delay(20)
    const error = await waitForBlockedDeletes(fixture.db, lockPid, () => {}, 100).then(
      () => undefined,
      (reason: unknown) => reason
    )
    assert.instanceOf(error, Error)
    assert.notInclude((error as Error).message, 'private-session-literal')
  } finally {
    await query
    await unrelated.end()
  }
})
  .skip(testDatabaseClient !== 'pg')
  .timeout(30_000)
