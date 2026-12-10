# Public entry points

See the [API overview](api-overview.md) for links to the TypeScript entry points and instructions for generating the full reference.

| Import path                                                                        | Purpose                                                                                                                            |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `@kevinjohn/adonisjs-confirm-action-with-password`                                 | `defineConfig`, `PasswordConfirmations`, `PasswordConfirmationAuthorization`, errors, configure hook, stubs path and public types. |
| `@kevinjohn/adonisjs-confirm-action-with-password/types`                           | Public request, configuration, dependency and callback types.                                                                      |
| `@kevinjohn/adonisjs-confirm-action-with-password/testing`                         | `fakePasswordConfirmations` and fake handle/override types.                                                                        |
| `@kevinjohn/adonisjs-confirm-action-with-password/services/main`                   | Default, boot-resolved application confirmation service.                                                                           |
| `@kevinjohn/adonisjs-confirm-action-with-password/password_confirmations_provider` | Provider entry point registered by the configure hook.                                                                             |

Use the service entry point after application boot. See [Install and use](../guide/getting-started.md) for the issue, spend and prune flows, and [Configuration](../guide/configuration.md) for host setup.
