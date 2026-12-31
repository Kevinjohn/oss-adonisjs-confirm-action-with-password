# US-CONFIRM-01 — Issue a confirmation after re-entering the password

As a signed-in account holder, I want to confirm my password for a named sensitive operation so that the application can require recent proof before it changes important data.

**Status:** Current, for a current Account Kit session with session management enabled.
**Access:** Account Kit session sign-in with a server-side session store (the cookie store keeps a copied session alive after sign-out, so the sign-out guarantee in [US-CONFIRM-03](US-CONFIRM-03-revoke-confirmations.md) needs a server-side store; [README requirements](../README.md#supported-adonisjs-versions)); access tokens are refused because they have no sign-in row. Kit also applies its configured `canAccess` policy; this path does not independently require verified email. The host must protect issuance against cross-site requests with origin checks or CSRF protection before invoking the service.
**Entry:** Host-owned issuance endpoint calls `passwordConfirmations.confirmPassword(input, request)`; the package has no HTTP control.
**Documentation:** [README usage and host requirements](../README.md#quick-example)
**Source:** [`PasswordConfirmations.confirmPassword`](../src/password_confirmations.ts)
**Coverage:** [`tests/password_confirmations.spec.ts`](../tests/password_confirmations.spec.ts), [`tests/revocation.spec.ts`](../tests/revocation.spec.ts)

## Acceptance criteria

- The host supplies the operation name (`operation`) and resource key (`scope`) as strings of 1–255 UTF-16 code units (PostgreSQL refuses NUL in either field), a required intent made only of plain JSON values (finite numbers and safe integers; hashed inside an `{action, scope, intent}` wrapper, so it may nest at most 31 container levels around a value, and a value at depth 33 or deeper is refused), and the password string. These are API inputs, not package-rendered form fields.
- In the default required mode, the [host authorisation callback](US-CONFIRM-09-register-authorization.md) runs before password verification and again before issue. Only literal `true` permits issuance. Both policy calls receive the Kit context and the same deeply frozen canonical `{ operation, scope, intent }` snapshot used to bind the proof. In explicitly configured `'password-only'` mode, the host handles operation authorisation.
- If Account Kit reports `E_ACCOUNT_KIT_POST_COMMIT` while taking the stage-one snapshot, issuance stops before verification. If issuance committed and then reports this error, the host has no ID to return. Ask for a fresh confirmation and let the orphan expire. [README errors](../README.md#errors)
- A successful issuance and throttle reset returns `confirmationId` and `expiresAt`. The ID is opaque, generated from 128 random bits encoded as 36 hexadecimal-and-hyphen characters. The layout carries no UUID version or variant guarantee. A malformed or wrong password, stale verification, missing sign-in registry, refusal or exhausted throttle returns an error and issues nothing.
- The default limiter reserves 5 account-wide slots per minute; an in-flight password check occupies a slot, so the budget can fill before any wrong password completes. Five completed wrong passwords in that window trigger a 20-minute block. `throttle: false` requires host throttling reserved before hash verification.

- The service snapshots the current account input and builds one canonical request before either [Kit transaction](REFERENCE.md#kit-transaction-and-sign-in-boundary). For a tracked session, supply its account ID, current revision (which can be `null`) and session handle. A passwordless account, a null hash from a custom `readPasswordHash`, or a non-string submitted password follows the wrong-password path. With the default reader, a `usersTable` row that is missing, has another email or has no string password throws a configuration `RuntimeException` before any attempt is charged. The verifier runs outside the transaction. A successful check starts the window, then the service reacquires the same account, checks permission again and persists the deadline. After the transaction succeeds, it resets the limiter. A reset failure propagates after the row is committed, leaving its ID unavailable; request a fresh confirmation and let the orphan expire. The returned `expiresAt` is epoch milliseconds.
- Both issuance transactions depend on Account Kit's `withCurrent` session check, which applies the [effective idle expiry](REFERENCE.md#effective-session-idle-expiry). An idle-expired tracked session is refused before password verification at the first check, or after verification but before insertion at the second check, even when stored `expires_at` is in the future.
- Only the JSON projection contributes to the intent hash. Object keys sort by UTF-16 code units and array order matters. Unsupported values, sparse arrays, unsafe integers and nesting beyond depth 32 are refused. Negative zero hashes as zero. Use strings for identifiers outside the safe integer range. [Binding rules and edge cases](../tests/intent_hash.spec.ts)

## User flow

```mermaid
flowchart TD
    A["Host receives a password-confirmation request for an operation"] --> B["Host validates input and applies host permission checks in password-only mode"]
    B --> C{"Input and host cross-site protection pass?"}
    C -->|No| D["Host rejects request; no service call"]
    C -->|Yes| E["Host calls confirmPassword"]
    E --> F{"Issuance result?"}
    F -->|Refused| G["Host maps refusal or error"]
    F -->|Proof committed but result unavailable| J["Ask for fresh confirmation; undelivered proof expires"]
    F -->|Confirmation issued| H["Host receives short-lived confirmation ID"]
```

## Code flow

Scope: package service path; HTTP request validation, cross-site protection and response mapping remain host-owned.

```mermaid
flowchart TD
    A["confirmPassword(input, request); snapshotCurrentAccount"] --> B{"#bindRequest rejects PostgreSQL NUL text, then buildConfirmationBinding validates, freezes and hashes the request"}
    B -->|Invalid| X["Binding, account/permission, or Kit session refusal; no proof"]
    B -->|Valid| C{"withCurrent accepts account and sign-in; configured authorize allows frozen request?"}
    C -->|No| X
    C -->|Yes| S["Read password hash if account has password; default reader throws RuntimeException when usersTable does not hold the account"]
    S --> S1{"Snapshot transaction outcome?"}
    S1 -->|Pre-commit failure| X
    S1 -->|Committed with follow-up error| X1["Propagate Kit error before verification"]
    S1 -->|Success| T{"Package throttle on?"}
    T -->|"No (throttle: false; host throttles in its own route)"| E["Check password outside Kit transaction when string and hash are present"]
    T -->|Yes| D{"reserveAttempt: block and budget allow?"}
    D -->|No| D2["Throttle refusal (429) or limiter fault; no hash run, no row issued"]
    D -->|Yes| E
    E --> F{"Verification outcome?"}
    F -->|Wrong, non-string or no hash| G["Record completed failure if throttled; deny or propagate store error; no row"]
    F -->|Verifier throws| V["Refund reservation if throttled; rethrow (AggregateError if refund fails)"]
    F -->|Correct| W["Read verifiedAt"]
    W --> H{"Stage 2 accepts same account and current sign-in; configured authorize allows same request?"}
    H -->|No| X
    H -->|Yes| I{"issuedAt before verifiedAt + windowMs?"}
    I -->|No| J["E_PASSWORD_CONFIRMATION_STALE; no row issued"]
    I -->|Yes| K["Read live revision; delete spent/expired rows for account_session_id; generateConfirmationId and insert proof and expiry"]
    K --> Q{"Account Kit transaction outcome?"}
    Q -->|Pre-commit failure| X
    Q -->|Committed with follow-up error| O["Propagate Kit error; issued proof expires without delivered ID"]
    Q -->|Success| R{"Reset throttle if enabled succeeds?"}
    R -->|No| O2["Propagate limiter error; committed proof expires without delivered ID"]
    R -->|Yes| Z["Return confirmation ID and expiry to caller"]
```

**Code references:** [Entry/service and attempt reservation](../src/password_confirmations.ts), [request binding](../src/intent_hash.ts), [return and config types](../src/types.ts), [Kit account transaction](REFERENCE.md#kit-transaction-and-sign-in-boundary), [effective session expiry](REFERENCE.md#effective-session-idle-expiry)
