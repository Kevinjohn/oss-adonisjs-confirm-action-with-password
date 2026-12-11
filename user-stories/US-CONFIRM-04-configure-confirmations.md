# US-CONFIRM-04 — Configure confirmation storage and provider

As an application operator, I want to install the provider and storage so that confirmation operations can run with their Account Kit dependencies.

**Status:** Operator.
**Access:** Application operator configures Account Kit first, using Assembler for codemods, registers package provider and runs migrations. Configure does not detect the session store; the application needs a server-side session store for the sign-out guarantee ([US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md), [README requirements](../README.md#supported-adonisjs-versions)).
**Entry:** `node ace configure @kevinjohn/adonisjs-confirm-action-with-password`.
**Documentation:** [Install](../README.md#install)
**Source:** [`configure`](../configure.ts)
**Coverage:** [`tests/configure.spec.ts`](../tests/configure.spec.ts)

## Acceptance criteria

- Configure accepts these storage options:

| Option           | Control    | Required/default/conditions                                                                                       |
| ---------------- | ---------- | ----------------------------------------------------------------------------------------------------------------- |
| `--users-table`  | CLI option | Optional; defaults to `users`; must be a plain SQL identifier matching `[A-Za-z_][A-Za-z0-9_]*`.                  |
| `--user-id-type` | CLI option | Optional; `integer` (default), `string` or `uuid`; selects the generated migration's user ID column type.         |
| `--table`        | CLI option | Optional; defaults to `password_confirmations`; must be a plain SQL identifier matching `[A-Za-z_][A-Za-z0-9_]*`. |

- Configure creates missing config and migration files and registers the provider; it preserves existing config and migrations. An earlier or equal existing migration triggers a warning. Fix ordering before migrating. Invalid option values and non-missing inspection failures prevent those writes. It uses the primary Lucid connection's single migration path or AdonisJS's migration directory if not set. With multiple primary migration paths it looks for an existing confirmations migration in all of them. It preserves existing Lucid migration identities, including nested paths. A new migration goes next to the last Lucid-discoverable migration and must sort after it. If the paths are ambiguous with no existing migration, or the placement is unsafe, configure logs an error naming the stub and exits with code 1 before writing files or registering the provider. [Install the migration manually](../README.md#install-the-migration-manually) and rerun configure. If Lucid has no Account Kit `account_sessions` migration, configure logs a warning and continues. Interrupted writes remain recoverable using the [setup guidance](../README.md#install).
- `config/password_confirmations.ts` (`defineConfig`) accepts these options:

| Option             | Control                | Required/default/conditions                                                                                                                                                                                                                                                                                                                          |
| ------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `window`           | Duration string/number | Optional; default `5m`; must parse to a positive safe-integer number of milliseconds.                                                                                                                                                                                                                                                                |
| `table`            | Config string          | Optional; default `password_confirmations`; plain SQL identifier; must match the generated migration.                                                                                                                                                                                                                                                |
| `usersTable`       | Config string          | Optional; default `users`; plain SQL identifier.                                                                                                                                                                                                                                                                                                     |
| `readPasswordHash` | Callback               | Optional; receives `userId` and `trx`; default reads the `password` column of the `usersTable` row whose `id` and `email` match the account, through the Kit transaction, and throws `RuntimeException` when the row is absent, has another email or lacks a string password. A custom reader returns hash or null; null counts as a wrong password. |
| `verifyPassword`   | Callback               | Optional; receives hash and password; default is the application's hash service; return false for a wrong password.                                                                                                                                                                                                                                  |
| `authorization`    | Config string          | Defaults to `'required'`. Choose `'password-only'` when the host handles access checks separately and supplies no policy.                                                                                                                                                                                                                            |
| `authorize`        | Callback               | Required by default at service resolution. Supply it here or register it from a host provider. Receives the context and frozen canonical request. See [US-CONFIRM-09](US-CONFIRM-09-register-authorization.md).                                                                                                                                      |
| `throttle`         | Object or `false`      | Optional; defaults 5 `requests`, `duration` `'1 minute'`, `blockDuration` `'20 minutes'`; `requests` must be a positive safe integer and each duration must parse to a positive safe-integer number of seconds; `false` turns it off.                                                                                                                |

- `defineConfig` refuses wrong JavaScript types when the config loads, with `InvalidArgumentsException` naming the key: a config that is not an object, table names that are not strings, callbacks that are not functions and a `throttle` that is neither an object nor `false`. Top-level `undefined` and `null` use the option defaults where supplied. Within the throttle object, omitted or `undefined` fields use their defaults and `null` fields fail validation. A missing `authorize` stays unset during config validation. Invalid modes and `'password-only'` with an inline policy are rejected. A duration that fails to parse keeps the parser's error as `cause`. [Config validation](../src/define_config.ts) · [Spec](../tests/define_config.spec.ts)
- Throttling needs `@adonisjs/limiter` registered unless `throttle` is `false`; otherwise constructing the service fails with `RuntimeException`. The provider refuses a config object without `windowMs` before resolving the authorisation loader.
- The provider lazily binds `password_confirmations.manager` to Account Kit, Lucid and application hash/limiter dependencies. The `services/main` default export resolves that same manager at app boot. `windowMs` exposes the resolved window in milliseconds. Direct construction takes the dependencies in the public type, including a fallback verifier and optional clock. HTTP routes, cross-site protection and response mapping remain host-owned.
- Custom `readPasswordHash` and `authorize` callbacks use only their supplied transaction and avoid side effects: Account Kit may retry them. Authorisation treats the intent as read-only.

- A host using string user IDs can add its own foreign key and cascade rules for resource scope. The host compatibility fixture checks isolation across scopes and continued spending on the surviving scope. The package leaves resource ownership and authorisation to the host. [Host compatibility](../tests/host_compatibility.spec.ts)

- A fresh migration uses `account_session_id`, cascades on account or session deletion and stores integer epoch milliseconds for confirmation timestamps. On PostgreSQL, the migration and service constructor reject confirmation table names longer than 63 bytes. The [migration stub](../stubs/migrations/create_password_confirmations_table.stub) keeps Knex’s conventional names where they fit and derives explicit names for longer indexes and foreign keys. See [US-CONFIRM-07](US-CONFIRM-07-upgrade-confirmation-storage.md) before deploying against a table using `sign_in_id`.

## User flow

```mermaid
flowchart TD
    A["Operator installs Account Kit"] --> B["Run package configure"]
    B --> K{"Configuration succeeds and migration order is correct?"}
    K -->|No| Q["Correct options or files; place the stub manually if automatic placement failed"]
    Q --> B
    K -->|Yes| M["Run migrations"]
    M -->|Migration fails| Q
    M -->|Migration succeeds| C["Configure a policy or explicitly choose password-only and enforce permissions in host routes"]
    C --> C1["Implement host cross-site and throttle rules"]
    C1 --> D["Feature is ready for host routes"]
```

## Code flow

Scope: setup path; HTTP request validation, cross-site protection and response mapping remain host-owned.

```mermaid
flowchart TD
    A["configure(command) reads storage flags and defaults"] --> B{"Identifiers and user ID type valid?"}
    B -->|No| C["Report invalid flags and write no files"]
    B -->|Yes| R{"Lucid inventory readable, no matching JSON migration and at most one confirmations migration?"}
    R -->|No| R2["Report ambiguity or inspection path; no writes"]
    R -->|Yes| S{"Existing migration, or one path and a safe destination?"}
    S -->|No| S2["Log refusal naming the stub and exit 1 before any writes"]
    S -->|Yes| W["Warn if existing config or migration differs from flags"]
    W --> D["Write config only when absent"]
    D --> B2{"Account Kit sessions migration present?"}
    B2 -->|No| B3["Log warning; continue"]
    B2 -->|Yes| N{"Existing confirmation migration?"}
    B3 --> N
    N -->|Yes| P["Keep migration; warn if before/equal to sessions migration"]
    N -->|No, safe destination| M["Write migration next to, and ordered after, the last Lucid entry"]
    P --> E
    M --> E["Register provider"]
    E --> F{"At app configuration load, defineConfig validates options including authorisation mode and inline policy?"}
    F -->|No| G1["InvalidArgumentsException; config load fails"]
    F -->|Yes| G{"Config has windowMs on singleton resolution?"}
    G -->|No| G2["RuntimeException; service not constructed"]
    G -->|Yes| R3["Resolve authorisation configuration as in US-CONFIRM-09"]
    R3 -->|Error| X1["Service resolution rejects"]
    R3 -->|Success| G4{"Dependencies available and constructor accepts PostgreSQL table name and limiter setup?"}
    G4 -->|Dependency or constructor error| X1
    G4 -->|Success| G3["Container returns PasswordConfirmations singleton"]
    G3 --> H["Host routes resolve manager directly or through booted services/main default export"]
```

**Code references:** [Configure and migration inspection](../configure.ts), [SQL identifier rule](../src/sql_identifier.ts), [config types](../src/types.ts), [config validation](../src/define_config.ts), [provider](../providers/password_confirmations_provider.ts), [service export](../services/main.ts), [provider requirements](../src/password_confirmations.ts), [migration stub](../stubs/migrations/create_password_confirmations_table.stub)
