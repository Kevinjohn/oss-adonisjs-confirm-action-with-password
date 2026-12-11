/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ListLoader } from '@adonisjs/core/ace'
import Configure from '@adonisjs/core/commands/configure'
import { IgnitorFactory } from '@adonisjs/core/factories'
import type { ApplicationService } from '@adonisjs/core/types'
import type { Database } from '@adonisjs/lucid/database'
import { AccountKit, defineConfig as defineKitConfig } from '@kevinjohn/adonisjs-account-kit'
import { createSqlUsersAdapter } from '@kevinjohn/adonisjs-account-kit/adapters/sql'
import { captureNotifications } from '@kevinjohn/adonisjs-account-kit/testing/notifications'
import { defineConfig as defineLimiterConfig, stores } from '@adonisjs/limiter'
import { PasswordConfirmations } from '../src/password_confirmations.ts'
import { defineConfig } from '../src/define_config.ts'
import type {
  PasswordConfirmationsConfig,
  ResolvedPasswordConfirmationsConfig,
} from '../src/types.ts'

const packageRoot = new URL('../', import.meta.url)
const self = '@kevinjohn/adonisjs-confirm-action-with-password'

/** Identifies the database driver selected for this test run. */
export const testDatabaseClient = process.env.DB_CLIENT ?? 'better-sqlite3'

/** Resolves this package's own specifiers to source, everything else normally. */
const importFixtureModule = (specifier: string) => {
  if (specifier === self) return import(new URL('index.ts', packageRoot).href)
  if (specifier.startsWith(`${self}/`)) {
    const path = specifier.slice(self.length + 1)
    const file = path === 'password_confirmations_provider' ? `providers/${path}.ts` : `${path}.ts`
    return import(new URL(file, packageRoot).href)
  }
  return import(specifier)
}

const usersMigration = `import { BaseSchema } from '@adonisjs/lucid/schema'
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('users', (table) => {
      table.increments('id')
      table.string('email', 254).notNullable().unique()
      table.string('password').notNullable()
      // Host restriction state for Account Kit's changeRestriction and canAccess.
      table.boolean('restricted').notNullable().defaultTo(false)
    })
    // Account Kit's access-token table, for the token-strategy fixture.
    this.schema.createTable('auth_access_tokens', (table) => {
      table.increments('id')
      table.integer('tokenable_id').notNullable()
      table.string('type').notNullable()
    })
    // Stand-in for the protected product write.
    this.schema.createTable('effects', (table) => {
      table.increments('id')
      table.string('label').notNullable()
    })
  }
}
`

