// This is copied into an isolated host and typechecked against the installed release candidate.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { access, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ListLoader } from '@adonisjs/core/ace'
import Configure from '@adonisjs/core/commands/configure'
import { IgnitorFactory } from '@adonisjs/core/factories'
import { defineConfig as defineLimiterConfig, stores } from '@adonisjs/limiter'
import { MigrationRunner } from '@adonisjs/lucid/migration'
import { AccountKit, defineConfig as defineKitConfig } from '@kevinjohn/adonisjs-account-kit'
import { createSqlUsersAdapter } from '@kevinjohn/adonisjs-account-kit/adapters/sql'
import { captureNotifications } from '@kevinjohn/adonisjs-account-kit/testing/notifications'
import {
  PasswordConfirmationAuthorization,
  PasswordConfirmations,
  PasswordConfirmationRequiredException,
  errors,
  defineConfig,
} from '@kevinjohn/adonisjs-confirm-action-with-password'
import type { PasswordConfirmationsDependencies as RootDependencies } from '@kevinjohn/adonisjs-confirm-action-with-password'
import type {
  AuthorizeConfirmation,
  ConfirmationRequest,
  IssuedConfirmation,
  PasswordConfirmationsDependencies,
  PasswordConfirmationsFake,
  PasswordConfirmationsOverrides,
} from '@kevinjohn/adonisjs-confirm-action-with-password/types'

type IsAny<T> = 0 extends 1 & T ? true : false
type AssertFalse<T extends false> = T

const [name, version, compiler, phase] = process.argv.slice(2)
assert.ok(phase === 'configure' || phase === 'runtime', 'consumer phase is required')
const root = import.meta.dirname
const appRoot = new URL('./', import.meta.url)
const withinHost = `${await realpath(join(root, 'node_modules'))}${sep}`
// Check real paths, not merely symlink spellings, before exercising the installed package.
for (const specifier of [
  name,
  `${name}/types`,
  `${name}/password_confirmations_provider`,
  `${name}/services/main`,
  '@adonisjs/core',
  '@adonisjs/lucid',
  '@adonisjs/session',
  '@adonisjs/limiter',
  '@kevinjohn/adonisjs-account-kit',
  'typescript',
  'better-sqlite3',
  '@vinejs/vine',
  'luxon',
]) {
  assert.ok(
    (await realpath(fileURLToPath(import.meta.resolve(specifier)))).startsWith(withinHost),
    `outside packed host: ${specifier}`
  )
}
const installed = JSON.parse(
  await readFile(join(root, 'node_modules', name, 'package.json'), 'utf8')
)
assert.equal(installed.name, name)
assert.equal(installed.version, version)
assert.equal(
  JSON.parse(await readFile(join(root, 'node_modules/typescript/package.json'), 'utf8')).version,
  compiler
)
if (phase === 'runtime') {
  assert.throws(
    () => import.meta.resolve('@adonisjs/assembler'),
    (error: NodeJS.ErrnoException) => error.code === 'ERR_MODULE_NOT_FOUND'
  )
  const installedPackage = await realpath(join(root, 'node_modules', name))
  assert.throws(
    () => createRequire(join(installedPackage, 'package.json')).resolve('@adonisjs/assembler'),
    (error: NodeJS.ErrnoException) => error.code === 'MODULE_NOT_FOUND'
  )
}
const main = await import(name)
await import(`${name}/types`)
await import(`${name}/password_confirmations_provider`)
for (const exportName of [
  'configure',
  'defineConfig',
  'PasswordConfirmations',
  'errors',
  'stubsRoot',
]) {
  assert.ok(exportName in main, `packed entry is missing ${exportName}`)
}
for (const stub of [
  'config/password_confirmations.stub',
  'migrations/create_password_confirmations_table.stub',
]) {
  await access(join(main.stubsRoot, stub))
}
assert.equal(errors.E_PASSWORD_CONFIRMATION_REQUIRED, PasswordConfirmationRequiredException)

