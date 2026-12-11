# Reference

See the [reviewed source and peer revisions](README.md). This review covers package implementation, configuration and release entry points. Tests and examples provide supporting evidence; no separate demo application is included in this repository.

## Actors and boundaries

- **Signed-in account holder**: an application user whose current Account Kit sign-in is represented by `CurrentAccountInput`. The package supports Account Kit 0.17.3 using the session strategy with session management on a server-side session store ([README requirements](../README.md#supported-adonisjs-versions)); access-token authentication has no registered sign-in row and is refused.
- **Host application**: owns routes, request validation, cross-site request defences, UI, operation/resource naming (`operation`/`scope`), authorisation in [`authorize`](US-CONFIRM-09-register-authorization.md), the exact `intent`, and any throttle route when package throttling is disabled. The package does not provide a browser UI or endpoints.
- **Operator**: installs and configures the provider and migration, supplies host callbacks, schedules pruning and handles confirmed-write recovery.
- **Application test author**: uses the container-managed confirmation service in an application test.
- **Package maintainer**: exercises the packed candidate or runs the release gate and publication workflow.

## Shared source map

- Public exports: root [`index.ts`](../index.ts) and [`/types`](../src/types.ts); service singleton [`/services/main`](../services/main.ts) and container provider [`/password_confirmations_provider`](../providers/password_confirmations_provider.ts).
- Configuration: [`src/define_config.ts`](../src/define_config.ts), [`src/types.ts`](../src/types.ts), [`configure.ts`](../configure.ts).
- Callback registration and dependency resolution: [authorization loader](../src/authorization.ts), [provider](../providers/password_confirmations_provider.ts).
- Issuance, spending and pruning: [`src/password_confirmations.ts`](../src/password_confirmations.ts).
- Account Kit 0.17.3 [current account and sign-in checks](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/authentication.ts#L344-L381), [transaction and post-commit handling](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/transaction.ts): See [the Kit transaction and sign-in boundary](#kit-transaction-and-sign-in-boundary).
- Account Kit session and credential invalidation integration: package contract and evidence in [README](../README.md#key-boundaries) and [`tests/revocation.spec.ts`](../tests/revocation.spec.ts).
- User instructions: [README usage and host rules](../README.md#quick-example), [throttling configuration](../README.md#configuration-and-host-contracts), [origin guidance](../README.md#key-boundaries). No interactive guide or built-in route exists.

## Effective session idle expiry

This applies to [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md) issuance and [US-CONFIRM-02](US-CONFIRM-02-spend-confirmation.md) spending.

Account Kit `0.17.3`, at [tag commit `1057020503e4035a7d70e6318c05027206b6a120`](https://github.com/Kevinjohn/oss-adonisjs-account-kit/commit/1057020503e4035a7d70e6318c05027206b6a120), refuses a tracked session at its effective deadline: the earlier of stored `expires_at` and `last_seen_at + idleExpiry`, then clamped by `absoluteExpiry` ([calculation](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/session_expiry.ts#L22-L36), [session refusal](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/session_tracking.ts#L57-L76)). A session idle for longer than `idleExpiry` is refused even when its stored `expires_at` is still in the future. The idle-expiry cases in [`tests/revocation.spec.ts`](../tests/revocation.spec.ts) exercise that behaviour at both issuance checks and before spending.

Status records source availability, not test execution. `Current` means the API can be called when the stated Account Kit and host conditions hold; tests are linked as evidence only.

## Kit transaction and sign-in boundary

`withCurrent(input, run)` locks and loads the account, compares the session revision, checks the registered session for the supplied handle and account against its [effective deadline](#effective-session-idle-expiry), and applies configured `canAccess`. Its locked path rechecks the sign-in under a row lock on supported non-SQLite engines. SQLite serializes writers through Kit's transaction engine. Before calling `run`, Kit can refresh the session idle deadline subject to its absolute deadline. The callback receives `account`, `signInId`, `trx` and `readCredentialRevision()`. `withCurrent` does not independently require email verification. The host can impose that condition in policy. [Account and session checks](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/authentication.ts#L59-L142), [registry expiry and touch](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/session_tracking.ts#L57-L104).

With bearer tokens, Kit can authenticate a current token and still supply no registry `signInId`. The package requires that ID for issue and spend. A session with tracking disabled likewise supplies none. In the supported session path, keep writes in `trx` and callbacks safe to rerun: Kit can retry SQLite work before a known commit and can report a failure after committing. [Kit callback](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/authentication.ts#L363-L381), [transaction engine](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/transaction.ts).

## Availability definitions

- **Current:** exposed under stated account, session, configuration and host conditions; not a test result.
- **Hidden:** implementation remains but its ordinary entry or trigger is unavailable.
- **Removed:** historical capability has no current product entry.
- **Demo:** available only in a named demo context.
- **Operator:** installation, hosting, cleanup or recovery outside an ordinary application journey.
- **Planned:** an agreed target without an ordinary implemented journey.

See the portable [story template](TEMPLATE.md) for the complete writing and diagram maintenance rules.

## Operational evidence

- HTTP error negotiation and account-wide throttling are exercised by [throttle tests](../tests/throttle.spec.ts) and [shared-store host tests](../tests/host_compatibility.spec.ts).
- A previously applied migration is exercised by the [schema upgrade fixture](../tests/schema_upgrade.spec.ts).
- The [release gate](../bin/release_check.sh) runs the [installed host](../tests/fixtures/packed_consumer/host.ts) through the [locked SQLite consumer runner](../bin/test_packed_consumer.mjs). The [compatibility consumer runner](../bin/test_consumer.ts) uses the same host assertions with additional peer and database combinations.

## Capability inventory

- Installation, migration placement, provider resolution, configuration defaults, hash callbacks and the `windowMs` accessor map to [US-CONFIRM-04](US-CONFIRM-04-configure-confirmations.md). Direct construction uses the dependencies in [types](../src/types.ts); the provider supplies the application hash service, Kit, database and optional limiter.
- Issuing, canonical request binding, password verification and issuing-time cleanup map to [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md); spending through `withConfirmation` or `consume` maps to [US-CONFIRM-02](US-CONFIRM-02-spend-confirmation.md). Account Kit lifecycle invalidation maps to [US-CONFIRM-03](US-CONFIRM-03-revoke-confirmations.md).
- Scheduled deletion maps to [US-CONFIRM-05](US-CONFIRM-05-prune-confirmations.md), limiter refusal and recovery to [US-CONFIRM-06](US-CONFIRM-06-recover-from-throttling.md), migration of existing storage to [US-CONFIRM-07](US-CONFIRM-07-upgrade-confirmation-storage.md), archive verification to [US-CONFIRM-08](US-CONFIRM-08-verify-release-archive.md), and registry/config policy selection to [US-CONFIRM-09](US-CONFIRM-09-register-authorization.md). Public exception exports support these actions; they are not separate user outcomes.

- Confirmed-write recovery is covered by [US-CONFIRM-11](US-CONFIRM-11-recover-confirmed-write.md). Isolated consumer compatibility verification and cleanup are covered by [US-CONFIRM-12](US-CONFIRM-12-check-consumer-compatibility.md).
- The public `/testing` entry exports `fakePasswordConfirmations` and its handle and overrides types. Those types are also available from the root and `/types`. The scoped service override maps to [US-CONFIRM-10](US-CONFIRM-10-fake-confirmations.md).