/** A fresh AdonisJS app root with a users migration, then both packages' `node ace configure`. */
export async function prepareConfiguredAppRoot(hostProfile = false, scratchRoot?: string) {
  const ownsRoot = scratchRoot === undefined
  const root =
    scratchRoot ?? (await mkdtemp(join(tmpdir(), 'adonisjs-confirm-action-with-password-')))
  try {
    await mkdir(root, { recursive: true })
    await writeFile(
      join(root, 'package.json'),
      '{"type":"module","devDependencies":{"@adonisjs/assembler":"8.6.0"}}'
    )
    await writeFile(join(root, 'tsconfig.json'), '{}')
    await writeFile(
      join(root, 'adonisrc.ts'),
      `import { defineConfig } from '@adonisjs/core/app'\nexport default defineConfig({ providers: [], commands: [] })\n`
    )
    await mkdir(join(root, 'database/migrations'), { recursive: true })
    await mkdir(join(root, 'start'))
    await writeFile(
      join(root, 'start/kernel.ts'),
      `import server from '@adonisjs/core/services/server'\nserver.use([() => import('@adonisjs/core/bodyparser_middleware')])\n`
    )
    await writeFile(
      join(root, 'start/env.ts'),
      `import { Env } from '@adonisjs/core/env'\nexport default await Env.create(new URL('../', import.meta.url), {})\n`
    )
    await writeFile(
      join(root, 'database/migrations/0000000000000_create_users_table.ts'),
      hostProfile
        ? usersMigration.replace("table.increments('id')", "table.string('id').primary()")
        : usersMigration
    )
    await symlink(fileURLToPath(new URL('node_modules', packageRoot)), join(root, 'node_modules'))

    const ignitor = new IgnitorFactory()
      .withCoreProviders()
      .withCoreConfig()
      .merge({
        rcFileContents: { providers: [], commands: [async () => new ListLoader([Configure])] },
      })
      .create(pathToFileURL(`${root}/`), { importer: importFixtureModule })
    const idFlags = hostProfile ? ['--user-id-type=string'] : []
    await ignitor.ace().handle(['configure', '@kevinjohn/adonisjs-account-kit', ...idFlags])
    await ignitor.ace().handle(['configure', self, ...idFlags])
    if (hostProfile) {
      const migrations = join(root, 'database/migrations')
      await writeFile(
        join(migrations, '0000000000001_create_host_tables.ts'),
        `import { BaseSchema } from '@adonisjs/lucid/schema'
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('accounts', (table) => { table.string('id').primary() })
    this.schema.createTable('rate_limits', (table) => {
      table.string('key', 255).notNullable().primary()
      table.integer('points', 9).notNullable().defaultTo(0)
      table.bigint('expire').unsigned()
    })
  }
}`
      )
      const files = await readdir(migrations)
      const confirmationFile = files.find((file) =>
        file.endsWith('_create_password_confirmations_table.ts')
      )!
      const confirmationPath = join(migrations, confirmationFile)
      const migration = await readFile(confirmationPath, 'utf8')
      await writeFile(
        confirmationPath,
        migration.replace(
          "table.string('scope', 255).notNullable()",
          "table.string('scope', 255).notNullable().references('id').inTable('accounts').onDelete('CASCADE')"
        )
      )
    }
    return { root, ignitor, importFixtureModule }
  } catch (error) {
    if (ownsRoot) {
      try {
        await rm(root, { recursive: true, force: true })
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'App root preparation and cleanup failed', {
          cause: error,
        })
      }
    }
    throw error
  }
}

/** Configures the direct service in tests, defaulting to password-only without an inline policy. */
export function configureDirectService(
  options: PasswordConfirmationsConfig = {}
): ResolvedPasswordConfirmationsConfig {
  const config = defineConfig({
    authorization: options.authorize ? 'required' : 'password-only',
    ...options,
  })
  if (config.authorization === 'password-only' || config.authorize !== undefined) return config
  throw new Error('Tests constructing the service directly must supply a required policy')
}

/** The three limiter keys the package derives for an account. */
export function buildThrottleKeys(userId: string | number) {
  const attempts = `password_confirmations:${createHash('sha256').update(String(userId)).digest('hex')}`
  return { attempts, failed: `${attempts}:failed`, blocked: `${attempts}:blocked` }
}

/** 'resolved', the rejection's error code, or its string representation. */
export const readCallResult = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error) => (error.code as string) ?? String(error)
  )

/** A guard port standing in for the session guard: `establish` returns what a cookie session holds. */
export function makeSessionGuard() {
  return {
    strategy: 'session' as const,
    name: 'web',
    async establish(userId: string | number, revision: string | null, handle?: string) {
      return { userId: String(userId), revision, sessionHandle: handle! }
    },
    async terminate() {},
  }
}

export interface Fixture {
  app: ApplicationService
  db: Database
  kit: AccountKit
  root: string
  /** Builds a `PasswordConfirmations` on the booted app with a movable clock. */
  makePasswordConfirmations(config?: PasswordConfirmationsConfig): PasswordConfirmations
  clock: { now: number }
  /** Account Kit notifications captured in place of mail: read tokens with `tokenFor`. */
  mail: ReturnType<typeof captureNotifications>
  /** Raw tokens Account Kit passed to the `urls` callbacks, oldest first. */
  urlTokens: readonly string[]
  createUser(email: string, password: string): Promise<number | string>
  login(
    email: string,
    password: string
  ): Promise<{ userId: string; revision: string | null; sessionHandle: string }>
  close(): Promise<void>
}

