# Errors and operations

Import errors from the package root and match them with `instanceof errors.<CODE>`. The exception codes and default HTTP statuses are:

| Code                                                | Status | Meaning                                                                              |
| --------------------------------------------------- | -----: | ------------------------------------------------------------------------------------ |
| `E_PASSWORD_CONFIRMATION_REQUIRED`                  |    403 | Missing, spent, expired or bound to another sign-in, credential revision or request. |
| `E_PASSWORD_CONFIRMATION_DENIED`                    |    403 | Password did not match; the attempt counts against the throttle.                     |
| `E_PASSWORD_CONFIRMATION_THROTTLED`                 |    429 | Account is blocked; `retryAfterSeconds` is set and the handler sends `Retry-After`.  |
| `E_PASSWORD_CONFIRMATION_STALE`                     |    403 | The confirmation window elapsed between password check and issue.                    |
| `E_PASSWORD_CONFIRMATION_FORBIDDEN`                 |    403 | The configured authorisation callback did not return literal `true`.                 |
| `E_PASSWORD_CONFIRMATION_INVALID_REQUEST`           |    400 | Malformed operation, scope or non-JSON intent.                                       |
| `E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED` |    500 | Account Kit did not provide the required session registry row.                       |

Account Kit's `E_ACCOUNT_KIT_POST_COMMIT` passes through with `error.committed === true`. A post-commit failure means the transaction may already have taken effect:

- During password snapshot, no confirmation was issued by this request.
- During issuance, a confirmation may have been stored although its ID was not returned. Ask the user to confirm again; the unreachable proof expires.
- During spend, both the protected mutation and spend may have committed. Inspect persisted state before repeating the operation or asking for another confirmation. Apply the same rule to `consume` inside the host's `withCurrent` transaction.

If limiter storage fails while a successful issuance resets throttle state after commit, `confirmPassword` propagates the limiter failure and cannot return the stored confirmation ID. That proof expires on its own. If password verification throws, the service attempts to refund the attempt reservation; a refund failure is surfaced together with the original error.

## Transactions and side effects

Keep `authorize`, `readPasswordHash` and the protected callback database-only on the supplied transaction. SQLite may retry these callbacks. Send mail, make HTTP requests and perform other external effects outside them. Do not catch a nested Account Kit transaction error and return normally: that would commit the confirmation spend without completing the intended operation.

The package does not provide CSRF protection or resource authorisation. Protect the password issuance endpoint against cross-site POSTs, then check access in the policy, protected callback, or both. Preserve the caller's resource predicates in the protected write.

## Clocks and pruning

Issuance, spend and prune use each process's local clock. Synchronise clocks across processes sharing the confirmation table. A process behind the issuer may reject a fresh confirmation until it catches up; it can accept it past the stored deadline by the skew. A pruner whose clock is ahead can remove confirmations early by the same skew.

Run `passwordConfirmations.prune()` periodically. It removes spent rows and rows whose stored expiry or current configured window has elapsed. The confirmation table has indexes for expiry and consumption; session deletion cascades through `account_session_id`.

## Compatibility

The released `0.12.2` baseline is Node.js 24+, AdonisJS 7, and Account Kit `0.17.3` with session authentication and session management; that release was verified on SQLite. The current branch exercises both SQLite (`pnpm test`) and PostgreSQL 16 (`pnpm test:pg` with Docker). Access-token strategy is refused because it has no sign-in registry row.
