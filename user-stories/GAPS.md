# Decision gaps

## Resolved guide discrepancy

**Fixed.** The [README recovery guidance](../README.md#errors) now distinguishes the password
snapshot, confirmation issuance and protected spend. A post-commit failure at the snapshot ends
[issuance](../src/password_confirmations.ts#L190) before verification or insertion.
[US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md) traces the two issuance transactions.
[US-CONFIRM-02](US-CONFIRM-02-spend-confirmation.md) distinguishes a rollback from a post-commit
error that requires reconciling the stored result before retrying.

## Guide discrepancy

The [error table](../README.md#errors) describes `E_PASSWORD_CONFIRMATION_THROTTLED` as too many wrong passwords. The [admission path](../src/password_confirmations.ts) also returns it when in-flight reservations saturate the budget before wrong checks complete. [US-CONFIRM-06](US-CONFIRM-06-recover-from-throttling.md) records both cases. The guide wording remains for a separate documentation decision; no implementation change is implied.

The earlier lifecycle guide section is no longer present in the current README. The [revocation spec](../tests/revocation.spec.ts) supplies evidence for the cases recorded in [US-CONFIRM-03](US-CONFIRM-03-revoke-confirmations.md), while the [README](../README.md#key-boundaries) states the session boundary. Whether to restore detailed lifecycle and custom guard guidance in the guide remains open.

## Release integration at 5d5d07a

The Account Kit v0.16.0 integration uses its locked current-account path. It checks the registry deadline and refreshes session activity before the confirmation callback, while the callback still requires a registry ID. [Shared transaction path](REFERENCE.md#kit-transaction-and-sign-in-boundary), [US-CONFIRM-03](US-CONFIRM-03-revoke-confirmations.md).

## Retained boundaries

| Boundary          | Source contract                                                                                                                                                     | Current implementation                                                                                | Catalogue treatment                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Origin / CSRF     | [README host rules](../README.md#key-boundaries) require origin checks or CSRF protection before issuance.                                                          | Service has no HTTP route and does not inspect request origin.                                        | US-CONFIRM-01 assigns this check to the host; it does not claim package enforcement.                           |
| Throttling        | [README configuration](../README.md#configuration-and-host-contracts) specifies limiter defaults and the host obligation when `throttle: false`.                    | Service uses the application's `@adonisjs/limiter` manager, or no built-in limiter.                   | US-CONFIRM-01 records the required host throttle when disabled.                                                |
| Cleanup cadence   | [README usage](../README.md#quick-example) tells the host to schedule pruning.                                                                                      | `prune()` exists; no scheduler/command is included.                                                   | US-CONFIRM-05 assigns cadence to the operator.                                                                 |
| Database evidence | [README requirements](../README.md#supported-adonisjs-versions) records SQLite and PostgreSQL 16 integration coverage.                                              | Tests exercise both drivers, including PostgreSQL schema constraints, rollback and concurrent writes. | Stories limit the verified-dialect claim to these tested drivers and cases.                                    |
| Session store     | [README requirements](../README.md#supported-adonisjs-versions) requires a server-side session store; the cookie store keeps a copied session alive after sign-out. | Package does not detect the store type.                                                               | US-CONFIRM-01 lists it under Access; US-CONFIRM-02, 03 and 04 reference it; no package enforcement is claimed. |

The package throttle exception sets the retry header and renders the negotiated response through AdonisJS. A host overriding that rendering owns both. [US-CONFIRM-06](US-CONFIRM-06-recover-from-throttling.md) covers this boundary. Existing hosts select the [schema upgrades](US-CONFIRM-07-upgrade-confirmation-storage.md) by table columns. The deadline upgrade clears proofs. The operation and account session column renames preserve stored rows. The isolated installed-consumer gate exercises SQLite and specific compiler versions; the workflow also requires passing SQLite and PostgreSQL 16 suite jobs, as recorded in [US-CONFIRM-08](US-CONFIRM-08-verify-release-archive.md).
