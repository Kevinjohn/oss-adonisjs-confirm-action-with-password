/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { Socket } from 'node:net'
import { readPostgresPort } from './settings.ts'

type PostgresClient = {
  connect(): Promise<void>
  on(event: 'error', listener: (error: Error) => void): void
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, string>[] }>
  end(): Promise<void>
}

const pg = createRequire(import.meta.url)('pg') as {
  Client: new (options: {
    host?: string
    port?: number
    user?: string
    password?: string
    database?: string
    connectionTimeoutMillis: number
    statement_timeout: number
    query_timeout: number
    stream: Socket
  }) => PostgresClient
}

function createPostgresClient(environment: NodeJS.ProcessEnv, stream: Socket) {
  assert.ok(environment.DB_DATABASE, 'DB_DATABASE is required for the PostgreSQL consumer gate')
  const managed = environment.CONSUMER_PG_EXTERNAL !== '1'
  const inherited = new Map<string, string | undefined>()
  if (managed) {
    for (const name of Object.keys(process.env)) {
      if (name.startsWith('PG')) {
        inherited.set(name, process.env[name])
        delete process.env[name]
      }
    }
  }
  try {
    return new pg.Client({
      host: environment.DB_HOST,
      port: readPostgresPort(environment.DB_PORT),
      user: environment.DB_USER,
      password: environment.DB_PASSWORD,
      database: environment.DB_DATABASE,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 10_000,
      query_timeout: 12_000,
      stream,
      ...(managed ? { ssl: false, options: '' } : {}),
    })
  } finally {
    for (const [name, value] of inherited) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

function combineFailure(previous: unknown, next: unknown) {
  return previous
    ? new AggregateError([previous, next], 'PostgreSQL consumer cleanup failed')
    : next
}

async function closePostgresClient(client: PostgresClient, stream: Socket) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('PostgreSQL connection close exceeded its deadline')),
      5_000
    )
  })
  try {
    await Promise.race([client.end(), deadline])
  } finally {
    clearTimeout(timer)
    stream.destroy()
  }
}

async function withPostgresClient<T>(
  environment: NodeJS.ProcessEnv,
  action: (client: PostgresClient) => Promise<T>
) {
  const stream = new Socket()
  const client = createPostgresClient(environment, stream)
  let connectionFailure: Error | undefined
  client.on('error', (error) => {
    connectionFailure = error
  })
  let result!: T
  let failure: unknown
  try {
    await client.connect()
    result = await action(client)
    if (connectionFailure) throw connectionFailure
  } catch (error) {
    failure = error
  }
  try {
    await closePostgresClient(client, stream)
  } catch (error) {
    failure = combineFailure(failure, error)
  }
  if (failure) throw failure
  return result
}

/** Run one consumer against an empty, disposable PostgreSQL schema. */
export async function withPostgresSchema<T>(
  environment: NodeJS.ProcessEnv,
  action: (environment: NodeJS.ProcessEnv) => Promise<T>
): Promise<T> {
  if (environment.DB_CLIENT !== 'pg') return action(environment)

  const schema = `confirm_action_consumer_${randomUUID().replaceAll('-', '')}`
  const owner = randomUUID()
  let creationAttempted = false
  let result!: T
  let failure: unknown
  try {
    await withPostgresClient(environment, async (client) => {
      const { rows } = await client.query('SHOW server_version_num')
      const major = Math.floor(Number(rows[0].server_version_num) / 10_000)
      assert.equal(major, 16, `The PostgreSQL consumer gate needs PostgreSQL 16; found ${major}`)
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [schema])
      creationAttempted = true
      // The ownership marker commits with CREATE, even if the acknowledgement is lost.
      await client.query(`CREATE SCHEMA "${schema}"; COMMENT ON SCHEMA "${schema}" IS '${owner}'`)
    })
    console.log(`Created isolated PostgreSQL schema: ${schema}`)
    result = await action({
      ...environment,
      PGOPTIONS: `-c search_path=${schema}`,
      DB_SCHEMA: schema,
    })
    await withPostgresClient(environment, (client) => verifyPostgresMigration(client, schema))
  } catch (error) {
    failure = error
  }

  try {
    if (creationAttempted) {
      await withPostgresClient(environment, async (client) => {
        // The creation session must release its lock before absence can establish cleanup.
        await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [schema])
        const { rows } = await client.query(
          "SELECT obj_description(oid, 'pg_namespace') AS owner FROM pg_namespace WHERE nspname = $1",
          [schema]
        )
        if (rows[0]?.owner !== owner) return
        await client.query(`DROP SCHEMA "${schema}" CASCADE`)
        console.log(`Removed isolated PostgreSQL schema: ${schema}`)
      })
    }
  } catch (error) {
    failure = combineFailure(failure, error)
  }
  if (failure) throw failure
  return result
}

/** Confirm the consumer migrations created the package and Account Kit tables in this schema. */
async function verifyPostgresMigration(client: PostgresClient, schema: string) {
  const { rows } = await client.query(
    'SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY tablename',
    [schema]
  )
  assert.ok(
    rows.some(({ tablename }) => tablename === 'password_confirmations'),
    `Consumer migration did not create password_confirmations in isolated PostgreSQL schema ${schema}`
  )
  assert.ok(
    rows.some(({ tablename }) => tablename === 'account_sessions'),
    `Account Kit migration did not create account_sessions in isolated PostgreSQL schema ${schema}`
  )
}
