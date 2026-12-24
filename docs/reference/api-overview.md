# API overview

The public entry points below link to their TypeScript source in the repository.

| Import path                                                                        | Source                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@kevinjohn/adonisjs-confirm-action-with-password`                                 | [Package entry point](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/main/index.ts) and [configure hook](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/main/configure.ts) |
| `@kevinjohn/adonisjs-confirm-action-with-password/types`                           | [Public types](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/main/src/types.ts)                                                                                                                        |
| `@kevinjohn/adonisjs-confirm-action-with-password/testing`                         | [Test fake and its types](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/main/src/testing/main.ts)                                                                                                      |
| `@kevinjohn/adonisjs-confirm-action-with-password/services/main`                   | [Application service](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/main/services/main.ts)                                                                                                             |
| `@kevinjohn/adonisjs-confirm-action-with-password/password_confirmations_provider` | [Service provider](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/main/providers/password_confirmations_provider.ts)                                                                                    |

## Generate and preview the reference

Use Node.js 24 (24.11.1 or later) and install the repository dependencies with `pnpm install --frozen-lockfile`.
Run `pnpm docs:dev` and choose **API** in the site navigation to view the generated TypeDoc
reference at `/reference/api/` under the site's base path. Run `pnpm docs:build` to generate
the reference and build the site into `docs/.vitepress/dist/`.
