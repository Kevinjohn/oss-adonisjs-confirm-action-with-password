# Overview

This package asks an authenticated user to enter their password again before a sensitive operation. It issues a short-lived, single-use proof tied to one Account Kit sign-in, the credential revision, operation name, resource scope and canonical JSON intent.

## What the proof guarantees

- A proof cannot be reused for a different request, sign-in or credential revision.
- The proof is spent in the same Account Kit transaction as the protected mutation. If that transaction rolls back, the spend rolls back too.
- Password attempts are throttled per account by default.
- Test fakes are available from the `@kevinjohn/adonisjs-confirm-action-with-password/testing` export.

## Host responsibilities

- Use Account Kit `0.17.3` with `authentication.strategy: 'session'` and `sessionManagement` enabled. Access-token authentication has no sign-in registry row and cannot issue or spend confirmations.
- Use a server-side session store. A copied cookie in a cookie-only session store may remain valid after sign-out.
- Protect the password-confirmation route against cross-site POSTs with the host's CSRF controls or an Origin policy.
- Check authorisation separately. Password confirmation proves recent password entry; it does not grant resource access.
- Keep authorisation, password-hash reads and protected writes on the supplied transaction. SQLite transactions may retry these callbacks, so avoid external side effects inside them.
- Use a shared limiter store across processes and synchronise process clocks.

See [Install and use](getting-started.md) and [Configuration](configuration.md) for the application flow.