if (phase === 'configure') {
  await mkdir(join(root, 'database/migrations'), { recursive: true })
  await mkdir(join(root, 'start'))
  await writeFile(
    join(root, 'start/kernel.ts'),
    `import server from '@adonisjs/core/services/server'\nserver.use([() => import('@adonisjs/core/bodyparser_middleware')])\n`
  )
  await writeFile(
    join(root, 'adonisrc.ts'),
    `import { defineConfig } from '@adonisjs/core/app'\nexport default defineConfig({ providers: [], commands: [] })\n`
  )
  await writeFile(
    join(root, 'start/env.ts'),
    `import { Env } from '@adonisjs/core/env'\nexport default await Env.create(new URL('../', import.meta.url), {})\n`
  )
  await writeFile(
    join(root, 'database/migrations/0000000000000_create_users_table.ts'),
    `import { BaseSchema } from '@adonisjs/lucid/schema'
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('users', (table) => {
      table.increments('id')
      table.string('email', 254).notNullable().unique()
      table.string('password').notNullable()
    })
    this.schema.createTable('effects', (table) => { table.increments('id'); table.string('label').notNullable() })
  }
}
`
  )
  const ignitor = new IgnitorFactory()
    .withCoreProviders()
    .withCoreConfig()
    .merge({
      rcFileContents: { providers: [], commands: [async () => new ListLoader([Configure])] },
    })
    .create(appRoot, { importer: (specifier) => import(specifier) })
  const configDir = join(root, 'config')
  const databaseConfig = join(configDir, 'database.json')
  const originalRc = await readFile(join(root, 'adonisrc.ts'), 'utf8')
  await mkdir(configDir)
  await writeFile(
    databaseConfig,
    JSON.stringify({
      connection: 'primary',
      connections: {
        primary: { migrations: { paths: ['database/migrations', 'more/migrations'] } },
      },
    })
  )
  await ignitor.ace().handle(['configure', name])
  assert.equal(process.exitCode, 1)
  process.exitCode = undefined
  assert.deepEqual(await readdir(configDir), ['database.json'])
  assert.equal(await readFile(join(root, 'adonisrc.ts'), 'utf8'), originalRc)
  assert.deepEqual(await readdir(join(root, 'database/migrations')), [
    '0000000000000_create_users_table.ts',
  ])
  await rm(databaseConfig)

  await ignitor.ace().handle(['configure', '@kevinjohn/adonisjs-account-kit'])
  assert.ok(!process.exitCode, 'Account Kit configure failed')
  const kernel = await readFile(join(root, 'start/kernel.ts'), 'utf8')
  assert.match(kernel, /account-kit\/middleware\/proof_headers[\s\S]*bodyparser_middleware/)
  await ignitor.ace().handle(['configure', name])
  assert.ok(!process.exitCode, 'Password Confirmations configure failed')
  const migrationNames = await readdir(join(root, 'database/migrations'))
  const kitMigration = migrationNames.find((file) =>
    file.endsWith('_account_kit_create_account_sessions.ts')
  )
  const migration = migrationNames.find((file) =>
    file.endsWith('_create_password_confirmations_table.ts')
  )
  assert.ok(kitMigration && migration && migration > kitMigration)
  const rc = await readFile(join(root, 'adonisrc.ts'), 'utf8')
  assert.match(rc, /adonisjs-confirm-action-with-password\/password_confirmations_provider/)
  process.exit(0)
}

const { default: generatedRc } = await import('./adonisrc.js')
const { default: generatedConfig } = await import('./config/password_confirmations.js')
const mail = captureNotifications()
const database =
  process.env.DB_CLIENT === 'pg'
    ? {
        client: 'pg',
        connection: {
          host: process.env.DB_HOST,
          port: Number(process.env.DB_PORT),
          user: process.env.DB_USER,
          password: process.env.DB_PASSWORD,
          database: process.env.DB_DATABASE,
        },
        ...(process.env.DB_SCHEMA ? { searchPath: [process.env.DB_SCHEMA] } : {}),
        pool: { min: 0, max: 1 },
        migrations: { paths: ['database/migrations'] },
      }
    : {
        client: 'better-sqlite3',
        connection: { filename: join(root, 'db.sqlite3') },
        useNullAsDefault: true,
        migrations: { paths: ['database/migrations'] },
      }
const app = new IgnitorFactory()
  .withCoreProviders()
  .withCoreConfig()
  .merge({
    rcFileContents: {
      providers: [
        () => import('@adonisjs/lucid/database_provider'),
        () => import('@adonisjs/limiter/limiter_provider'),
        ...(generatedRc.providers ?? []),
      ],
    },
    config: {
      database: {
        connection: 'consumer',
        connections: { consumer: database },
      },
      limiter: defineLimiterConfig({ default: 'memory', stores: { memory: stores.memory({}) } }),
      account_kit: defineKitConfig({
        users: createSqlUsersAdapter({ table: 'users' }),
        enabled: ['sessionManagement'],
        urls: {},
        notify: mail.notify,
        limiterSecret: randomBytes(40).toString('base64url'),
        registration: { availability: 'closed' },
        authentication: { strategy: 'session', guard: 'web' },
        sessionManagement: {},
        minRequestMs: 0,
      }),
      password_confirmations: generatedConfig,
    },
  })
  .create(appRoot, { importer: (specifier) => import(specifier) })
  .createApp('test')
