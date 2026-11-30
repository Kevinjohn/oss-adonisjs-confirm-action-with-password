# Confirm Action with Password for AdonisJS

[![checks](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/actions/workflows/checks.yml)
[![Node.js 24+](https://img.shields.io/badge/node-%3E%3D24-339933)](package.json)
[![AdonisJS 7](https://img.shields.io/badge/AdonisJS-7-5a45ff)](https://adonisjs.com)

> Pre-release (`0.8.0`). Installed from GitHub releases; not published to npm.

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
  If your callback throws, the spend rolls back with the write.
- **Built-in brute-force throttling.** Reserves attempts atomically through `@adonisjs/limiter`
  before hashing (default: 5 failed checks per minute, then a 20-minute block).
- **Non-blocking hash verification.** Reads the password hash under the Account Kit lock, verifies
  outside the transaction, then rechecks and issues.
- **Test fakes included.** Override methods per test via `fakePasswordConfirmations(app, ...)` from
  `@kevinjohn/adonisjs-confirm-action-with-password/testing`.

## Install

Requires Node.js 24+, AdonisJS 7, `@adonisjs/assembler` 8.x (dev dependency for configure) and
Account Kit `0.12.0` with `strategy: 'session'` and `sessionManagement` enabled
([0.8.0 release notes](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/releases/tag/v0.8.0)):

```sh
pnpm add https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/releases/download/v0.8.0/kevinjohn-adonisjs-confirm-action-with-password-0.8.0.tgz
node ace configure @kevinjohn/adonisjs-confirm-action-with-password
node ace migration:run
```

Run `configure` after Account Kit's so the `password_confirmations` migration sorts after
`account_sessions`. Upgrading from an older pre-release? Check the schema upgrade notes in
[CHANGELOG.md](CHANGELOG.md).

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
  async ({ account, trx }) => {
    const owned = await trx
      .from('companies')
      .where({ id: companyId, owner_id: account.id })
      .forUpdate()
      .first()
    if (!owned) throw new errors.E_PASSWORD_CONFIRMATION_FORBIDDEN()
    await trx.from('companies').where('id', companyId).update({ owner_id: toUserId })
  }
)
```

`input` is the `CurrentAccountInput` from your managed Account Kit guard — never build it from raw
request fields. Schedule `passwordConfirmations.prune()` to clear spent and expired rows. If you
already have an active `kit.authentication.withCurrent` transaction, call
`passwordConfirmations.consume(context, ...)`.

## Key boundaries

- **Not an authorisation check.** A confirmation proves recent password entry, not permission. Check
  access in `config/password_confirmations.ts` (`authorize` callback — defaults to allow; only
  literal `true` permits), in your `withConfirmation` callback, or both.
- **Protect the issuance route against cross-site POSTs.** Enforce `Sec-Fetch-Site` / `Origin`
  (for example with [Origin Guard](https://github.com/Kevinjohn/oss-adonisjs-origin-guard)) or CSRF
  tokens before calling `confirmPassword`.
- **Keep callbacks database-only on `trx`.** SQLite transactions may retry, and `authorize` runs at
  issue and spend; keep mail/HTTP side effects outside the transaction.
- **Session auth only.** Access tokens have no sign-in row and are refused with
  `E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED`. Use a shared limiter store in multi-process
  deployments.

## Errors

Match exceptions via `instanceof errors.<CODE>` from
`@kevinjohn/adonisjs-confirm-action-with-password`:

| Code                                                | Status | Meaning                                                      |
| --------------------------------------------------- | ------ | ------------------------------------------------------------ |
| `E_PASSWORD_CONFIRMATION_REQUIRED`                  | 403    | Missing, spent, expired, or bound to another sign-in/request |
| `E_PASSWORD_CONFIRMATION_DENIED`                    | 403    | Wrong password                                               |
| `E_PASSWORD_CONFIRMATION_THROTTLED`                 | 429    | Too many wrong passwords (`retryAfterSeconds` set)           |
| `E_PASSWORD_CONFIRMATION_STALE`                     | 403    | Window elapsed between password check and issuance           |
| `E_PASSWORD_CONFIRMATION_FORBIDDEN`                 | 403    | Host `authorize` callback did not return `true`              |
| `E_PASSWORD_CONFIRMATION_INVALID_REQUEST`           | 400    | Malformed `operation`, `scope` or non-JSON `intent`          |
| `E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED` | 500    | Missing Account Kit session row                              |

## Companion ecosystem

| Package                                                                          | Role                                                                                                                                                                         |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Account Kit](https://github.com/Kevinjohn/oss-adonisjs-account-kit)             | Core account lifecycle (required peer `0.12.0`)                                                                                                                              |
| [Account Admission](https://github.com/Kevinjohn/oss-adonisjs-account-admission) | Domain allowlists, invitation evidence and approval queues                                                                                                                   |
| [Access Control](https://github.com/Kevinjohn/oss-adonisjs-access-control)       | Team memberships, ranked roles and Bouncer abilities                                                                                                                         |
| **Confirm Action with Password**                                                 | Step-up password confirmation (this package)                                                                                                                                 |
| [Masquerade](https://github.com/Kevinjohn/oss-adonisjs-masquerade)               | Time-bounded support impersonation                                                                                                                                           |
| [Starter Examples](https://github.com/Kevinjohn/oss-adonisjs-starter-examples)   | Full browser journey in the [password confirmation cookbook](https://github.com/Kevinjohn/oss-adonisjs-starter-examples/blob/v0.18.0/docs/cookbook/password-confirmation.md) |

## Where to go next

- **User stories**: [user-stories/README.md](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/v0.8.0/user-stories/README.md) — source-reviewed confirmation
  flows, invalidation rules and Mermaid diagrams.
- **Design & contracts**: [DECISIONS.md](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/v0.8.0/DECISIONS.md) — configuration options, provider callback
  registration, custom hash verifiers and Account Kit coupling notes.
- **Project files**: [CHANGELOG.md](CHANGELOG.md),
  [CONTRIBUTING.md](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/v0.8.0/CONTRIBUTING.md),
  [SECURITY.md](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/v0.8.0/SECURITY.md).

## License

[MIT](LICENSE.md)
