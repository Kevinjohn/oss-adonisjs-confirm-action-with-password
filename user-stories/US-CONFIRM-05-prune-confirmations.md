# US-CONFIRM-05 — Remove spent or expired confirmations

As an application operator, I want to remove spent and expired confirmations so that obsolete rows do not accumulate in the confirmation table.

**Status:** Operator.
**Access:** Application scheduler/operator invokes the public service's `prune()` method.
**Entry:** Host scheduler calls `passwordConfirmations.prune()`; no package command or scheduler is provided.
**Documentation:** [README use](../README.md#quick-example)
**Source:** [`PasswordConfirmations.prune`](../src/password_confirmations.ts)
**Coverage:** [`tests/password_confirmations.spec.ts`](../tests/password_confirmations.spec.ts)

## Acceptance criteria

- `prune()` deletes consumed rows and rows at or past either their stored `expires_at` deadline or `verified_at` plus the current configured window. Shortening the window applies immediately; lengthening it cannot extend the stored deadline.
- The method returns the number of deleted rows from three unpaginated deletes against the configured table, each eligible to use a prune index and each committed on its own. If a later delete fails, earlier deletes stay committed and the next run can remove remaining qualifying rows. The host chooses and schedules a cadence appropriate to its storage and operations.

- Equality with either deadline qualifies for deletion. Running the operation again returns zero if there are no further qualifying rows. Issuance also cleans spent or expired rows for that sign-in only.

## User flow

```mermaid
flowchart TD
    A["Operator's scheduled maintenance runs"] --> B["Prune spent and expired confirmation rows"]
    B --> D{"Database deletion succeeds?"}
    D -->|Yes| C["Receive count of deleted rows"]
    D -->|No| E["Host handles maintenance error"]
```

## Code flow

Scope: package deletion method; scheduler and cadence are host-owned.

```mermaid
flowchart TD
    A["Host scheduler calls PasswordConfirmations.prune"] --> B["Read the current time"]
    B --> C["Delete consumed rows, then rows at/past stored expiry, then rows within stored expiry and at/past the current-window cutoff"]
    C --> E{"Every delete succeeds?"}
    E -->|Yes| D["Return the summed affected row count"]
    E -->|No| F["Reject with database error; earlier deletes stay committed"]
```

**Code references:** [prune method](../src/password_confirmations.ts), [window configuration](../src/types.ts)
