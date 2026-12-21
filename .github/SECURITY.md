# Security policy

## Supported versions

Until 1.0, only the latest 0.x release receives security fixes. Upgrade to the latest release to
receive fixes.

## Reporting a vulnerability

Report suspected vulnerabilities through [GitHub private vulnerability reporting](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/security/advisories/new)
or by email to [cve@kevinjohngallagher.com](mailto:cve@kevinjohngallagher.com). Never open a
public issue.

Please include the affected package version or commit, Account Kit version, runtime and database
versions, a concise reproduction, and the impact you observed. Do not include live credentials or
personal data.

The maintainer will acknowledge the report, confirm the affected versions, and agree a disclosure
date with you once a fix is ready.

## Verifying a release

For a downloaded `<tarball>.tgz`, run:

```sh
shasum -a 256 <tarball>.tgz
```

The resulting SHA-256 must match the value in the GitHub release notes for that version.

## Security model

[README.md](../README.md#rules-the-host-must-keep) describes what this package guarantees and what
remains the host application's responsibility (including cross-origin protection on the issuance
route, shared limiter storage, and resource authorisation).

## Independent review

None yet.
