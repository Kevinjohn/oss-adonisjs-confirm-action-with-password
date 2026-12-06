# Reference

Package source baseline: `5d5d07ad884529822097f4e42e93d53ec70fa443` (v0.11.1). This review covers package implementation, configuration and release entry points. Tests and examples provide supporting evidence; no separate demo application is included in this repository.

## Actors and boundaries

- **Signed-in account holder**: an application user whose current Account Kit sign-in is represented by `CurrentAccountInput`. The package supports Account Kit 0.16.0 using the session strategy with session management on a server-side session store ([README requirements](../README.md#supported-adonisjs-versions)); access-token authentication has no registered sign-in row and is refused.
- **Host application**: owns routes, request validation, cross-site request defences, UI, operation/resource naming (`operation`/`scope`), authorisation in [`authorize`](US-CONFIRM-09-register-authorization.md), the exact `intent`, and any throttle route when package throttling is disabled. The package does not provide a browser UI or endpoints.
- **Operator**: installs/configures the provider and migration, supplies host callbacks, and schedules pruning.

## Shared source map

- Public exports: root [`index.ts`](../index.ts) and [`/types`](../src/types.ts); service singleton [`/services/main`](../services/main.ts) and container provider [`/password_confirmations_provider`](../providers/password_confirmations_provider.ts).
- Configuration: [`src/define_config.ts`](../src/define_config.ts), [`src/types.ts`](../src/types.ts), [`configure.ts`](../configure.ts).
- Callback registration and dependency resolution: [authorization loader](../src/authorization.ts), [provider](../providers/password_confirmations_provider.ts).
- Issuance, spending and pruning: [`src/password_confirmations.ts`](../src/password_confirmations.ts).
- Account Kit 0.16.0 [current account and sign-in checks](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/354d2c10ce6b8c2fb1125003dab86ccbacbc2328/src/authentication.ts#L318-L355), [transaction and post-commit handling](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/354d2c10ce6b8c2fb1125003dab86ccbacbc2328/src/transaction.ts): See [the Kit transaction and sign-in boundary](#kit-transaction-and-sign-in-boundary).
- Account Kit session and credential invalidation integration: package contract and evidence in [README](../README.md#key-boundaries) and [`tests/revocation.spec.ts`](../tests/revocation.spec.ts).
- User instructions: [README usage and host rules](../README.md#quick-example), [throttling configuration](../README.md#configuration-and-host-contracts), [origin guidance](../README.md#key-boundaries). No interactive guide or built-in route exists.

## Targeted integration review: effective session idle expiry

This targeted refresh is pinned to confirmation-package preparation head [`78e6115f7f4e90783af1b5331926bca07e23b57b`](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/commit/78e6115f7f4e90783af1b5331926bca07e23b57b). It covers [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md) issuance and [US-CONFIRM-02](US-CONFIRM-02-spend-confirmation.md) spending only.

The published dependency remains Account Kit `0.16.0`, at [source commit `354d2c10ce6b8c2fb1125003dab86ccbacbc2328`](https://github.com/Kevinjohn/oss-adonisjs-account-kit/commit/354d2c10ce6b8c2fb1125003dab86ccbacbc2328). That release checks a tracked session's stored `expires_at`, clamped by `absoluteExpiry`; it does not derive an additional idle deadline from `last_seen_at` ([published `requireLiveSession`](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/354d2c10ce6b8c2fb1125003dab86ccbacbc2328/src/session_tracking.ts#L57-L76)). The package's published peer and development pins remain unchanged.

The unpublished candidate at [Account Kit source commit `a9405ec295f9375bdd28c70644a2abfab6c0794f`](https://github.com/Kevinjohn/oss-adonisjs-account-kit/commit/a9405ec295f9375bdd28c70644a2abfab6c0794f) computes an effective session deadline from the earlier of stored expiry and `last_seen_at + idleExpiry`, then applies `absoluteExpiry` ([calculation](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/a9405ec295f9375bdd28c70644a2abfab6c0794f/src/session_expiry.ts#L22-L36), [session refusal](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/a9405ec295f9375bdd28c70644a2abfab6c0794f/src/session_tracking.ts#L57-L76)). Candidate-only cases in [`tests/revocation.spec.ts`](../tests/revocation.spec.ts) exercise that behaviour at both issuance checks and before spending. These cases are opt-in with `ACCOUNT_KIT_CANDIDATE_SHA=a9405ec295f9375bdd28c70644a2abfab6c0794f`; candidate evidence does not establish a published-release contract.

Status records source availability, not test execution. `Current` means the API can be called when the stated Account Kit and host conditions hold; tests are linked as evidence only.

## Kit transaction and sign-in boundary

`withCurrent(input, run)` locks and loads the account, compares the session revision, checks the registered session for the supplied handle and account, and applies configured `canAccess`. Its locked path rechecks the sign-in under a row lock on supported non-SQLite engines. SQLite serializes writers through Kit's transaction engine. Before calling `run`, Kit can refresh the session idle deadline subject to its absolute deadline. The callback receives `account`, `signInId`, `trx` and `readCredentialRevision()`. `withCurrent` does not independently require email verification. The host can impose that condition in policy. [Account and session checks](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/354d2c10ce6b8c2fb1125003dab86ccbacbc2328/src/authentication.ts#L56-L132), [registry expiry and touch](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/354d2c10ce6b8c2fb1125003dab86ccbacbc2328/src/session_tracking.ts#L57-L104).

With bearer tokens, Kit can authenticate a current token and still supply no registry `signInId`. The package requires that ID for issue and spend. A session with tracking disabled likewise supplies none. In the supported session path, keep writes in `trx` and callbacks safe to rerun: Kit can retry SQLite work before a known commit and can report a failure after committing. [Kit callback](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/354d2c10ce6b8c2fb1125003dab86ccbacbc2328/src/authentication.ts#L337-L355), [transaction engine](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/354d2c10ce6b8c2fb1125003dab86ccbacbc2328/src/transaction.ts).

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
- The [release gate](../bin/release_check.sh) runs the [installed host](../tests/fixtures/packed_consumer/host.ts) through the [consumer harness](../bin/test_packed_consumer.mjs).

## Capability inventory

- Installation, migration placement, provider resolution, configuration defaults, hash callbacks and the `windowMs` accessor map to [US-CONFIRM-04](US-CONFIRM-04-configure-confirmations.md). Direct construction uses the dependencies in [types](../src/types.ts); the provider supplies the application hash service, Kit, database and optional limiter.
- Issuing, canonical request binding, password verification and issuing-time cleanup map to [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md); spending through `withConfirmation` or `consume` maps to [US-CONFIRM-02](US-CONFIRM-02-spend-confirmation.md). Account Kit lifecycle invalidation maps to [US-CONFIRM-03](US-CONFIRM-03-revoke-confirmations.md).
- Scheduled deletion maps to [US-CONFIRM-05](US-CONFIRM-05-prune-confirmations.md), limiter refusal and recovery to [US-CONFIRM-06](US-CONFIRM-06-recover-from-throttling.md), migration of existing storage to [US-CONFIRM-07](US-CONFIRM-07-upgrade-confirmation-storage.md), archive verification to [US-CONFIRM-08](US-CONFIRM-08-verify-release-archive.md), and registry/config policy selection to [US-CONFIRM-09](US-CONFIRM-09-register-authorization.md). Public exception exports support these actions; they are not separate user outcomes.

- The public `/testing` entry exports `fakePasswordConfirmations` and its handle and overrides types. The scoped service override maps to [US-CONFIRM-10](US-CONFIRM-10-fake-confirmations.md).
