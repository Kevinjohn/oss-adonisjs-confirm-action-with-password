# User story catalogue

Reviewed source: [`1dd5668c243d663c04bfd2ba0223d706366a6029`](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/commit/1dd5668c243d663c04bfd2ba0223d706366a6029) (`main`, package v0.13.6), with [Account Kit v0.18.2 at tag commit `4deb21c479db1ebfda636298443cd5f1203ee607`](https://github.com/Kevinjohn/oss-adonisjs-account-kit/commit/4deb21c479db1ebfda636298443cd5f1203ee607). The prior reviewed source was [`a51b710a86a44aa42ba3987cc0cdc2b5cb6eec40`](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/commit/a51b710a86a44aa42ba3987cc0cdc2b5cb6eec40) with Account Kit v0.17.4. This refresh reconciles the Node.js floor, exact Account Kit peer, throttle-slot behavior and its retry response across the 12 carried-forward stories.

The review follows issuance and spending through the shared request binding, including PostgreSQL text validation. It also covers sign-in changes, concurrent password checks, host setup, maintenance and the installed-consumer checks. Test links identify supporting scenarios.

## Index

| Story                                                          | Operation                                                         | Status   |
| -------------------------------------------------------------- | ----------------------------------------------------------------- | -------- |
| [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md)           | Issue a confirmation after re-entering the password               | Current  |
| [US-CONFIRM-02](US-CONFIRM-02-spend-confirmation.md)           | Spend a confirmation with the sensitive change                    | Current  |
| [US-CONFIRM-03](US-CONFIRM-03-revoke-confirmations.md)         | Reject confirmations after account security changes               | Current  |
| [US-CONFIRM-04](US-CONFIRM-04-configure-confirmations.md)      | Configure confirmation storage and provider                       | Operator |
| [US-CONFIRM-05](US-CONFIRM-05-prune-confirmations.md)          | Remove spent or expired confirmations                             | Operator |
| [US-CONFIRM-06](US-CONFIRM-06-recover-from-throttling.md)      | Recover from password-check throttling                            | Current  |
| [US-CONFIRM-07](US-CONFIRM-07-upgrade-confirmation-storage.md) | Upgrade existing confirmation storage                             | Operator |
| [US-CONFIRM-08](US-CONFIRM-08-verify-release-archive.md)       | Verify and release the candidate archive                          | Operator |
| [US-CONFIRM-09](US-CONFIRM-09-register-authorization.md)       | Configure operation authorisation                                 | Operator |
| [US-CONFIRM-10](US-CONFIRM-10-fake-confirmations.md)           | Override confirmation service members in a test                   | Current  |
| [US-CONFIRM-11](US-CONFIRM-11-recover-confirmed-write.md)      | Reconcile a committed protected write                             | Operator |
| [US-CONFIRM-12](US-CONFIRM-12-check-consumer-compatibility.md) | Check an installed candidate across supported peers and databases | Operator |

## Files

- [Template and maintenance rules](TEMPLATE.md)
- [Roles, interfaces and source map](REFERENCE.md)
- [Capability coverage](COVERAGE.md)
- [Decision gaps](GAPS.md)