type FixtureResources = {
  app?: ApplicationService
  db?: Database
  root?: string
  ownedSchema?: string
}

async function cleanupFixtureResources(
  resources: FixtureResources,
  removeRoot: boolean
): Promise<void> {
  const errors: unknown[] = []
  if (resources.ownedSchema && resources.db) {
    try {
      await resources.db.rawQuery('DROP SCHEMA IF EXISTS ?? CASCADE', [resources.ownedSchema])
    } catch (error) {
      errors.push(error)
    }
  }
  if (resources.app) {
    try {
      await resources.app.terminate()
    } catch (error) {
      errors.push(error)
    }
  }
  if (removeRoot && resources.root) {
    try {
      await rm(resources.root, { recursive: true, force: true })
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length) {
    throw new AggregateError(errors, 'Fixture resource cleanup failed', { cause: errors[0] })
  }
}

/** Boots a real AdonisJS app with Lucid, the limiter, Account Kit 0.17.4 and this package. */
export async function bootFixture(
  options: {
    strategy?: 'session' | 'access_tokens'
    hostProfile?: boolean
    sharedRoot?: string
    reuseDatabase?: boolean
    maxConnections?: number
    prepareMigrations?: (root: string) => Promise<void>
  } = {}
): Promise<Fixture> {
  if (testDatabaseClient !== 'pg' && testDatabaseClient !== 'better-sqlite3') {
    throw new Error(`Unsupported test database client: ${testDatabaseClient}`)
  }
  const resources: FixtureResources = {}
  const ownsRoot = !options.sharedRoot
  try {
    const tokens = options.strategy === 'access_tokens'
    const { root } = options.sharedRoot
      ? { root: options.sharedRoot }
      : await prepareConfiguredAppRoot(options.hostProfile)
    resources.root = root
    const schema =
      testDatabaseClient === 'pg'
        ? 'test_' + createHash('sha256').update(root).digest('hex').slice(0, 32)
        : undefined
    await options.prepareMigrations?.(root)
    const mail = captureNotifications()
    const urlTokens: string[] = []
    const anyUrl = new Proxy(
      {},
      {
        get: () => (token: string) => {
          urlTokens.push(token)
          return `http://localhost/${token}`
        },
      }
    )
    const ignitor = new IgnitorFactory()
      .withCoreProviders()
      .withCoreConfig()
      .merge({
        rcFileContents: {
          providers: [
            () => import('@adonisjs/lucid/database_provider'),
            () => import('@adonisjs/limiter/limiter_provider'),
            () => import('@kevinjohn/adonisjs-account-kit/account_kit_provider'),
            () => importFixtureModule(`${self}/password_confirmations_provider`),
          ],
        },
        config: {
          database: {
            connection: 'test',
            connections: {
              test: schema
                ? {
                    client: 'pg',
                    connection: {
                      host: process.env.DB_HOST ?? '127.0.0.1',
                      port: Number(process.env.DB_PORT ?? 5432),
                      user: process.env.DB_USER ?? 'package_test',
                      password: process.env.DB_PASSWORD ?? 'package_test',
                      database: process.env.DB_DATABASE ?? 'package_test',
                    },
                    searchPath: [schema],
                    pool: { min: 0, max: options.maxConnections ?? (options.hostProfile ? 1 : 10) },
                    migrations: { paths: ['database/migrations'] },
                  }
                : {
                    client: 'better-sqlite3',
                    connection: { filename: join(root, 'db.sqlite3') },
                    useNullAsDefault: true,
                    ...(options.hostProfile
                      ? {
                          pool: {
                            min: 1,
                            max: 1,
                            acquireTimeoutMillis: 5000,
                            afterCreate(
                              connection: { pragma: (sql: string) => void },
                              done: (error: Error | null, connection: unknown) => void
                            ) {
                              connection.pragma('foreign_keys = ON')
                              connection.pragma('journal_mode = WAL')
                              connection.pragma('busy_timeout = 1000')
                              done(null, connection)
                            },
                          },
                        }
                      : {}),
                    migrations: { paths: ['database/migrations'] },
                  },
            },
          },
          limiter: options.hostProfile
            ? defineLimiterConfig({
                default: 'database',
                stores: { database: stores.database({ tableName: 'rate_limits' }) },
              })
            : defineLimiterConfig({ default: 'memory', stores: { memory: stores.memory({}) } }),
          account_kit: defineKitConfig({
            users: createSqlUsersAdapter({ table: 'users' }),
            enabled: [
              'passwordReset',
              'emailVerification',
              'emailPasswordManagement',
              ...(tokens ? [] : (['sessionManagement'] as const)),
              'accountDeletion',
            ],
            urls: anyUrl,
            notify: mail.notify,
            limiterSecret: 'a'.repeat(40),
            registration: { availability: 'closed' },
            authentication: {
              strategy: tokens ? 'access_tokens' : 'session',
              guard: tokens ? 'api' : 'web',
              canAccess: async (user, trx) => {
                const row = await trx
                  .from('users')
                  .select('restricted')
                  .where('id', user.id)
                  .first()
                return !row?.restricted
              },
            },
            ...(tokens ? {} : { sessionManagement: {} }),
            minRequestMs: 0,
          }),
          password_confirmations: defineConfig({ authorization: 'password-only' }),
        },
      })
      .create(pathToFileURL(`${root}/`), { importer: importFixtureModule })
    const app = ignitor.createApp('test')
    resources.app = app
    await app.init()
    await app.boot()
    const db = await app.container.make('lucid.db')
    resources.db = db
    async function close() {
      await cleanupFixtureResources(resources, ownsRoot)
    }
    if (schema && !options.reuseDatabase) {
      await db.rawQuery('CREATE SCHEMA ??', [schema])
      resources.ownedSchema = schema
    }
    const { MigrationRunner } = await import('@adonisjs/lucid/migration')
    const migrator = new MigrationRunner(db, app, { direction: 'up', dryRun: false })
    await migrator.run()
    if (migrator.error) throw migrator.error
    const kit = await app.container.make(AccountKit)
    const hash = await app.container.make('hash')
    const limiter = await app.container.make('limiter.manager')
    const clock = { now: Date.now() }

    return {
      app,
      db,
      kit,
      root,
      clock,
      mail,
      urlTokens,
      makePasswordConfirmations: (config = {}) =>
        new PasswordConfirmations({
          kit,
          db,
          limiter,
          config: configureDirectService(config),
          verifyPassword: (hashed, password) => hash.verify(hashed, password),
          now: () => clock.now,
        }),
      async createUser(email, password) {
        const userId = options.hostProfile ? randomUUID() : undefined
        const [id] = await db
          .table('users')
          .insert({
            ...(userId ? { id: userId } : {}),
            email,
            password: await hash.make(password),
            email_verified_at: new Date(),
          })
          .returning('id')
        const value = typeof id === 'object' ? id.id : id
        return userId ?? Number(value)
      },
      async login(email, password) {
        const { credential } = await kit.authentication.login(
          { email, password, clientKey: 'test-client' },
          makeSessionGuard()
        )
        return credential
      },
      close,
    }
  } catch (error) {
    try {
      await cleanupFixtureResources(resources, ownsRoot)
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Fixture acquisition and cleanup failed', {
        cause: error,
      })
    }
    throw error
  }
}
