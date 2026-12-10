# US-CONFIRM-03 — Reject confirmations after account security changes

As an account holder, I want confirmations tied to my current sign-in and credential revision so that account security changes invalidate earlier proof.

**Status:** Current; invalidation follows Account Kit lifecycle changes.
**Access:** Current registered sign-in and unchanged credential revision are required at spend. Account Kit owns session expiry, revocation and credential updates. The sign-out guarantee needs a server-side session store, because the cookie store keeps a copied session alive ([US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md), [README requirements](../README.md#supported-adonisjs-versions)).
**Entry:** No separate control. The host observes refusal on the next protected operation; Account Kit lifecycle operations trigger invalidation.
**Documentation:** [README confirmation lifecycle](../README.md#key-boundaries)
**Source:** [`consume`](../src/password_confirmations.ts), [Account Kit current-sign-in check](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/bb9864169f417e6fb35066b3293470741024aa37/src/authentication.ts#L344-L381)
**Coverage:** [`tests/revocation.spec.ts`](../tests/revocation.spec.ts)

## Acceptance criteria

- Password change/reset, sign-out, session revocation, restriction changes, completed email change, account deletion, sign-in expiry, and a new sign-in that supplies the previous handle end outstanding confirmations in the lifecycle cases exercised by the linked revocation spec.
- Spending requires the live credential revision and same live sign-in; otherwise the service refuses before or during confirmation consumption. Recover with an eligible sign-in, then fresh password confirmation; a deleted account cannot issue new proof.
- A custom guard passes the current account input to `authentication.revokeCredential` on sign-out and the previous session handle through `previousHandle` on replacement. The registry check rejects expired sessions, including when a configured absolute expiry has passed ahead of the stored idle deadline. Omitting them can leave a live registry row and its proof until expiry or revision change. The single-connection fixture on both supported database drivers also exercises a spend that starts before revocation and commits first. [Sign-out upgrade note](../CHANGELOG.md)

## User flow

```mermaid
flowchart TD
    A["Account holder or host performs a security operation"] --> B["Account Kit invalidates this sign-in or changes its credential revision"]
    B --> C["Previously issued confirmation is no longer usable"]
    C --> D["Next sensitive request is refused"]
    D --> E{"Account can establish an eligible sign-in?"}
    E -->|Yes| F["Sign in if needed, then confirm password again"]
    E -->|No| G["Fresh confirmation unavailable"]
```

## Code flow

Scope: confirm refusal through the [Account Kit current-sign-in check](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/bb9864169f417e6fb35066b3293470741024aa37/src/authentication.ts#L344-L381) or the package spend condition. The [Account Kit lifecycle contract](../README.md#key-boundaries) and linked tests identify the invalidation triggers.

```mermaid
flowchart TD
    A["Account Kit lifecycle operation"] --> B["Kit invalidates session or advances credential state"]
    B --> C{"Next withConfirmation calls authentication.withCurrent; live input accepted?"}
    C -->|No| G["Refuse invalid or revoked sign-in before consume"]
    C -->|Yes| H["consume checks sign-in, request and authorisation before reading live revision and updating the eligible row"]
    H -->|Checks fail| J["Refuse before update"]
    H --> D{"Exactly one eligible row updated?"}
    D -->|No| E["No matching row update; required error"]
    D -->|Yes| F["Continue the spending transaction as in US-CONFIRM-02"]
```

**Code references:** [Spend check](../src/password_confirmations.ts), [shared spend flow](US-CONFIRM-02-spend-confirmation.md#code-flow), [session boundary](../README.md#key-boundaries), [revocation spec](../tests/revocation.spec.ts), [Kit sign-in revocation](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/bb9864169f417e6fb35066b3293470741024aa37/src/authentication.ts#L441-L475), [registry expiry](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/bb9864169f417e6fb35066b3293470741024aa37/src/session_tracking.ts#L57-L77)
