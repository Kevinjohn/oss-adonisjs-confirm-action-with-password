# US-CONFIRM-12 — Check an installed candidate across peers and databases

As a package maintainer, I want to run the packed candidate in isolated AdonisJS consumers so that I can verify the public installation and confirmation journey across supported peer profiles and databases.

**Status:** Operator.
**Access:** Package maintainer with a checkout on Node.js 24 (24.11.1 or later), the repository's pnpm version and dependencies, and access to the selected database. The compatibility workflow is available through GitHub Actions.
**Entry:** Run `pnpm test:consumer` or use the `compat` workflow's installed-consumer matrix.
**Documentation:** [Local checks](../.github/CONTRIBUTING.md#checks)
**Source:** [Consumer runner](../bin/test_consumer.ts), [compatibility workflow](../.github/workflows/compat.yml)
**Coverage:** [Harness regressions](../tests/tooling/consumer_harness.spec.ts), [host fixture](../tests/fixtures/packed_consumer/host.ts)

## Acceptance criteria

| Control             | Values and defaults                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--profile`         | `floor`, `latest` or `all` (default). Floor uses the declared lower bounds. Latest resolves within the declared ranges. Both use the exact Account Kit peer release.                                                                                                                                                                                                 |
| `--database`        | `sqlite`, `pg` or `all` (default). PostgreSQL requires version 16.                                                                                                                                                                                                                                                                                                   |
| PostgreSQL settings | The default starts a managed PostgreSQL container. Use distinct `DB_PORT` and `PG_CONTAINER_NAME` settings and separate worktrees for concurrent managed runs. For an external server, set `CONSUMER_PG_EXTERNAL=1` and `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` and `DB_DATABASE`. The external role needs permission to create and drop a disposable schema. |

- The command builds and packs once per invocation, then creates a temporary host for every selected profile and database pair. It reports the installed path and version per successful pair. Unknown, repeated or invalid arguments fail.
- Each host checks the installed package and the peers actually resolved from it, public exports and declarations, then configures the app and reinstalls without Assembler. It runs migrations, boots the provider, issues and spends a proof, rejects reuse, and type-checks with TypeScript 5.9.3 and 6.0.3.
- SQLite uses a host-local database file. PostgreSQL uses a disposable schema with an ownership marker. The runner verifies the confirmation and Account Kit tables in that schema. Cleanup attempts to remove the owned schema, temporary host files and, in managed mode, only the container belonging to this invocation.
- A failed check, cancellation or cleanup error fails the run. The harness stops owned child processes and makes a bounded cleanup attempt. When a managed PostgreSQL target is already in use, wait for that run, choose a distinct container name and port, or use an external server.
- The [compatibility workflow](../.github/workflows/compat.yml) runs all four combinations on Mondays at 03:00 UTC, on manual dispatch or when called by another workflow. The minimum and latest peer jobs also type-check, test and build the source and verify the built exports separately from the installed hosts. Opening a pull request does not trigger this workflow. For a ready pull request, the [ordinary SQLite job](../.github/workflows/checks.yml) runs both SQLite consumer profiles. Dispatch `compat` to check the PostgreSQL consumers on that branch. The exact-archive publication gate is [US-CONFIRM-08](US-CONFIRM-08-verify-release-archive.md).

## User flow

```mermaid
flowchart TD
    A{"Where will the checks run?"} -->|Local| L["Choose profiles and databases or run all pairs"]
    A -->|GitHub Actions| H["Select the branch and dispatch compat for all four pairs"]
    L --> B["Run compatibility checks"]
    H --> B
    B --> C{"Selected consumers and cleanup succeed?"}
    C -->|Yes| D["Review the installed package version and passing cases"]
    C -->|No| E["Review setup, failed checks or cleanup output"]
    E --> A
```

## Code flow

```mermaid
flowchart TD
    W["compat.yml on schedule, dispatch or workflow call"] --> M["Pass one profile and database per job, using a service for PostgreSQL"]
    M --> A["pnpm test:consumer"]
    L["Local invocation or SQLite checks job"] --> A
    A --> B{"Arguments and any required PostgreSQL port valid?"}
    B -->|No| X["Fail before packing"]
    B -->|Yes| C["Create isolated temporary root; packCandidate builds and packs once"]
    C -->|Managed PostgreSQL selected| D["Start owned PostgreSQL 16 via bin/pg.sh consumer start"]
    C -->|SQLite or external PostgreSQL| E["runConsumerApp installs candidate and peers, checks exports, configures then reinstalls"]
    D -->|Started| E
    C -->|Pack fails| X2["Stop processing pairs"]
    D -->|Start fails| X2
    E -->|SQLite| S["Run host runtime fixture against temporary SQLite database"]
    E -->|PostgreSQL| P["withPostgresSchema creates owned schema, runs fixture and verifies migrated tables"]
    P --> Q["Attempt owned-schema cleanup if creation was attempted"]
    E -->|Setup fails| R
    Q --> R{"Pair setup, runtime and database cleanup succeeded?"}
    S --> R
    R -->|No| X2
    R -->|Yes| T{"typecheckPublicApi passes under both compilers?"}
    T -->|No| X2
    T -->|Yes| I{"Report passing pair; more pairs?"}
    I -->|Yes| E
    I -->|No| F["Finally stop owned managed container and remove temporary root"]
    X2 --> F
    F --> G["Exit with success, failure or interruption status"]
```

**Code references:** [Compatibility matrix](../.github/workflows/compat.yml), [ordinary checks](../.github/workflows/checks.yml), [argument parser](../bin/helpers/consumer/arguments.ts), [consumer runner](../bin/test_consumer.ts), [installed host checks](../bin/helpers/consumer/consumer_app.ts), [host fixture](../tests/fixtures/packed_consumer/host.ts), [PostgreSQL schema lifecycle](../bin/helpers/consumer/postgres.ts), [command and signal harness](../bin/helpers/consumer/harness.ts), [managed PostgreSQL](../bin/pg.sh).