await app.init()
await app.boot()
try {
  const db = await app.container.make('lucid.db')
  const migrator = new MigrationRunner(db, app, {
    direction: 'up',
    dryRun: false,
    disableLocks: process.env.DB_SCHEMA !== undefined,
  })
  await migrator.run()
  if (migrator.error) throw migrator.error
  const kit = await app.container.make(AccountKit)
  const hash = await app.container.make('hash')
  const limiter = await app.container.make('limiter.manager')
  assert.equal(generatedConfig.authorization, 'required')
  const authorized: Readonly<ConfirmationRequest>[] = []
  const authorization = await app.container.make(PasswordConfirmationAuthorization)
  authorization.register(() => async (_context, request) => {
    authorized.push(request)
    return request.operation === 'write'
  })
  const service = await app.container.make('password_confirmations.manager')
  const { default: publicService } =
    await import('@kevinjohn/adonisjs-confirm-action-with-password/services/main')
  type ServiceIsTyped = AssertFalse<IsAny<typeof publicService>>
  type ContainerServiceIsTyped = AssertFalse<IsAny<typeof service>>
  type DependencyConfigIsTyped = AssertFalse<IsAny<PasswordConfirmationsDependencies['config']>>
  type ResolvedConfig = PasswordConfirmationsDependencies['config']
  type ConfigSettings = Omit<ResolvedConfig, 'authorization' | 'authorize'>
  type RequiredWithoutPolicy = ConfigSettings & { authorization: 'required' }
  type PasswordOnlyWithPolicy = ConfigSettings & {
    authorization: 'password-only'
    authorize: AuthorizeConfirmation
  }
  type RequiredPolicyIsEnforced = AssertFalse<
    RequiredWithoutPolicy extends ResolvedConfig ? true : false
  >
  type PasswordOnlyIsExclusive = AssertFalse<
    PasswordOnlyWithPolicy extends ResolvedConfig ? true : false
  >
  type FakeIsTyped = AssertFalse<IsAny<PasswordConfirmationsFake>>
  type OverridesIsTyped = AssertFalse<IsAny<PasswordConfirmationsOverrides>>
  assert.ok(service instanceof PasswordConfirmations)
  assert.equal(service, publicService)
  assert.equal(service.windowMs, generatedConfig.windowMs)

  // Exercise the exported dependency types and an inferred callback result in each compiler lane.
  const dependencies: PasswordConfirmationsDependencies = {
    kit,
    db,
    limiter,
    config: defineConfig({ authorization: 'password-only' }),
    verifyPassword: (hashed, password) => hash.verify(hashed, password),
  }
  const legacyDependencies: RootDependencies = dependencies
  assert.ok(new PasswordConfirmations(legacyDependencies) instanceof PasswordConfirmations)
  const password = randomBytes(32).toString('base64url')
  const email = 'packed-host@example.test'
  await db
    .table('users')
    .insert({ email, password: await hash.make(password), email_verified_at: new Date() })
  const { credential: input } = await kit.authentication.login(
    { email, password, clientKey: 'packed-host' },
    {
      strategy: 'session',
      name: 'web',
      async establish(userId, revision, handle) {
        return { userId: String(userId), revision, sessionHandle: handle! }
      },
      async terminate() {},
    }
  )
  const request: ConfirmationRequest = {
    operation: 'write',
    scope: 'example',
    intent: { label: 'packed' },
  }
  const issued: IssuedConfirmation = await publicService.confirmPassword(input, {
    ...request,
    password,
  })
  assert.match(issued.confirmationId, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
  assert.equal(authorized.length, 2)
  assert.equal(authorized[0], authorized[1])
  const consumeRequest = { ...request, confirmationId: issued.confirmationId }
  const result = await publicService.withConfirmation(
    input,
    consumeRequest,
    async ({ trx, account }, confirmed) => {
      type TransactionIsTyped = AssertFalse<IsAny<typeof trx>>
      type AccountIdIsTyped = AssertFalse<IsAny<typeof account.id>>
      assert.equal(confirmed, authorized[2])
      assert.ok(Object.isFrozen(confirmed.intent))
      assert.deepEqual(confirmed, request)
      const { label } = confirmed.intent as { label: string }
      await trx.table('effects').insert({ label })
      return { accountId: account.id, written: true as const }
    }
  )
  type ResultIsTyped = AssertFalse<IsAny<typeof result>>
  const written: true = result.written
  assert.ok(written)
  assert.equal(String(result.accountId), String(input.userId))
  await assert.rejects(
    () =>
      publicService.withConfirmation(input, consumeRequest, async () => {
        throw new Error('replayed callback must never run')
      }),
    errors.E_PASSWORD_CONFIRMATION_REQUIRED
  )
  assert.equal((await db.from('effects')).length, 1)
  console.log('packed layout, configure, migrations, service identity, issue and single spend ok')
} finally {
  await app.terminate()
}
