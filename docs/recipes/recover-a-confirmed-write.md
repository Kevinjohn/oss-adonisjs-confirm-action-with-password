# Recover a confirmed write

If Account Kit raises `E_ACCOUNT_KIT_POST_COMMIT` with `committed === true` after a call to
`withConfirmation`, treat the transaction as already committed. A protected write made through
the callback's `context.trx` shares that transaction with the confirmation spend. When the
host calls `consume` inside `withCurrent`, perform the write using that same context's `trx`.

1. Read the persisted state through the application's normal access checks. For an ownership
   transfer, confirm the stored company owner matches the intended recipient.
2. If the write committed, tell the user what happened. Handle any failed post-commit work
   through the application's recovery path without repeating the protected write.
3. If the observed state is ambiguous, reconcile it before requesting a fresh confirmation for
   another attempt.

If the failure happened while issuing a confirmation and its ID never reached the caller, ask
the user to confirm again. The unreachable confirmation expires on its own. See
[errors and operations](../guide/operations.md) for what can commit during each stage.
