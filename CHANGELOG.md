# Changelog

## 0.14.1 - 2027-01-02

- Require Account Kit 0.19.1 exactly. Upgrade both packages together.
- Build and test with patched `minimatch` and `glob` releases. Applications never install them
  through this package, and its published code is unchanged.

## 0.14.0 - 2027-01-01

- Require Account Kit 0.19.0 exactly. Upgrade both packages together.
- **Breaking:** confirmation refusals answer `{ errors: [{ code, message }] }` with
  `Cache-Control: no-store` for every `Accept` header. They no longer use the application's content
  negotiation and status pages. The message is translated under `errors.<code>` when `ctx.i18n`
  exists. Catch the exception in your HTTP exception handler to render a page.
- `E_PASSWORD_CONFIRMATION_INVALID_REQUEST` no longer sends its internal reason to the client. The
  reason stays in `error.message`.

## 0.13.7 - 2026-12-31

- Require Account Kit 0.18.3 exactly. Upgrade both packages together.
- Refresh the confirmation, throttling, and release-verification user stories.

## 0.13.6 - 2026-12-29

- Require Account Kit 0.18.2 exactly. Upgrade both packages together.

## 0.13.5 - 2026-12-27

- Require Account Kit 0.18.1 exactly. Upgrade both packages together.
- Move the guides and generated API reference to Astro Starlight. The documentation build checks
  local links, assets and heading anchors in the downloadable site.

## 0.13.4 - 2026-12-26

- Require Account Kit 0.18.0 exactly. Upgrade both packages together.
- Extend the tests for session and actor isolation, concurrent spending and proof expiry.

## 0.13.3 - 2026-12-24

- Require Node.js 24.11.1 or later.
- Require Account Kit 0.17.6 exactly. Upgrade both packages together.
- Fix the README links to the contributing and security guides, and state the exact Node.js floor in the operations and contributor guides.

## 0.13.2 - 2026-12-17

- Require Account Kit 0.17.5 exactly. Upgrade both packages together.
- Share request validation across confirmation and consumption, and refresh build tooling.

## 0.13.1 - 2026-12-11

- Require Account Kit `0.17.4` exactly. Upgrade the packages together.
- Publish the documentation site on GitHub Pages and document recovery after Account Kit commits
  a confirmed write but a post-commit callback fails.

## 0.13.0 - 2026-12-10

