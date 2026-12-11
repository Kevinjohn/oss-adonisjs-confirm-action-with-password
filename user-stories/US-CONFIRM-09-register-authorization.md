# US-CONFIRM-09 — Configure operation authorisation

As a host application developer, I want to choose where operation permissions are checked so that every issuance and spend follows the host’s access policy.

**Status:** Operator.
**Access:** Host developer who controls package config or provider boot. A required policy loader must register before first service resolution.
**Entry:** Set `authorize` or `authorization: 'password-only'` in `config/password_confirmations.ts`, or register a loader using the `PasswordConfirmationAuthorization` class binding in a host provider's `boot()`.
**Documentation:** [Registering callbacks from a provider](../README.md#registering-callbacks-from-a-provider).
**Source:** [Authorization](../src/authorization.ts), [provider](../providers/password_confirmations_provider.ts).
**Coverage:** [Authorization integration tests](../tests/authorization.spec.ts).

## Acceptance criteria

- The generated config sets `authorization: 'required'` and accepts a policy from either the config or a registered loader. Configure preserves an existing config on reruns.
- `register(load)` takes one zero-argument loader that must return the callback synchronously or through a promise for the required policy to resolve. List the host provider before any provider whose `boot()` resolves `PasswordConfirmations`. Before the service resolves, the class rejects a second registration. In required mode it also rejects registration after registry resolution begins; in password-only mode it accepts and reports every later registration. In required mode, concurrent resolutions share the pending load. The class caches a successfully loaded callback. A later container lookup retries a failed load. If boot-time resolution rejected the `services/main` module import, restart the process to recover that import.
- Service resolution fails with `RuntimeException` if a registered loader returns `undefined` or `null`, if both sources supply a callback, or if required mode lacks a policy. An invalid loader result of any other type fails with `InvalidArgumentsException`.
- A host that handles access checks separately can explicitly choose `authorization: 'password-only'`. An inline policy in that mode raises `InvalidArgumentsException` during `defineConfig`. The provider never loads a registered loader in that mode. It accepts registration before or after resolution and reports the ignored loader through `NODE_DEBUG=confirm-action-with-password:authorization`.
- The authorisation callback receives `KitContext` and the frozen canonical `{ operation, scope, intent }`. It runs in the Kit transaction at both issuance stages and during spend. Only literal `true` permits the operation. Use the supplied transaction for reads and keep the callback safe to rerun.

## User flow

```mermaid
flowchart TD
    A["Choose required policy or host-owned permission checks"] --> B{"How will operation permissions be checked?"}
    B -->|Config| C["Set authorize in the package config"]
    B -->|Provider| D["Register loader before service use"]
    B -->|Host handles access checks| D2["Select password-only mode in config"]
    C --> E{"Service resolves in the chosen mode?"}
    D --> E
    D2 --> E
    E -->|Transient loader error| E1["Retry container lookup or restart for failed boot-time import"]
    E1 --> E
    E -->|Configuration error| F["Correct registration, provider order or callback and restart"]
    F --> A
    E -->|Yes| G["Service uses the selected mode when issuing or spending"]
```

## Code flow

Scope: callback registration and provider merge. Issuance and spending call the resulting policy as traced in [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md#code-flow) and [US-CONFIRM-02](US-CONFIRM-02-spend-confirmation.md#code-flow).

```mermaid
flowchart TD
    A["PasswordConfirmationsProvider.register binds the loader registry and service"] --> B{"Host provider supplies a loader?"}
    B -->|Yes| C["Host boot resolves PasswordConfirmationAuthorization and calls register"]
    C -->|Duplicate before resolution or late in required mode| X["Throw RuntimeException"]
    C -->|Valid registration after password-only resolution| DD["Report ignored loader with NODE_DEBUG"]
    C -->|Loader is not a function| X1["Throw InvalidArgumentsException"]
    C -->|Accepted| D["Store loader"]
    D --> E["Service lookup checks config.windowMs"]
    B -->|No| E
    E -->|Missing| X
    E -->|Present| P{"Authorisation mode?"}
    P -->|Password-only| SK["PasswordConfirmationAuthorization.skip reports any ignored loader"]
    SK --> H["Construct service with resolved config and dependencies"]
    P -->|Required| L["PasswordConfirmationAuthorization.resolve shares the pending load"]
    L -->|Loader rejects or returns an invalid callback| Y["Reject service lookup and allow a later retry"]
    L -->|Loader absent or callback available| G{"Exactly one source supplies authorize?"}
    G -->|No| X
    G -->|Yes| H
    H -->|Dependency or construction error| Z["Service resolution rejects"]
    H -->|Success| I["Wrap and cache PasswordConfirmations for issuance and spending"]
```

**Code references:** [Provider merge](../providers/password_confirmations_provider.ts#L32), [authorization](../src/authorization.ts#L33), [config stub](../stubs/config/password_confirmations.stub), [constructor and permission check](../src/password_confirmations.ts), [inline config validation](../src/define_config.ts), [boot-time service import](../services/main.ts).
