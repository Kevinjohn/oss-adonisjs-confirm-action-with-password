# US-CONFIRM-08 — Verify and release the candidate archive

As a package maintainer, I want to exercise the exact release archive in installed hosts so that consumers receive the bytes validated by the release gate.

**Status:** Operator.
**Access:** The GitHub workflow requires dispatch on main and release permission. The local gate requires the candidate checkout and its installed dependencies.
**Entry:** Dispatch the release workflow or run `pnpm release` to exercise its package gate locally.
**Documentation:** [Package guide](../README.md)
**Source:** [Implementation](../bin/release_check.sh)
**Coverage:** [Regression evidence](../tests/tooling/release_check.spec.ts)

## Acceptance criteria

- Before packaging, the release workflow requires the SQLite and PostgreSQL 16 jobs in the `checks.yml` push or manual run for the exact commit on `main` to succeed. Its selected Code Conventions readiness run supplies one verified archive and its expected filename and SHA-256.
- In a workflow run, the release job requires exactly one readiness archive with the expected name and digest, then passes that archive to the package gate. A local `pnpm release` builds and packs its candidate. Both paths check the tag and changelog, run the packed consumer against that exact archive, and verify that its digest did not change during the check.
- The [pin consistency test](../tests/tooling/packed_consumer_pins.spec.ts) in the workflow checks compares consumer pins with the repository lockfile. The package gate uses independent hosts to install the candidate on SQLite under TypeScript 5.9.3 and 6.0.3 with strict peer installation. They verify packed exports and stubs, run configure and migrations, resolve the provider and public singleton, issue a confirmation, spend it once, reject reuse and type-check the host. [Consumer runner](../bin/test_packed_consumer.mjs) · [Host assertions](../tests/fixtures/packed_consumer/host.ts)
- The SQLite checks job also runs the isolated SQLite consumer gate against a separately packed candidate. The separate [installed-consumer compatibility journey](US-CONFIRM-12-check-consumer-compatibility.md) exercises the broader matrix.
- The workflow transfers the checked archive and generated notes to a separate release job. That job checks the archive and notes hashes, readiness and workflow commit, current `main`, and absence of an existing tag before creating a GitHub prerelease with the install URL and checksum. Running the package gate locally only prepares files. [Release workflow](../.github/workflows/release.yml)

## User flow

```mermaid
flowchart TD
    A["Dispatch release workflow or run local gate"] --> B{"Validation succeeds?"}
    B -->|No| C["Inspect failure; correct candidate before retrying"]
    C --> A
    B -->|Yes| D{"Workflow or local gate?"}
    D -->|Workflow| E["Receive published prerelease or inspect publication failure"]
    D -->|Local| F["Obtain checked archive and notes with digest; no release"]
```

## Code flow

Scope: release workflow and common local package gate, including the runner handoff to the installed-host fixture. The linked fixture records the host-specific assertions.

```mermaid
flowchart TD
    A["Workflow dispatch selects readiness run"] --> B{"Exact main commit has successful SQLite and PostgreSQL 16 checks?"}
    B -->|No| X["Stop; no publication"]
    B -->|Yes| RD["Readiness gate supplies candidate archive, name, digest and commit"]
    RD --> G0{"One downloaded archive matches readiness name and digest?"}
    G0 -->|No| X
    G0 -->|Yes| C{"release_check.sh: tag and changelog valid?"}
    L["Local pnpm release"] --> C
    C -->|No| X
    C -->|Workflow| P["Copy the exact readiness archive and verify its digest"]
    C -->|Local| P2["Build, pack one local candidate and calculate its digest"]
    P -->|Mismatch| X
    P2 -->|Failure| X
    P -->|Verified| M["test_packed_consumer.mjs installs this archive and runs the SQLite host fixture and type checker under both compilers"]
    P2 -->|Packed| M
    M --> G{"Both installed consumer runs succeed?"}
    G -->|No| X
    G -->|Yes| H{"Archive digest unchanged?"}
    H -->|No| X
    H -->|Yes| N["Generate release notes and install URL with digest"]
    N --> T{"Running within workflow?"}
    T -->|No| O["Local files ready; no publication"]
    T -->|Yes| U{"Upload release artifact; release job downloads successfully?"}
    U -->|No| X
    U -->|Yes| R["Verify archive and notes hashes, readiness/workflow/main commit and tag absence; create prerelease"]
```

**Code references:** [Release workflow](../.github/workflows/release.yml), [package gate](../bin/release_check.sh), [consumer runner](../bin/test_packed_consumer.mjs), [host fixture](../tests/fixtures/packed_consumer/host.ts).