- Add a documentation site and generated TypeScript API reference, with local Markdown checks and a documentation build in CI.
- Verify password confirmations on PostgreSQL 16 alongside SQLite, including migration rollback,
  session cascades, and concurrent confirmation spending and pruning (issue #125).

## 0.12.2 - 2026-12-09

- Require Account Kit `0.17.3` exactly. Upgrade the packages together.

## 0.12.1 - 2026-12-07

- Require Account Kit `0.17.2` exactly. Upgrade the packages together.

## 0.12.0 - 2026-12-06

- Require Account Kit `0.17.0` exactly. Upgrade the packages together.
- Refuse issuing or spending a confirmation once the sign-in has been idle for longer than Account
  Kit's `idleExpiry`, even when its stored expiry is later. Account Kit `0.17.0` applies this
  effective idle expiry in `withCurrent`.
- Report, through `NODE_DEBUG`, a policy loader that password-only mode ignores.
- Prune with three index-driven deletes, each committed on its own, instead of one statement that
  scanned the table.
- With the default hash reader, throw a configuration `RuntimeException` when `usersTable` has no
  row with the Account Kit account's ID and email and a stored hash, instead of counting a wrong
  password. The default reader now also reads `usersTable.email`: a custom `UsersAdapter` whose
  table has no `email` column, or stores a different address, must supply `readPasswordHash`.
- Export `PasswordConfirmationsFake` and `PasswordConfirmationsOverrides` from the package root and
  `./types` as well as `./testing`.

## 0.11.1 - 2026-12-02

- Require Account Kit `0.16.0` exactly. Upgrade the packages together.

## 0.11.0 - 2026-12-02

- Require Account Kit `0.15.0` exactly. Upgrade the packages together.

- Prune confirmations after a shorter configured window takes effect. New confirmation tables
  enforce timestamp ordering, and issuance handles backwards clock steps.
- Recheck the original sign-in and commit the confirmation before resetting the wrong-password
  throttle. Guard limiter transitions so late checks leave active blocks and expired counters
  intact.
- Require a policy in the resolved config for direct service construction in required mode.
  Retry failed provider policy loads on later container lookups and skip loaders in password-only
  mode.
- Fall back to the real service for explicit `undefined` fake overrides. Abort configure before
  writing the config or registering the provider when migration placement is refused.

## 0.10.0 - 2026-12-01

### Changed

- **Breaking:** Require Account Kit 0.14.0 exactly. Upgrade the two packages together.
- Update the runnable Starter Examples links to v0.19.0.

## 0.9.0 - 2026-11-30

- **Breaking:** Require `@kevinjohn/adonisjs-account-kit` `0.13.0`.
- **Breaking:** Require a confirmation authorisation policy by default. Keep one existing
  `authorize` callback or provider registration. If the application owns all access checks,
  select `authorization: 'password-only'` and remove any configured or registered policy.
- Proof binding and host authorisation use one deeply frozen canonical request per operation.
  Use the second argument to the protected `withConfirmation` callback as the source for the
  protected write.
- Confirmation IDs contain 128 random bits in the existing 36-character hex-and-hyphen layout.
  Treat IDs as opaque strings without UUID version or variant requirements. Outstanding UUID
  proofs remain usable until expiry subject to the existing spend checks. No schema migration
  is required for this change.

## 0.8.0 - 2026-11-30

- Require `@kevinjohn/adonisjs-account-kit` `0.12.0`.
- Add the `@kevinjohn/adonisjs-confirm-action-with-password/testing` entrypoint exporting
  `fakePasswordConfirmations`, `PasswordConfirmationsFake`, and `PasswordConfirmationsOverrides`
  so tests can install scoped, disposable overrides on the container-managed confirmation service
  without breaking `services/main` or unoverridden methods.
- **Breaking:** Rename the confirmations table column from `sign_in_id` to `account_session_id` to
  match the `account_sessions` table it references. Apply the
  [upgrade migration below](#upgrade-the-confirmations-table-from-070) when upgrading an existing
  table.
- Comment out `authorize` in the generated `config/password_confirmations.ts` stub so registering a
  loader via `PasswordConfirmationAuthorization` works without deleting a line from the generated
  config first.
- Clear the throttle block key alongside the attempt and failure counters on a successful password
  check, so a slow valid verification that outlasts the counting window cannot leave a newly armed
  block behind.
- Normalise `null` `readPasswordHash` and `verifyPassword` options to `undefined` in `defineConfig`,
  and ignore `undefined` keys when merging `throttle` defaults so env-driven partial throttle
  objects do not throw.

### Upgrade the confirmations table from 0.7.0

Create a new migration in your host application with a timestamp after the original confirmations
migration. Set `tableName` to the configured `table` if you use a custom name. Run
`node ace migration:run` as you deploy this release: the earlier release cannot issue or spend
confirmations once the column is renamed, and this release cannot before it.

```ts
import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'password_confirmations'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.renameColumn('sign_in_id', 'account_session_id')
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.renameColumn('account_session_id', 'sign_in_id')
    })
  }
}
```

## 0.7.0 - 2026-11-29

- Require `@kevinjohn/adonisjs-account-kit` `0.11.0`. Custom session guards call
  `authentication.revokeCredential` when signing out.
- Releases reuse the successful `checks.yml` push or manual run for the exact commit on `main` before
  building and validating the release archive.

- **Breaking:** Pass `operation` instead of `action` to `confirmPassword`, `consume` and
  `withConfirmation`, destructure `operation` in `authorize` callbacks, and rename the
  confirmations table column from `action` to `operation` with the
  [upgrade migration below](#upgrade-the-confirmations-table-from-060). Issued confirmations and
  canonical intent hashes remain unchanged.
- **Breaking:** Resolve the confirmation singleton as `password_confirmations.manager` in the
  container. Replace lookups by the old `password_confirmations` name or the
  `PasswordConfirmations` class. Imports from `/services/main` and direct construction still work.
- **Breaking:** In host providers, import `PasswordConfirmationAuthorization` from the package root
  and pass the class to `app.container.make`. This replaces both
  `PasswordConfirmationCallbackRegistry` and `password_confirmations.callbacks`. Pass
  `register(() => authorize)` or `register(async () => authorize)` instead of returning
  `{ authorize }`. A loader with no callback returns `undefined`. Replace
  `PasswordConfirmationCallbacks` with `LoadConfirmationAuthorization` for the loader or
  `AuthorizeConfirmation` for the callback itself.
- **Breaking:** Replace catches for `E_PASSWORD_CONFIRMATION_INVALID_CONFIG` or
  `InvalidPasswordConfirmationsConfigException` with the framework exceptions from
  `@adonisjs/core/exceptions`. `defineConfig`, a non-function loader passed to `register`, and a loader
  returning an invalid callback throw `InvalidArgumentsException`. Missing provider config, a missing
  limiter, conflicting authorization sources, and duplicate or late registration throw `RuntimeException`.
- **Breaking for custom 429 rendering:** Remove any host exception handler branch that only adds `Retry-After` for
  `E_PASSWORD_CONFIRMATION_THROTTLED`. The exception now sets the header and renders the negotiated
  429 itself. To preserve a custom 429 renderer or status page, handle this exception before calling
  `super.handle()` and set `Retry-After` from its `retryAfterSeconds` property.

### Upgrade the confirmations table from 0.6.0

Create a new migration in your host application with a timestamp after the original confirmations
migration. Set `tableName` to the configured `table` if you use a custom name. Run
`node ace migration:run` as you deploy this release: the earlier release cannot issue or spend
confirmations once the column is renamed, and this release cannot before it.

```ts
import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'password_confirmations'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.renameColumn('action', 'operation')
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.renameColumn('operation', 'action')
    })
  }
}
```

## 0.6.0 - 2026-11-25

- Require Account Kit `0.8.0` exactly.
- **Breaking:** The five exceptions with a fixed message (`E_PASSWORD_CONFIRMATION_REQUIRED`,
  `_DENIED`, `_STALE`, `_FORBIDDEN` and `_SESSION_REGISTRY_REQUIRED`) take no constructor arguments.
  A caller can no longer change their `code`, `status` or message; code that passed a message or
  options to one of them no longer type-checks.

## 0.5.0 - 2026-11-24

- Require Account Kit `0.7.0` exactly.
- Use the existing `E_PASSWORD_CONFIRMATION_*` exports at package exception throw sites and show
  how to catch them through the public `errors` namespace. All previous exports remain available.
- Add type-checked usage examples to the configuration helper, confirmation service and callback
  registry API documentation.

## 0.4.1 - 2026-11-24

- Clarify setup helper names, duration conversion and the authorization callback loader.
- Document how callback registration handles an omitted value and an untyped null value.
- Require Account Kit `0.6.1` exactly.

## 0.4.0 - 2026-11-23

- Require Account Kit 0.6.0.
- `authorize` can be registered from an application provider through the
  `password_confirmations.callbacks` container binding (`PasswordConfirmationCallbackRegistry`,
  `register(factory)`), so the config file need not import application code. Setting it in both the
  config and the registry throws `E_PASSWORD_CONFIRMATION_INVALID_CONFIG` naming `authorize`; a
  second registration, or one after the service is first resolved, throws the same error. With
  neither, confirmations still allow.
  Type change: `defineConfig` now leaves `authorize` unset when it is not given, so
  `ResolvedPasswordConfirmationsConfig.authorize` is optional. A `PasswordConfirmations` built
  directly from such a config still allows.

## 0.3.3 - 2026-11-23

- Correction to 0.2.2: that release also changed the public `KitContext` type to Account Kit's
  `CurrentAccountContext`, and the service calls `readCredentialRevision()` on it. A host that
  builds the context itself instead of passing the one `withCurrent` gives gets a compile error, or
  a failure at spend when untyped. Never construct one.
- Configure that cannot place the migration (several migration paths, or a new file that would
  not sort last) now still writes the config and registers the provider, skips the migration, logs
  the refusal with the stub path and exits with code 1. With several paths it first looks for an
  existing confirmations migration in all of them. The README documents the manual migration.
- A configure rerun no longer warns that a config relying on the default table names does not
  match the default flags.
- `defineConfig` refuses wrong JavaScript types when the config is defined rather than at first
  use: a config that is not an object, table names that are not strings, callbacks that are not
  functions and a `throttle` that is neither an object nor `false`, each with
  `E_PASSWORD_CONFIRMATION_INVALID_CONFIG` naming the key. Absent options keep their defaults; a
  duration that fails to parse keeps the parser's error as `cause`.
  Behaviour change for untyped configs: a `throttle` of `true` or another non-object value, an
  array `throttle`, and a falsy `readPasswordHash` such as `false` previously ran with the defaults
  and now stop the application at load. The published types already forbid these values.

## 0.3.2 - 2026-11-23

- Require Account Kit 0.5.2.

## 0.3.1 - 2026-11-22

- Require Account Kit 0.5.1.
- Use Lucid migration discovery when configuring confirmations. Preserve existing migration paths
  and place a new confirmations migration after the existing migration sequence.

## 0.3.0 - 2026-11-21

- Require Account Kit 0.5.0.
- Document and verify the package user stories and implementation flows.

- Use the primary Lucid connection's migration directory during configure, refuse ambiguous paths,
  and report non-missing inspection errors without overwriting existing files.
- Export `PasswordConfirmationsDependencies` from `./types` as well as the existing root import.
- Clarify password proof versus resource permission, document the host `Retry-After` integration,
  and link the secure-note browser examples. Existing confirmation bindings and deadlines are unchanged.
- Gate release archives on independent SQLite consumers using TypeScript 5.9.3 and 6.0.3.

## 0.2.2 - 2026-11-21

- Read the live credential revision through Account Kit's callback context inside the existing
  authenticated transaction, instead of querying the Kit's `credentials_changed_at` column directly.
- Require Account Kit 0.4.2.

## 0.2.1 - 2026-11-19

- Accept Account Kit credential objects with a getter-backed revision. Confirmation revocation
  still follows Account Kit's sign-in and credential changes.
- Require Account Kit 0.4.1 and verify that separate application instances share throttling state
  when configured to use the same limiter store.
- Document the confirmations table migration from 0.1.1. The 0.2.1 patch adds no new schema change.
- Check literal formatter filenames, clean up timed-out check processes, and require a valid archive
  digest before publishing.

## 0.2.0 - 2026-11-17

- The README covers resource authorization in the transfer example, the low-level `consume` call,
  what `intent` binds, separate `Origin` and `Sec-Fetch-Site` checks, shared limiter storage, a
  host-throttling example that keeps only wrong passwords, the two Kit verifier signatures,
  retry-safe callbacks, committed-error recovery, custom session guard wiring and configure reruns.

- Breaking: the confirmations table has a new NOT NULL `expires_at` column holding the deadline
  returned by `confirmPassword`. Spend, issue-time cleanup and `prune()` use it, so a longer
  `window` configured later cannot revive a confirmation; a shorter one still applies at once.
  New installs get the column from `configure`. If your original migration has already run, use
  the [upgrade migration below](#upgrade-the-confirmations-table-from-011).
- Breaking: the account block now needs `throttle.requests` completed wrong passwords. Checks
  still in flight, and checks whose verifier threw, no longer count towards it. The block is kept
  under its own limiter key for exactly `blockDuration`, so a refund cannot open it and a refused
  retry cannot extend it.
- The limiter keys are derived from a SHA-256 of the account id (at most 95 characters), so a long
  string id fits the limiter's database store. Counters and blocks in place at upgrade are not
  carried over.
- `confirmPassword` copies its `CurrentAccountInput` on entry and refuses to issue for an account
  other than the one whose password it checked, so a host that refreshes that object in place
  cannot move issuance onto another sign-in.
- `configure` warns when an existing config or migration does not match the flags of a rerun. It
  still leaves both files unchanged.

- `confirmPassword` refuses an account Account Kit reports as passwordless (`hasPassword: false`)
  even when a hash is stored, as the Kit's login does. It counts as a wrong password.
- `defineConfig` rejects a `throttle.duration` or `throttle.blockDuration` that is not a duration of
  at least one second. Before, the value failed later inside the limiter, or a sub-second value
  created a counter that never expired.
- When the password verifier throws and the attempt refund also fails, `confirmPassword` rejects
  with an `AggregateError` holding both, with the verifier error as `cause`. Before, the refund
  error replaced the verifier error.

- Require Account Kit `0.4.0` exactly. The three Kit storage details this package reads are
  unchanged in 0.4.0: the coupling canary and the revocation suite pass against it.

### Upgrade the confirmations table from 0.1.1

Create a new migration in your host application with a timestamp after the original confirmations
migration. Set `tableName` to the configured `table` if you use a custom name. Run
`node ace migration:run` before deploying the 0.2.0 service.

```ts
import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'password_confirmations'

  async up() {
    this.defer(async (db) => {
      await db.from(this.tableName).delete()
    })
    this.schema.alterTable(this.tableName, (table) => {
      table.bigInteger('expires_at').notNullable().defaultTo(0)
      table.index(['expires_at'])
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropIndex(['expires_at'])
      table.dropColumn('expires_at')
    })
  }
}
```

## 0.1.1 - 2026-11-10

- Require Account Kit `0.3.4` exactly. Account Kit 0.3.4 changes only its examples and tooling, so
  the three Kit storage details this package reads are unchanged.

## 0.1.0 - 2026-11-08

First release, for Account Kit 0.3.3 exactly.

- `confirmPassword()` checks the current password and issues a single-use confirmation. The hash
  runs outside the Kit account lock.
- `withConfirmation()` / `consume()` spend it inside the caller's `withCurrent` transaction, so the
  confirmation and the change commit or roll back together.
- Each confirmation is bound to the sign-in, the live credential revision, the action, the scope and
  the exact request. The window defaults to 5 minutes.
- Host `authorize` sees only action, scope and request; unsafe integers in a request are refused.
- A per-account wrong-password throttle reserves an attempt before hashing.
- `node ace configure` writes the config, the `password_confirmations` migration (or `--table`) and
  the provider. `prune()` removes spent and expired confirmations.
