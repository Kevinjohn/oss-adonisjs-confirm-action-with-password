# US-CONFIRM-09 — Configure operation authorisation

As a host application developer, I want to provide the service with an authorization callback so that it checks permission for the operation at issuance and spend.

**Status:** Operator.
**Access:** Host developer who controls package config or provider boot. Provider registration requires access to the AdonisJS container before the service is first resolved.
**Entry:** Set `authorize` in `config/password_confirmations.ts` or call `register(load)` on the `PasswordConfirmationAuthorization` class binding in a host provider's `boot()`.
**Documentation:** [Registering callbacks from a provider](../README.md#registering-callbacks-from-a-provider).
**Source:** [Authorization](../src/authorization.ts), [provider](../providers/password_confirmations_provider.ts).
**Coverage:** [Authorization integration tests](../tests/authorization.spec.ts).

## Acceptance criteria

- The generated config sets `authorization: 'required'` and accepts a policy from either the config or a registered loader. Configure preserves an existing config on reruns.
- `register(load)` takes one zero-argument loader that returns the callback or `undefined` synchronously or through a promise. List the host provider before any provider whose `boot()` resolves `PasswordConfirmations`. The class rejects a second registration and rejects registration after resolution begins. The provider calls the loader at first service resolution and the class caches that promise, including any rejection.
- Service resolution fails with `RuntimeException` if a registered loader returns `undefined` or `null`, if both sources supply a callback, or if required mode lacks a policy. An invalid loader result of any other type fails with `InvalidArgumentsException`.
- A host that handles access checks separately can choose `authorization: 'password-only'` without a configured or registered policy.
- The authorisation callback receives `KitContext` and the frozen canonical `{ operation, scope, intent }`. It runs in the Kit transaction at both issuance stages and during spend. Only literal `true` permits the operation. Use the supplied transaction for reads and keep the callback safe to rerun.

## User flow

```mermaid
flowchart TD
    A["Choose where to supply the operation policy"] --> B{"Load policy from config or a host provider?"}
    B -->|Config| C["Set authorize in the package config"]
    B -->|Provider| D["Register loader before service use"]
    B -->|Host handles access checks| D2["Select password-only mode in config"]
    C --> E{"Service resolves with the chosen policy?"}
    D --> E
    D2 --> E
    E -->|configuration or loader error| F["Correct registration, provider order or callback and restart"]
    F --> A
    E -->|Yes| G["Service uses the selected mode when issuing or spending"]
```

## Code flow

Scope: callback registration and provider merge. Issuance and spending call the resulting policy as traced in [US-CONFIRM-01](US-CONFIRM-01-issue-confirmation.md#code-flow) and [US-CONFIRM-02](US-CONFIRM-02-spend-confirmation.md#code-flow).

```mermaid
flowchart TD
    A["PasswordConfirmationsProvider.register binds authorization and service singletons"] --> B{"Host provider supplies a loader?"}
    B -->|Yes| C["Host boot resolves PasswordConfirmationAuthorization; calls register"]
    C -->|Second or late registration| X["Throw RuntimeException"]
    C -->|Loader is not a function| X1["Throw InvalidArgumentsException"]
    C -->|Accepted| D["Store loader"]
    D --> E["First PasswordConfirmations resolution checks config.windowMs"]
    B -->|No| E
    E -->|Missing| X
    E -->|Present| F["Authorization.resolve runs and caches optional loader"]
    F -->|Loader rejects| Y["Propagate loader error"]
    F -->|Empty loader result| X
    F -->|Invalid loader result| X1
    F -->|Resolves| G{"Policy matches the selected mode?"}
    G -->|Both sources supply a callback| X
    G -->|Single callback or no policy| H["Resolve dependencies and construct service"]
    H -->|Dependency or construction error| Z["Service resolution rejects"]
    H -->|Success| I["Wrap and return PasswordConfirmations manager for issuance and spending"]
```

**Code references:** [Provider merge](../providers/password_confirmations_provider.ts#L32), [authorization](../src/authorization.ts#L33), [config stub](../stubs/config/password_confirmations.stub), [permission check](../src/password_confirmations.ts#L93).
