# US-CONFIRM-11 — Reconcile a committed protected write

As a host application operator, I want to establish the outcome of a confirmed write after a post-commit failure so that I can report the result and recover the failed follow-up without repeating the write.

**Status:** Operator.
**Access:** The host handles the protected operation and can read its persisted result under the application's normal resource access checks.
**Entry:** The host receives Account Kit's `E_ACCOUNT_KIT_POST_COMMIT` with `committed === true` from `withConfirmation` or from the `withCurrent` transaction in which it called `consume`.
**Documentation:** [Recover a confirmed write](../docs/recipes/recover-a-confirmed-write.md)
**Source:** [Confirmation spend](../src/password_confirmations.ts), [Account Kit transaction engine](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/transaction.ts)

## Acceptance criteria

- The committed outcome covers the confirmation spend and any protected writes made through the same `context.trx`. A callback can return normally without changing a row. Check the persisted business result before reporting that the requested change took effect.
- Read the resource through normal access checks. For an ownership transfer, check that the stored owner is the intended recipient. When the result is clear, report it and handle any failed follow-up through the host's recovery path without repeating the write.
- If the read is inconclusive, reconcile the outcome before requesting a fresh confirmation for another attempt. The original proof has already been consumed. The package supplies no recovery endpoint or automatic replay.
- A failure during the password snapshot or issuance follows [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md), which handles the stages before the host receives a proof.

## User flow

```mermaid
flowchart TD
    A["Host receives a post-commit failure for a protected request"] --> B["Read the saved result through ordinary resource access checks"]
    B --> C{"Can the host establish what happened?"}
    C -->|Yes| D["Report the observed outcome and recover any failed follow-up"]
    C -->|No| E["Reconcile the outcome before asking for fresh proof or trying again"]
```

## Code flow

Scope includes the package and Kit handoff. The state read and follow-up are host-defined steps documented in the [recovery recipe](../docs/recipes/recover-a-confirmed-write.md).

```mermaid
flowchart TD
    A["withConfirmation or the host's withCurrent plus consume spends proof in trx"] --> B["Protected callback returns; Account Kit commits spend and any writes in trx"]
    B --> Q["Account Kit runs queued commit hooks outside the transaction"]
    Q --> C{"Kit reports a confirmed post-commit failure?"}
    C -->|No| G["Return normal result as in US-CONFIRM-02"]
    C -->|Yes| D["E_ACCOUNT_KIT_POST_COMMIT with committed true reaches host"]
    D -->|Host handoff| E["Authorised read of stored business state"]
    E --> F{"Outcome established?"}
    F -->|Yes| H["Report result and recover failed follow-up without replaying write"]
    F -->|No| I["Reconcile before requesting fresh proof for another attempt"]
```

**Code references:** [Shared spend flow](US-CONFIRM-02-spend-confirmation.md#code-flow), [Kit transaction engine](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/transaction.ts), [host recovery recipe](../docs/recipes/recover-a-confirmed-write.md).
