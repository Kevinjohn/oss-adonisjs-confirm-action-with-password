# US-CONFIRM-02 — Spend a confirmation with the sensitive change

As a signed-in account holder, I want the application to spend my confirmation with the exact operation it is bound to so that the proof cannot be reused or spent with a different change.

**Status:** Current, through the same Account Kit `withCurrent` transaction.
**Access:** A server-side session store is required (see [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md)). The confirmation must belong to the current account and sign-in and match `operation`, `scope`, canonical intent hash, live credential revision, and expiry. A registered sign-in is required in both modes. In required mode, the [host authorisation callback](US-CONFIRM-09-register-authorization.md) must return literal `true`. Explicit `'password-only'` mode forbids a configured `authorize` callback and skips any registered loader. The host checks resource access in the protected transaction.
**Entry:** Host protected operation calls `withConfirmation(input, request, run)`, or calls `consume(context, request)` inside its own `withCurrent` callback.
**Documentation:** [README use](../README.md#quick-example)
**Source:** [`withConfirmation` and `consume`](../src/password_confirmations.ts)
**Coverage:** [`tests/password_confirmations.spec.ts`](../tests/password_confirmations.spec.ts), [`tests/revocation.spec.ts`](../tests/revocation.spec.ts)

## Acceptance criteria

- The host sends a non-empty confirmation ID and the same `operation` and `scope` strings, each 1–255 UTF-16 code units, plus the required canonicalisable JSON intent. PostgreSQL rejects NUL in `operation` or `scope` before binding and treats a NUL-containing ID as a missing proof after sign-in and policy checks. The ID is opaque. An outstanding legacy UUID proof can still be spent if it satisfies the same checks. The host owns the form and route.
- A matching live confirmation is marked consumed before `run`. The mark and host change share the Kit transaction. In `withConfirmation`, `run(context, confirmed)` receives the same deeply frozen canonical `{ operation, scope, intent }` used for binding and passed to the configured policy. Use `confirmed` as the source for the protected write. Both methods capture the ID before canonicalising the request. A direct `consume` validates its request within the caller’s transaction and resolves without a snapshot. A `run` that returns normally commits the spend even if its own update affects no rows.
- A missing, expired, consumed, mismatched or revoked confirmation is rejected; rollback of `run` also rolls back the spend. An invalid binding (400), absent registered sign-in or failed host authorisation is refused before a confirmation row is updated.
- `withConfirmation` enters Account Kit's `withCurrent` before consuming the row or invoking `run`. Under the [effective idle expiry](REFERENCE.md#effective-session-idle-expiry), a tracked session past `last_seen_at + idleExpiry` is refused even when the session and confirmation rows have future stored deadlines; the confirmation stays unspent and the protected callback does not run.

- If Kit reports `E_ACCOUNT_KIT_POST_COMMIT` with `committed === true`, the spend and any protected writes made through that transaction are already committed. Follow [US-CONFIRM-11](US-CONFIRM-11-recover-confirmed-write.md) to reconcile the outcome.
- Both deadlines apply strictly. A larger configured window cannot extend the issued deadline and a shorter one applies immediately. Equality with either deadline refuses the spend, as does a clock value earlier than `verified_at`. One conditional update must affect exactly one row, so competing callers cannot commit the same proof twice. `withConfirmation` returns the callback result and `consume` resolves without a value. The callback must write through `context.trx` for its changes to roll back with the spend. A nested Account Kit transaction throws. Let the error propagate to roll back the spend. A callback that catches the error and returns normally can commit the spend without the operation. Keep retryable callback work database-only because [Kit can retry SQLite transaction work](REFERENCE.md#kit-transaction-and-sign-in-boundary).

## User flow

```mermaid
flowchart TD
    A["Host receives sensitive request and confirmation ID"] --> B{"Host request validation passes?"}
    B -->|No| D
    B -->|Yes| B2["Enter Account Kit current transaction"]
    B2 --> C{"Confirmation accepted?"}
    C -->|No| D["Host returns mapped refusal; change does not run"]
    C -->|Yes| E["Host applies the sensitive change using the confirmed request"]
    E --> F{"Transaction commits?"}
    F -->|No| G["Change and spend roll back"]
    F -->|Yes| H["Transaction commits; confirmation cannot be reused, even if host write was a no-op"]
    H -->|Follow-up fails| I["Host reconciles the stored outcome as in US-CONFIRM-11"]
```

## Code flow

Scope: package service path; HTTP request validation, cross-site protection and response mapping remain host-owned.

```mermaid
flowchart TD
    A["withConfirmation(input, request, run)"] --> S{"Snapshot current input and ID; #bindRequest checks PostgreSQL text and binds the request before the Kit transaction"}
    S -->|Valid request| B{"authentication.withCurrent accepts snapshotted input?"}
    S -->|Invalid request| C2
    B -->|No| X["Kit refusal before consume, including effective idle expiry"]
    B -->|Yes| C{"#consume: registry sign-in ID present?"}
    A2["Caller already inside withCurrent calls consume(context, request)"] --> A3{"Capture ID; #bindRequest checks PostgreSQL text and binds the request in the caller transaction"}
    A3 -->|Valid request| C
    A3 -->|Invalid request| C2
    C2["E_PASSWORD_CONFIRMATION_INVALID_REQUEST (400); no update"]
    C -->|No| C4["Throw E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED"]
    C -->|Yes| A4{"Configured authorization mode?"}
    A4 -->|Password-only| C3
    A4 -->|Required| A5{"authorize returns literal true for canonical request?"}
    A5 -->|Returns any other value| C5["Throw E_PASSWORD_CONFIRMATION_FORBIDDEN"]
    A5 -->|Throws| C6["Propagate policy error before updating the row"]
    A5 -->|Yes| C3{"Non-empty string ID and no NUL on PostgreSQL?"}
    C3 -->|No| E
    C3 -->|Yes| U["Read time and live credential revision; condition update on unspent binding, matching revision and time within both windows"]
    U --> D{"exact row update count is 1?"}
    D -->|No| E["E_PASSWORD_CONFIRMATION_REQUIRED"]
    D -->|Yes| R{"Entry path?"}
    R -->|withConfirmation| F["run(context, confirmed) receives same frozen request in trx"]
    R -->|consume| Y["Return to caller's callback; caller owns remaining writes"]
    Y --> G
    F --> G{"Kit transaction outcome, including a normally returned no-op?"}
    G -->|Pre-commit failure| I["Roll back spend and protected writes"]
    G -->|Commit and follow-up succeed| J["Return host result"]
    G -->|Committed with follow-up error| K["Propagate Kit error; spend and protected writes remain stored"]
```

**Code references:** [Methods](../src/password_confirmations.ts), [canonical binding](../src/intent_hash.ts), [transaction context types](../src/types.ts), [Kit account transaction](REFERENCE.md#kit-transaction-and-sign-in-boundary), [effective session expiry](REFERENCE.md#effective-session-idle-expiry)
