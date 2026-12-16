# User story catalogue

Reviewed source: [`f30439fa9ea2105cf0077c1a5d0d879cf77db414`](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/commit/f30439fa9ea2105cf0077c1a5d0d879cf77db414) (`main`, package v0.13.1), with [Account Kit v0.17.4 at tag commit `2de2db24364ef5bbbd4acd5e842b28fece2358d6`](https://github.com/Kevinjohn/oss-adonisjs-account-kit/commit/2de2db24364ef5bbbd4acd5e842b28fece2358d6). All 12 stories carry forward from `99458b98802027df2bc4b748d43d81d8fa44d6c7`. The published v0.13.1 tag points to `4f7ba97`. The 12 stories reconcile the previous full review at `5d5d07a` (v0.11.1) and the targeted migration, cancellation and PostgreSQL review at `93ba761`. The catalogue covers account-holder, host, test-author and release-maintainer journeys. Test links identify supporting scenarios.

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
