# US-CONFIRM-07 — Upgrade existing confirmation storage

As a host operator, I want to migrate the existing confirmations table so that the deployed service can issue and spend proofs against its current schema.

**Status:** Operator.
**Access:** Host operator with migration access to an existing confirmations table.
**Entry:** Inspect the table for `expires_at`, `action` and `sign_in_id`, then apply the required host migrations before deploying the current service against older storage.
**Documentation:** [Package installation and upgrades](../README.md#install).
**Source:** Changelog migrations for the [stored deadline](../CHANGELOG.md#upgrade-the-confirmations-table-from-011), [operation column](../CHANGELOG.md#upgrade-the-confirmations-table-from-060) and [account session column](../CHANGELOG.md#upgrade-the-confirmations-table-from-070).
**Coverage:** [Schema upgrade evidence](../tests/schema_upgrade.spec.ts).

## Acceptance criteria

- Use the configured table name and a migration timestamp after the original confirmations migration. Re-running configure preserves the original file and leaves applied schema changes to the host operator.
- If `expires_at` is missing, add the 0.2.0 upgrade first. It removes existing proofs and adds an indexed, non-null `expires_at` with default zero. Users need fresh proofs. The down migration drops the index and column. Deleted proofs do not return.
- If `action` is present, add the 0.7.0 rename to `operation`. It preserves rows and the service still hashes the binding under its original internal `action` key so a proof can still be spent if its other conditions hold. The down migration renames `operation` back to `action`.
- If `sign_in_id` is present, add the 0.8.0 rename to `account_session_id`. The rename preserves rows. The down migration restores the old column name.
- Run `node ace migration:run` during deployment. Match the deployed service to the table schema. A table already containing the current columns needs no upgrade.

## User flow

```mermaid
flowchart TD
    A["Inspect columns in the existing confirmations table"] --> B{"Stored deadline column present?"}
    B -->|No| C["Prepare deadline upgrade first; existing proofs will be cleared"]
    B -->|Yes| D{"Does the table still have the action column?"}
    C --> D
    D -->|Yes| E["Prepare operation column rename"]
    D -->|No| S{"Does the table still have sign_in_id?"}
    E --> S
    S -->|Yes| T["Prepare account session column rename"]
    S -->|No| F{"Any migrations prepared?"}
    T --> F
    F -->|No| G["Deploy, keeping the current schema"]
    F -->|Yes| H["Run the host migrations as part of deployment"]
    H --> I{"Migration succeeds?"}
    I -->|Yes| J["Use the upgraded service; request fresh proof if proofs were cleared"]
    I -->|No| K["Resolve the migration failure before using the upgraded service"]
```

## Code flow

Scope: the host-authored Lucid migrations documented by the package and the resulting service schema.

```mermaid
flowchart TD
    A["Lucid runs the applicable host migration"] --> B{"Which migration and direction?"}
    B -->|Deadline up| C["Defer deletion of existing rows; alter table to add indexed expires_at"]
    B -->|Deadline down| D["Drop expires_at index and column"]
    B -->|Operation up| E["Rename action to operation"]
    B -->|Operation down| F["Rename operation to action"]
    B -->|Account session up| S["Rename sign_in_id to account_session_id"]
    B -->|Account session down| T["Rename account_session_id to sign_in_id"]
    C --> V{"All applicable upgrades succeed?"}
    E --> V
    S --> V
    V -->|Yes| G["confirmPassword and consume use operation, expires_at and account_session_id"]
    V -->|No| X["Resolve migration failure before deploying service"]
```

**Code references:** [Deadline upgrade](../CHANGELOG.md#upgrade-the-confirmations-table-from-011), [operation column upgrade](../CHANGELOG.md#upgrade-the-confirmations-table-from-060), [account session column upgrade](../CHANGELOG.md#upgrade-the-confirmations-table-from-070), [binding](../src/intent_hash.ts), [issuance and spend](../src/password_confirmations.ts).
