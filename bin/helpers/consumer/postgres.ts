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

type PostgresClient = {
  connect(): Promise<void>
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
  }) => PostgresClient
}

function createPostgresClient(environment: NodeJS.ProcessEnv) {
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
      port: environment.DB_PORT ? Number(environment.DB_PORT) : undefined,
      user: environment.DB_USER,
      password: environment.DB_PASSWORD,
      database: environment.DB_DATABASE,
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

/** Run one consumer against an empty, disposable PostgreSQL schema. */
export async function withPostgresSchema<T>(
  environment: NodeJS.ProcessEnv,
  action: (
    environment: NodeJS.ProcessEnv,
    schema: string | undefined,
    client: PostgresClient | undefined
  ) => Promise<T>
): Promise<T> {
  if (environment.DB_CLIENT !== 'pg') return action(environment, undefined, undefined)

  const schema = `confirm_action_consumer_${randomUUID().replaceAll('-', '')}`
  const client = createPostgresClient(environment)
  await client.connect()
  let created = false
  let result!: T
  let failure
  try {
    const { rows } = await client.query('SHOW server_version_num')
    const major = Math.floor(Number(rows[0].server_version_num) / 10_000)
    assert.equal(major, 16, `The PostgreSQL consumer gate needs PostgreSQL 16; found ${major}`)
    await client.query(`CREATE SCHEMA "${schema}"`)
    created = true
    console.log(`Created isolated PostgreSQL schema: ${schema}`)
    result = await action(
      { ...environment, PGOPTIONS: `-c search_path=${schema}`, DB_SCHEMA: schema },
      schema,
      client
    )
  } catch (error) {
    failure = error
  }

  try {
    if (created) {
      await client.query(`DROP SCHEMA "${schema}" CASCADE`)
      console.log(`Removed isolated PostgreSQL schema: ${schema}`)
    }
  } catch (error) {
    failure = combineFailure(failure, error)
  }
  try {
    await client.end()
  } catch (error) {
    failure = combineFailure(failure, error)
  }
  if (failure) throw failure
  return result
}

/** Confirm the consumer migrations created the package and Account Kit tables in this schema. */
export async function verifyPostgresMigration(client: PostgresClient, schema: string) {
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
