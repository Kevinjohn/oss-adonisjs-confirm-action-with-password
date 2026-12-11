# US-CONFIRM-10 — Override confirmation service members in a test

As an application test author, I want to install scoped service overrides so that I can control password confirmation outcomes for one application test.

**Status:** Current.
**Access:** Application test author with the package provider registered on the application under test.
**Entry:** Import `fakePasswordConfirmations` from `@kevinjohn/adonisjs-confirm-action-with-password/testing` and call `fakePasswordConfirmations(app, overrides)`.
**Documentation:** [Test fakes](../README.md#why-use-it).
**Source:** [Testing entry](../src/testing/main.ts), [provider](../providers/password_confirmations_provider.ts), [fake registry](../src/password_confirmations_fakes.ts), [disposable handle](../src/password_confirmations_fake_scope.ts).
**Coverage:** [Fake service tests](../tests/testing.spec.ts).

## Acceptance criteria

- Supply the application instance and a required `PasswordConfirmationsOverrides` object. Its members are individually optional. An omitted member or an explicit `undefined` uses the real implementation. A defined own override is returned as supplied. Install the fake before making the service calls it should affect. The provider still resolves the real manager and its dependencies.
- The helper refuses a missing provider binding or a second active fake in the same application. Each application owns its own registry.
- The overrides affect the container-managed service, including the service available from `services/main`. Methods that fall through are bound to the real service.
- The public root and `/types` entry points also expose the fake types. The returned `PasswordConfirmationsFake` handle restores normal service access when its `using` scope exits or when `restore()` is called. Repeated restoration of the same handle has no effect.

## User flow

```mermaid
flowchart TD
    A["Choose service overrides for the application test"] --> B["Install the scoped fake"]
    B -->|Missing provider or active fake| C["Register the provider or restore the existing fake before retrying"]
    C --> B
    B -->|Installed| D["Exercise the application using the selected overrides"]
    D --> E["Exit the scope or restore the real service explicitly"]
```

## Code flow

```mermaid
flowchart TD
    P["Provider registers fake registry and service bindings"] --> A["fakePasswordConfirmations checks the provider binding"]
    A -->|Missing| X["Throw RuntimeException"]
    A -->|Present| B["Resolve PasswordConfirmationsFakes and call install"]
    B -->|Fake already active| X
    B -->|Installed| C["Save copied overrides and return the disposable handle"]
    P --> S["Provider supplies the proxy on service resolution"]
    S --> D{"A service member read through password_confirmations.manager has a defined own override?"}
    D -->|Yes| E["Proxy returns the override"]
    D -->|No| F["Proxy returns real member and binds real methods"]
    C -.-> D
    C --> R["restore or Symbol.dispose clears this application registry"]
```

**Code references:** [Testing entry](../src/testing/main.ts), [provider](../providers/password_confirmations_provider.ts), [registry and proxy](../src/password_confirmations_fakes.ts), [disposal](../src/password_confirmations_fake_scope.ts).
