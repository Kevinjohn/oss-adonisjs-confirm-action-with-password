# Capability coverage

All ten existing stories are reconciled against package source at `52a3ce4b3b4fd471ce86ff0d2d9cd24f4b150c66`. Existing marks a story present at this baseline; New means newly documented, not newly implemented.

| Story                                                          | Operation                                                      | Access                                                                                | Status   | Catalogue |
| -------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------- | --------- |
| [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md)           | Re-enter password and issue an operation-bound confirmation    | Current registered Kit session on a server-side store, host origin and policy mode    | Current  | Existing  |
| [US-CONFIRM-02](US-CONFIRM-02-spend-confirmation.md)           | Consume the confirmation with the protected operation          | Matching account, sign-in, canonical request and revision, with policy mode applied   | Current  | Existing  |
| [US-CONFIRM-03](US-CONFIRM-03-revoke-confirmations.md)         | Reject a confirmation after credential or sign-in invalidation | Account Kit lifecycle                                                                 | Current  | Existing  |
| [US-CONFIRM-04](US-CONFIRM-04-configure-confirmations.md)      | Configure and install provider/storage                         | Application operator                                                                  | Operator | Existing  |
| [US-CONFIRM-05](US-CONFIRM-05-prune-confirmations.md)          | Prune spent and expired rows                                   | Application operator                                                                  | Operator | Existing  |
| [US-CONFIRM-06](US-CONFIRM-06-recover-from-throttling.md)      | Recover from password-check throttling                         | Current sign-in and package limiter; HTTP rendering uses AdonisJS exception handling. | Current  | Existing  |
| [US-CONFIRM-07](US-CONFIRM-07-upgrade-confirmation-storage.md) | Upgrade existing confirmation storage                          | Existing host table lacks `expires_at` or still has `action` or `sign_in_id`.         | Operator | Existing  |
| [US-CONFIRM-08](US-CONFIRM-08-verify-release-archive.md)       | Verify and release the candidate archive                       | Release workflow dispatch on main and permission to create the prerelease.            | Operator | Existing  |
| [US-CONFIRM-09](US-CONFIRM-09-register-authorization.md)       | Configure required policy or explicit password-only mode       | Host developer who controls package config or provider boot                           | Operator | Existing  |
| [US-CONFIRM-10](US-CONFIRM-10-fake-confirmations.md)           | Override confirmation service members in a test                | Application test author with provider registered                                      | Current  | Existing  |
