# Configuration

The configure command creates `config/password_confirmations.ts`. `defineConfig` validates settings and fills defaults. The default table names must match the generated migration and the Account Kit user table.

| Option             | Default                            | Contract                                                                                                                                                                                 |
| ------------------ | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `window`           | `'5m'`                             | Duration string or whole milliseconds from password verification to expiry. Existing stored deadlines do not move when the window is lengthened; shortening it applies to existing rows. |
| `table`            | `'password_confirmations'`         | SQL identifier for the confirmation table; align it with the migration.                                                                                                                  |
| `usersTable`       | `'users'`                          | Account Kit users table; align it with the migration.                                                                                                                                    |
| `readPasswordHash` | built-in reader                    | Optional `(userId, trx)` reader for custom user/hash storage. It must use the supplied transaction and return the hash or `null`.                                                        |
| `verifyPassword`   | application hash service           | Optional `(hashedPassword, password)` comparison. Return `false` for a wrong or malformed password; thrown errors are infrastructure failures.                                           |
| `authorization`    | `'required'`                       | Set to `'password-only'` only when the host enforces authorisation separately.                                                                                                           |
| `authorize`        | none                               | Required policy, configured here or loaded through `PasswordConfirmationAuthorization`. Only literal `true` permits the request.                                                         |
| `throttle`         | 5 attempts/minute, 20-minute block | Set requests, duration and block duration. `false` disables package throttling; the host must throttle before password hashing.                                                          |

## Custom password storage

The default hash reader reads the `password` column from the configured users table, matching both the account ID and email within the Account Kit transaction. It expects a string hash. If a custom `UsersAdapter` stores hashes elsewhere or the table has no `email` column, provide a reader. A reader returning `null` counts as a wrong password and consumes throttle budget. The adapter must report `hasPassword: true` for a password to be read.

```ts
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

Use the same pure hash comparison as the Account Kit adapter. Account Kit verifies under lock; this package reads the hash under lock, verifies outside the transaction, then rechecks before issuing.

## Authorisation

The default mode is `'required'`. Provide `authorize` in the config or register a loader from a host provider before the service first resolves. The callback runs during the password snapshot, at issuance, and at spend under the Account Kit lock; it may run again if SQLite retries a transaction. Keep it database-only on the supplied transaction. Request-bound state such as impersonation is not part of the Account Kit context, so check that state in the route before password confirmation and before spending.

```ts
import { defineConfig } from '@kevinjohn/adonisjs-confirm-action-with-password'

export default defineConfig({
  authorize: async ({ account, trx }, { scope }) =>
    Boolean(await trx.from('companies').where({ id: scope, owner_id: account.id }).first()),
})
```

Alternatively, a provider can register the loader through the `PasswordConfirmationAuthorization` container binding. Register it before a provider whose `boot()` resolves `services/main`. Configuring and registering a policy at once is an error. A loader that fails can be retried on a later container lookup, but an import of `services/main` resolves once after boot and remains failed until process restart.

Choose `authorization: 'password-only'` only when the application checks permission separately, including inside the protected transaction. This mode rejects an inline policy and does not invoke a registered loader.

## Throttling and input binding

By default, each account has five attempt slots per minute. A check reserves a slot before hashing, so a burst can exhaust the budget while checks are still running. Only five completed wrong attempts within the window trigger the 20-minute block. Register the limiter provider and use a shared store across app processes. Setting `throttle: false` transfers the responsibility to the host route; reserve attempts before hashing.

`operation` and `scope` are strings. `intent` must be JSON-compatible and is snapshotted when each method starts: plain objects contribute enumerable string keys, arrays contribute elements, and `-0` is normalised to `0`. Bind only small operation inputs such as IDs, amounts or a digest. The canonical request is passed to the policy and protected callback. Confirmation IDs are opaque strings; do not validate them as UUIDs.
