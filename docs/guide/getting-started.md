# Install and use

## Requirements

Use Node.js 24.11.1 or later, AdonisJS 7, `@adonisjs/assembler` 8.x for the configure command, and Account Kit `0.18.0` with session authentication and `sessionManagement` enabled. Install `@adonisjs/limiter` and register its provider when the default throttle is enabled. The package's current release is distributed as a GitHub release archive rather than npm; use the exact archive shown below.

## Install and configure

```sh
pnpm add https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/releases/download/v0.13.4/kevinjohn-adonisjs-confirm-action-with-password-0.13.4.tgz
node ace configure @kevinjohn/adonisjs-confirm-action-with-password
node ace migration:run
```

Run the Account Kit configure command first. This package's migration must sort after the migration that creates `account_sessions`. The configure command checks that order before writing the config or registering its provider. If it cannot safely place the migration, follow its error: install the supplied migration stub in the correct primary migration path, then rerun the package configure command.

The configure hook adds `config/password_confirmations.ts`, registers `PasswordConfirmationsProvider`, and creates the confirmations migration. Edit the config to supply or register the required `authorize` policy before resolving the service, unless the app explicitly chooses `authorization: 'password-only'`.

If the app uses multiple migration paths or a custom migration filename that prevents automatic placement, use the stub path printed by configure. Copy it as a TypeScript migration whose name ends in `_create_password_confirmations_table.ts` and sort it after the Account Kit sessions migration. Remove the initial `exports` block and substitute the host table names and user ID declaration. PostgreSQL table names must fit in 63 bytes. The migration shortens PostgreSQL foreign-key and index names when necessary. Then rerun configure with matching flags and run migrations.

## Issue and spend a confirmation

Use `CurrentAccountInput` supplied by the managed Account Kit guard. Do not construct it from request fields.

```ts
import passwordConfirmations from '@kevinjohn/adonisjs-confirm-action-with-password/services/main'
import { errors } from '@kevinjohn/adonisjs-confirm-action-with-password'

const request = {
  operation: 'transfer-ownership',
  scope: companyId,
  intent: { toUserId },
}

const { confirmationId, expiresAt } = await passwordConfirmations.confirmPassword(input, {
  ...request,
  password,
})

await passwordConfirmations.withConfirmation(
  input,
  { ...request, confirmationId },
  async ({ account, trx }, confirmed) => {
    const { toUserId: confirmedUserId } = confirmed.intent as { toUserId: string }
    const company = await trx
      .from('companies')
      .where({ id: confirmed.scope, owner_id: account.id })
      .forUpdate()
      .first()
    if (!company) throw new errors.E_PASSWORD_CONFIRMATION_FORBIDDEN()
    await trx.from('companies').where('id', confirmed.scope).update({ owner_id: confirmedUserId })
  }
)
```

The client sends the returned opaque `confirmationId` with the same operation, scope and intent to the protected endpoint. `withConfirmation` checks authorisation, spends the proof, and passes the canonical frozen request as the callback's second argument. Use those callback values for the write. The callback's first argument contains the Account Kit account and transaction.

When code already runs inside `kit.authentication.withCurrent`, use `passwordConfirmations.consume(context, request)` with that active context and perform the protected write through its transaction. The service does not open a nested transaction for `consume`.

## Revoke and prune

Account Kit session revocation deletes confirmations through the migration's `ON DELETE CASCADE` relationship. Credential revisions invalidate earlier proofs even when a session is retained. Schedule `passwordConfirmations.prune()` to remove spent rows and confirmations past their stored deadline or the current configured window. Issuance also cleans expired/spent rows for that sign-in.

Review [Errors and operations](operations.md) for post-commit recovery and transaction constraints.
