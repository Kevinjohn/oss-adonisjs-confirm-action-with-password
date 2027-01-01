# US-CONFIRM-06 — Recover from password-check throttling

As a signed-in account holder, I want to know when I can try my password again so that I can complete the protected operation after the block expires.

**Status:** Current.
**Access:** The host uses the package limiter and AdonisJS exception handling.
**Entry:** Retry the host confirmation request after a 429 response.
**Documentation:** [Package errors and custom rendering](../README.md#errors)
**Source:** [Limiter and verification](../src/password_confirmations.ts), [throttle exception](../src/errors.ts).
**Coverage:** [Regression evidence](../tests/throttle.spec.ts)

## Acceptance criteria

- Issuance reserves an account-wide slot before running a password hash. Parallel checks and multiple sign-ins share the budget when they use the same limiter store. Hosts sharing a limiter store also share blocks across app instances; transitions are serialized per service instance, while separate processes can interleave individual store operations; memory stores have separate per-process budgets. Another account keeps its own budget. [Database limiter fixtures](../tests/host_compatibility.spec.ts)
- In-flight reservations can exhaust the budget before any wrong password completes. Completed wrong passwords count towards the block. Throttled retries leave the existing deadline intact. A correct password reaches the issuance transaction. A refusal there leaves the reservation charged until the limiter state expires or resets. A successful issuance clears the attempt, failure and block keys after commit; a reset failure propagates after the proof is saved without returning its ID. A verifier exception attempts to refund its reservation while its original budget is still eligible; it does not refund an expired or reset budget or an active block. If refund also fails, an AggregateError carries both causes.
- Arming a block writes its key, clears the attempt counter, then deletes the failure counter. Store faults propagate and can leave partial state. A failed block write leaves counters until the counting window ends. A failed attempt-counter deletion can keep a correct password blocked after a shorter block expires. A failed failure-counter deletion can make the next wrong password re-arm the block.
- The exception exposes `retryAfterSeconds`. The exception sets the HTTP `Retry-After` header and answers 429 with `Cache-Control: no-store` and `{ errors: [{ code, message }] }`. A timed retry still requires a current sign-in, permission and the right password. With `throttle: false` the host owns its throttle rules.

## User flow

```mermaid
flowchart TD
    A["Submit password"] --> B{"Host response?"}
    B -->|429| C["Wait for the indicated retry interval"]
    C --> A
    B -->|Wrong password| D["Correct password and retry"]
    D --> A
    B -->|Accepted| E["Receive confirmation"]
    B -->|Other refusal or error| F["Follow host recovery guidance"]
```

## Code flow

Scope: package limiter-enabled path after the first `withCurrent` stage. The package exception handles the default AdonisJS HTTP response. A [host override](../README.md#errors) can set the header and render its own response. A correct password resumes [issuance at stage two](US-CONFIRM-01-issue-confirmation.md#code-flow).

```mermaid
flowchart TD
    A["confirmPassword: build account throttle keys"] --> B{"reserveAttempt: active block or exhausted budget?"}
    B -->|Yes| C["Throw E_PASSWORD_CONFIRMATION_THROTTLED"]
    C --> V{"Handling a default HTTP response?"}
    V -->|Yes| D["PasswordConfirmationThrottledException.handle sets Retry-After and answers 429 with the errors body"]
    V -->|Host override or non-HTTP| W["Caller can read retryAfterSeconds"]
    B -->|Limiter fault| L["Propagate limiter error"]
    B -->|No, reserved| E{"Password verification outcome?"}
    E -->|Wrong| F{"recordPasswordFailure reaches requests and block inactive?"}
    F -->|Yes| G["Set block key, then clear attempt counter, then delete failure counter"]
    G --> H["Throw E_PASSWORD_CONFIRMATION_DENIED"]
    F -->|No| H
    E -->|Throws| I["Refund attempt; rethrow, or AggregateError if refund fails"]
    E -->|Correct| J["Record verifiedAt; run stage 2 issuance as in US-CONFIRM-01"]
    J -->|Stage 2 fails| Q["Propagate Kit or issuance error without refund or reset; a post-commit failure can leave an issued proof"]
    J -->|Transaction succeeds| K["Reset attempt, failure and block keys"]
    K -->|Reset succeeds| O["Return issued proof"]
    K -->|Reset fails| P["Propagate limiter error; committed proof ID is unavailable"]
    F -->|Limiter fault| L
    G -->|Limiter fault| L
```

**Code references:** [Implementation](../src/password_confirmations.ts), [HTTP exception](../src/errors.ts), [regression evidence](../tests/throttle.spec.ts).
