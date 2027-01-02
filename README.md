# Confirm Action with Password for AdonisJS

[![checks](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/actions/workflows/checks.yml)
[![coverage](https://codecov.io/gh/Kevinjohn/oss-adonisjs-confirm-action-with-password/branch/main/graph/badge.svg)](https://app.codecov.io/gh/Kevinjohn/oss-adonisjs-confirm-action-with-password)
[![Node.js 24.11.1+](https://img.shields.io/badge/node-%3E%3D24.11.1-339933)](package.json)
[![AdonisJS 7](https://img.shields.io/badge/AdonisJS-7-5a45ff)](https://adonisjs.com)

> Pre-release (`0.14.1`). Installed from GitHub releases; not published to npm.

Step-up password confirmation for sensitive operations in AdonisJS 7 applications using
[Account Kit](https://github.com/Kevinjohn/oss-adonisjs-account-kit) — for example:

- Ownership transfer
- Bulk anonymisation
- Account deletion

A naive "confirmed password in the last 15 minutes" session flag lets a single check authorise any
unrelated action if a session is hijacked or a request is replayed. This package issues a
short-lived, single-use confirmation bound to the exact sign-in, credential revision, operation
name, resource scope and canonical JSON payload — and spends it inside the same Account Kit
transaction as your write.

## Why use it

- **Tight binding.** A confirmation cannot be replayed across sessions, after a password change or
  sign-out, for a different operation, for another resource, or with altered parameters.
- **Atomic spend.** `withConfirmation()` spends the proof in the same transaction as your mutation.
  If your callback throws before commit, the spend rolls back with the write.
- **Built-in brute-force throttling.** Reserves attempts atomically through `@adonisjs/limiter`
  before hashing. In-flight checks occupy slots. By default, five wrong passwords within a minute trigger a 20-minute block.
- **Non-blocking hash verification.** Reads the password hash under the Account Kit lock, verifies
  outside the transaction, then rechecks and issues.
- **Test fakes included.** Override methods per test via `fakePasswordConfirmations(app, ...)` from
  `@kevinjohn/adonisjs-confirm-action-with-password/testing`. An explicit `undefined` override
  delegates to the real member.

## Install

Requires Node.js 24.11.1+, AdonisJS 7, `@adonisjs/assembler` 8.x (dev dependency for configure) and
Account Kit `0.19.1` with `strategy: 'session'` and `sessionManagement` enabled
([0.14.1 release notes](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/releases/tag/v0.14.1)):

```sh
pnpm add https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/releases/download/v0.14.1/kevinjohn-adonisjs-confirm-action-with-password-0.14.1.tgz
node ace configure @kevinjohn/adonisjs-confirm-action-with-password
node ace migration:run
```

Run `configure` after Account Kit's so the `password_confirmations` migration sorts after
`account_sessions`. If the configure command cannot safely place the migration, it exits with
an error before writing the config or registering the provider. Install the migration stub in
the correct order and rerun `configure`. Configure the [authorisation mode](#authorisation)
before resolving the service. Upgrading from an older pre-release? Check the schema upgrade notes in
[CHANGELOG.md](CHANGELOG.md).

### Install the migration manually

When the primary connection uses multiple migration paths or the filenames prevent automatic
placement, use the stub path printed by `configure`. Copy the stub into one of the primary
connection's migration paths as a TypeScript file whose name ends in
`_create_password_confirmations_table.ts` and sorts after the Account Kit sessions migration.
Remove the stub's initial `exports` block and substitute the chosen table names and the
`user_id` column declaration for the template expressions. Match the user ID type from the
Account Kit migration. PostgreSQL table names must fit in 63 bytes. The migration keeps Knex's
conventional foreign-key and index names and shortens any PostgreSQL name that would be truncated.
Rerun `configure` with the matching flags, then run `node ace migration:run`.

<a id="usage"></a>

## Quick example

Step 1 issues the confirmation; Step 2 spends it atomically with your write:

```ts
import passwordConfirmations from '@kevinjohn/adonisjs-confirm-action-with-password/services/main'
import { errors } from '@kevinjohn/adonisjs-confirm-action-with-password'

// 1. POST /confirmations — verify password and bind the proof
const { confirmationId, expiresAt } = await passwordConfirmations.confirmPassword(input, {
  operation: 'transfer-ownership',
  scope: companyId,
  intent: { toUserId },
  password,
})

// 2. POST /transfers — spend the proof and apply the change in one transaction
await passwordConfirmations.withConfirmation(
  input,
  { confirmationId, operation: 'transfer-ownership', scope: companyId, intent: { toUserId } },
  async ({ account, trx }, confirmed) => {
    const { toUserId: confirmedUserId } = confirmed.intent as { toUserId: string }
    const owned = await trx
      .from('companies')
      .where({ id: confirmed.scope, owner_id: account.id })
      .forUpdate()
      .first()
    if (!owned) throw new errors.E_PASSWORD_CONFIRMATION_FORBIDDEN()
    await trx.from('companies').where('id', confirmed.scope).update({ owner_id: confirmedUserId })
  }
)
```

`input` is the `CurrentAccountInput` from your managed Account Kit guard — never build it from raw
request fields. Schedule `passwordConfirmations.prune()` to clear spent rows and confirmations
past their stored deadline or the current window. Issuance also cleans up those rows for the
current sign-in. If you already have an active `kit.authentication.withCurrent` transaction,
call `passwordConfirmations.consume(context, ...)`.

<a id="rules-the-host-must-keep"></a>

## Key boundaries

- **Not an authorisation check.** A confirmation proves recent password entry, not permission. Check
  access with the [`authorize` callback](#authorisation), in your `withConfirmation` callback, or both.
- **Protect the issuance route against cross-site POSTs.** Enforce `Sec-Fetch-Site` / `Origin`
  (for example with [Origin Guard](https://github.com/Kevinjohn/oss-adonisjs-origin-guard)) or CSRF
  tokens before calling `confirmPassword`.
- **Keep callbacks database-only on `trx`.** SQLite transactions may retry, and `authorize` runs at
  issue and spend; keep mail/HTTP side effects outside the transaction.
- **Session auth only.** Access tokens have no sign-in row and are refused with
  `E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED`. Use a shared limiter store in multi-process
  deployments, and keep their clocks synchronised: each process judges issuance, spend and prune
  by its own clock.

## Configuration and host contracts

Edit `config/password_confirmations.ts` after running the configure hook. Use `defineConfig` to
validate options and fill in defaults.

| Option                | Default or purpose                                                                                                                                                                                                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `window`              | `'5m'` from password verification to the spend deadline. A duration string, or a whole number of milliseconds.                                                                                                                                                                                  |
| `table`, `usersTable` | `password_confirmations` and `users`. Keep them aligned with the migration and with Account Kit's users table.                                                                                                                                                                                  |
| `readPasswordHash`    | Reads `usersTable.password` through the Account Kit transaction, for the row whose `id` and `email` match the account. Without such a row and hash it throws `RuntimeException`.                                                                                                                |
| `verifyPassword`      | Uses the app's hash service. Supply the comparison used by your adapter if it differs.                                                                                                                                                                                                          |
| `authorization`       | Defaults to `'required'`. Choose `'password-only'` when the host handles access checks separately.                                                                                                                                                                                              |
| `authorize`           | In required mode, supply the operation policy here or register it from a host provider.                                                                                                                                                                                                         |
| `throttle`            | Five slots per account per minute. In-flight checks reserve slots. Five completed wrong attempts in that window trigger a 20-minute block. Set `requests`, `duration` and `blockDuration` to tune it. With `false`, the host must reserve attempts before hashing using a shared limiter store. |

The confirmation stores an expiry when issued. Shortening `window` applies immediately to
existing confirmations. Lengthening it preserves every stored deadline.
A numeric `window` counts milliseconds, while the tuning durations for throttling accept strings
such as `'1 minute'` or whole seconds. An invalid option passed to `defineConfig` throws
`InvalidArgumentsException`. A missing or invalid service configuration throws `RuntimeException`
when the service is resolved.

### Custom password storage

If Account Kit's SQL or Lucid users adapter uses a custom hash comparison, pass the same
`(hashedPassword, password)` function as `verifyPassword`. A custom `UsersAdapter` that stores
the hash elsewhere must also supply `readPasswordHash(userId, trx)`. Account Kit's adapter
`verifyPassword(id, password, trx)` runs under lock, while the confirmation service reads the
hash under lock and verifies it outside the transaction. Share the pure hash comparison between
the two. The adapter must report `hasPassword: true` for the hash to be read. The default reader
also needs an `email` column; supply `readPasswordHash` when the table has none. A custom reader
is trusted: returning `null` counts as a wrong password.

```ts
// config/password_confirmations.ts
import { defineConfig } from '@kevinjohn/adonisjs-confirm-action-with-password'
import { verifyHash } from '#services/password_hashes'

export default defineConfig({
  authorization: 'password-only',
  readPasswordHash: async (userId, trx) => {
    const credentials = await trx
      .from('credentials')
      .select('hash')
      .where('user_id', userId)
      .first()
    return credentials?.hash ?? null
  },
  verifyPassword: verifyHash,
})
```

Return `false` for a wrong password or malformed password input. A verifier exception is an
infrastructure error and the service attempts to refund the limiter reservation. Route credential
changes through Account Kit so the credential revision that binds a confirmation stays current.
The packaged migration references `account_sessions.id` with `ON DELETE CASCADE`.

### Authorisation

Supply `authorize` in the config or register it from a provider. Only literal `true` permits an
operation when a callback is supplied. The callback runs during the password snapshot, again when
issuing the confirmation, and when spending it. The service fails to resolve when a required
policy is missing. A protected callback that returns normally commits the spend even if its
update changed no rows.

Existing applications that already configure or register a policy can keep their configuration.
If you previously relied on the implicit password-only behaviour, explicitly select it and
enforce access checks in the application, including in the protected transaction.

```ts
// config/password_confirmations.ts
import { defineConfig } from '@kevinjohn/adonisjs-confirm-action-with-password'

export default defineConfig({ authorization: 'password-only' })
```

Keep `authorize`, `readPasswordHash` and the protected callback on the supplied `trx`. SQLite
may retry these callbacks, so send mail or make HTTP calls outside them. To call `consume`
directly, pass the active context from `kit.authentication.withCurrent` inside its callback, and
keep the protected write on that context's transaction. An Account Kit method that opens its own
transaction, such as `emailPasswordManagement.changePassword`, throws inside these callbacks
("Account kit transactions cannot be nested"). Let the error propagate so the spend rolls back;
catching it and returning commits the spend without the operation.

#### Registering callbacks from a provider

To load `authorize` on first use, leave it unset in the generated config and register a loader in
a host provider's `boot()`. The loader must return an authorisation callback. Concurrent
resolutions share a single load, and a later container lookup retries a failed load. An import
of `services/main` does not: it resolves once after boot, and if that fails, every import in the
process fails with the same error until a restart.
Add the host provider to `adonisrc.ts` before any provider whose `boot()` resolves the service.
Setting `authorize` in both places throws a `RuntimeException` on service resolution. Password-only
mode rejects an inline policy and never loads a registered loader. It accepts the registration
before or after the service resolves, and `NODE_DEBUG=confirm-action-with-password:authorization`
reports the ignored loader.

```ts
// providers/package_callbacks_provider.ts
import type { ApplicationService } from '@adonisjs/core/types'
import { PasswordConfirmationAuthorization } from '@kevinjohn/adonisjs-confirm-action-with-password'

export default class PackageCallbacksProvider {
  constructor(protected app: ApplicationService) {}

  async boot() {
    const authorization = await this.app.container.make(PasswordConfirmationAuthorization)
    authorization.register(async () => {
      const { authorizePasswordConfirmation } = await import('#services/password_confirmation')
      return authorizePasswordConfirmation
    })
  }
}
```

### What the intent binds

The service validates and snapshots `operation`, `scope` and the canonical JSON projection of
`intent` at each call. Plain objects contribute their own enumerable string keys, arrays
contribute their elements, and `-0` becomes `0`. Use a string when the sign matters. Bind small
values such as IDs, amounts or the digest of a bulk operation. The service hashes the projection
and passes the same frozen request to the policy and to the protected `withConfirmation`
callback. Use that callback's second argument for the values your transaction acts on.

Treat confirmation IDs as opaque strings. New IDs retain the 36-character hex-and-hyphen layout
and use every bit for randomness. Pass them through as strings without UUID version or variant
validation. Previously issued IDs remain spendable within their existing window and binding.

## Errors

Match exceptions via `instanceof errors.<CODE>` from
`@kevinjohn/adonisjs-confirm-action-with-password`:

| Code                                                | Status | Meaning                                                                         |
| --------------------------------------------------- | ------ | ------------------------------------------------------------------------------- |
| `E_PASSWORD_CONFIRMATION_REQUIRED`                  | 403    | Missing, spent, expired, or bound to another sign-in/request                    |
| `E_PASSWORD_CONFIRMATION_DENIED`                    | 403    | Wrong password                                                                  |
| `E_PASSWORD_CONFIRMATION_THROTTLED`                 | 429    | All attempt slots are taken or the account is blocked (`retryAfterSeconds` set) |
| `E_PASSWORD_CONFIRMATION_STALE`                     | 403    | Window elapsed between password check and issuance                              |
| `E_PASSWORD_CONFIRMATION_FORBIDDEN`                 | 403    | Host `authorize` callback did not return `true`                                 |
| `E_PASSWORD_CONFIRMATION_INVALID_REQUEST`           | 400    | Malformed `operation`, `scope` or non-JSON `intent`                             |
| `E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED` | 500    | Missing Account Kit session row                                                 |

Every exception in the table except `E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED` answers with its
status, `Cache-Control: no-store` and `{ errors: [{ code, message }] }`, whatever the request's
`Accept` header. When `ctx.i18n` exists, the message is translated under `errors.<code>`.
`E_PASSWORD_CONFIRMATION_INVALID_REQUEST` answers with a fixed message and keeps its reason in
`error.message` for your logs. Catch the exception in your HTTP exception handler to render a page
instead.

Account Kit's `E_ACCOUNT_KIT_POST_COMMIT` (`error.committed === true`) passes through. It means
an Account Kit transaction committed before a post-commit callback failed. Recovery depends on
which stage was reached:

- **Password snapshot.** No confirmation exists from this request because verification and
  issuance have yet to run.
- **Issuance.** A confirmation may have been saved without returning its ID. Ask the user to
  confirm again. Any unreachable proof expires on its own.
- **Spend.** The protected write and spend may have committed. Check persisted state before
  asking for a new confirmation or repeating the operation. The same rule applies when you use
  `consume` inside your own `withCurrent` transaction.

A successful issuance clears the throttle after Account Kit commits. If the limiter store fails
during that reset, `confirmPassword()` propagates the store error and the saved confirmation ID
is unavailable to the caller. It expires on its own. If the clock moves back before a
confirmation's verification time, spending returns `E_PASSWORD_CONFIRMATION_REQUIRED`. The same
applies across processes: one whose clock is behind the issuer's refuses a fresh confirmation
until it catches up, and accepts it up to the skew past its deadline. A pruner whose clock is
ahead removes rows up to the skew early.

## Companion ecosystem

| Package                                                                          | Role                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Account Kit](https://github.com/Kevinjohn/oss-adonisjs-account-kit)             | Core account lifecycle (required peer `0.19.1`)                                                                                                                                                                  |
| [Account Admission](https://github.com/Kevinjohn/oss-adonisjs-account-admission) | Domain allowlists, invitation evidence and approval queues                                                                                                                                                       |
| [Access Control](https://github.com/Kevinjohn/oss-adonisjs-access-control)       | Team memberships, ranked roles and Bouncer abilities                                                                                                                                                             |
| **Confirm Action with Password**                                                 | Step-up password confirmation (this package)                                                                                                                                                                     |
| [Masquerade](https://github.com/Kevinjohn/oss-adonisjs-masquerade)               | Time-bounded support impersonation                                                                                                                                                                               |
| [Audit Log](https://github.com/Kevinjohn/oss-adonisjs-audit-log)                 | Transactional security and domain audit logging with zero-coupling suite adapters                                                                                                                                |
| [Starter Examples](https://github.com/Kevinjohn/oss-adonisjs-starter-examples)   | The v0.21.0 [password confirmation cookbook](https://github.com/Kevinjohn/oss-adonisjs-starter-examples/blob/v0.21.0/docs/cookbook/password-confirmation.md) uses Confirm Action 0.11.1 with Account Kit 0.16.0. |

## Where to go next

- [Searchable documentation](https://kevinjohn.github.io/oss-adonisjs-confirm-action-with-password/) and
  [Documentation for main](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/main/docs/README.md)
  cover setup, operations and the generated API.
- **User stories**: [user-stories/README.md](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/v0.14.1/user-stories/README.md) — source-reviewed confirmation
  flows, invalidation rules and Mermaid diagrams.
- **Host integration**: [configuration and host contracts](#configuration-and-host-contracts).
- **Project files**: [CHANGELOG.md](CHANGELOG.md),
  [CONTRIBUTING.md](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/v0.14.1/.github/CONTRIBUTING.md),
  [SECURITY.md](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/v0.14.1/.github/SECURITY.md).

## Supported AdonisJS versions

Use AdonisJS 7, Node.js 24.11.1 or later and Account Kit 0.19.1 with the session strategy and
`sessionManagement` enabled. Use a server-side session store so sign-out invalidates a copied
session cookie.

| Database      | Driver           | Test coverage                                                              |
| ------------- | ---------------- | -------------------------------------------------------------------------- |
| SQLite        | `better-sqlite3` | Full integration suite                                                     |
| PostgreSQL 16 | `pg`             | Full integration suite, including migration rollback and concurrent writes |

The checks workflow runs the suite for both drivers. Use `pnpm test` locally for SQLite or
`pnpm test:pg` with Docker for PostgreSQL 16.

## License

[MIT](LICENSE.md)
