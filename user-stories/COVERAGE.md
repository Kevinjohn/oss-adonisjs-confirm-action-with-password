# Capability coverage

See the [reviewed source revision](README.md) for the release baseline. Existing story IDs and paths carry forward. New identifies a newly documented story.

| Story                                                          | Operation                                                       | Access                                                                                | Status   | Catalogue |
| -------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------- | --------- |
| [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md)           | Re-enter password and issue an operation-bound confirmation     | Current registered Kit session on a server-side store, host origin and policy mode    | Current  | Existing  |
| [US-CONFIRM-02](US-CONFIRM-02-spend-confirmation.md)           | Consume the confirmation with the protected operation           | Matching account, sign-in, canonical request and revision, with policy mode applied   | Current  | Existing  |
| [US-CONFIRM-03](US-CONFIRM-03-revoke-confirmations.md)         | Reject a confirmation after credential or sign-in invalidation  | Current registered Kit session and unchanged credential revision at spend             | Current  | Existing  |
| [US-CONFIRM-04](US-CONFIRM-04-configure-confirmations.md)      | Configure and install provider/storage                          | Application operator                                                                  | Operator | Existing  |
| [US-CONFIRM-05](US-CONFIRM-05-prune-confirmations.md)          | Prune spent and expired rows                                    | Application operator                                                                  | Operator | Existing  |
| [US-CONFIRM-06](US-CONFIRM-06-recover-from-throttling.md)      | Recover from password-check throttling                          | Current sign-in and package limiter; HTTP rendering uses AdonisJS exception handling. | Current  | Existing  |
| [US-CONFIRM-07](US-CONFIRM-07-upgrade-confirmation-storage.md) | Upgrade existing confirmation storage                           | Host operator with migration access to an existing confirmation table.                | Operator | Existing  |
| [US-CONFIRM-08](US-CONFIRM-08-verify-release-archive.md)       | Verify and release the candidate archive                        | Main workflow dispatch and release permission, or local candidate gate.               | Operator | Existing  |
| [US-CONFIRM-09](US-CONFIRM-09-register-authorization.md)       | Configure required policy or explicit password-only mode        | Host developer who controls package config or provider boot                           | Operator | Existing  |
| [US-CONFIRM-10](US-CONFIRM-10-fake-confirmations.md)           | Override confirmation service members in a test                 | Application test author with provider registered                                      | Current  | Existing  |
| [US-CONFIRM-11](US-CONFIRM-11-recover-confirmed-write.md)      | Reconcile a confirmed write after a post-commit error           | Host handler with ordinary access to the persisted result                             | Operator | New       |
| [US-CONFIRM-12](US-CONFIRM-12-check-consumer-compatibility.md) | Exercise the packed candidate across peer and database profiles | Package maintainer with the supported checkout and selected database                  | Operator | New       |
