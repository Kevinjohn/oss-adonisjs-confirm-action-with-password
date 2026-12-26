# Contributing

## Before you start

- For a bug, open an issue with a reproduction first, unless the fix is a one-line change.
- For a new feature or a behaviour change, open an issue to agree on the shape before writing code.
  This package keeps a small public surface on purpose.
- Report security problems privately, as described in [SECURITY.md](SECURITY.md). Do not open a
  public issue.

## Project principles

Every change follows these.

- **Built for everyone who uses AdonisJS.** Follow the open-source AdonisJS packages and starter
  kits for names, shapes and behaviour. Match AdonisJS Plus only where that costs nothing; Plus
  compatibility is not a goal and never outweighs consistency for open-source users.
- **The application owns its language.** Do what the official AdonisJS packages do: look up
  user-facing text through `@adonisjs/i18n` when the application uses it, with English as the
  fallback. No locale detection, no package language setting, and no translations or loader
  shipped in the package.

## Local setup

You need Node.js 24 (24.11.1 or later) and pnpm. The repository pins Node 24 in `.nvmrc`; `better-sqlite3` is compiled
against it and `pnpm check:changed` refuses other majors.

```sh
nvm use
pnpm install
pnpm quick:test
```

## Checks

Run the repository scripts, not the bare tools. They carry the flags used by CI.

| Script               | What it does                                                         |
| -------------------- | -------------------------------------------------------------------- |
| `pnpm format:check`  | Checks formatting on tracked files                                   |
| `pnpm lint`          | Runs ESLint with the AdonisJS config (`--max-warnings 0`)            |
| `pnpm typecheck`     | Runs TypeScript without emitting                                     |
| `pnpm quick:test`    | Runs the Japa suite against SQLite by default                        |
| `pnpm test`          | Runs `pnpm lint` and `pnpm quick:test` with coverage thresholds      |
| `pnpm check`         | Runs formatting, lint, typecheck and the covered SQLite suite        |
| `pnpm check:changed` | Runs format, lint, typecheck and the tests selected by your changes  |
| `pnpm build`         | Runs `pnpm lint`, compiles to `build/`, emits types and copies stubs |
| `pnpm release`       | Runs the full release verification checks                            |

`pnpm test:built-exports` verifies built ESM exports, declarations, and the packed file list after
`pnpm build`. `pnpm test:consumer` builds and installs the archive in isolated apps and accepts
`--profile=floor|latest|all` and `--database=sqlite|pg|all`; both default to `all`.

For managed PostgreSQL 16 consumer runs, set `DB_PORT` and `PG_CONTAINER_NAME` when using a
non-default endpoint. Run each concurrent gate in its own worktree so builds cannot overwrite each
other. To use an existing server, set `CONSUMER_PG_EXTERNAL=1` and provide `DB_HOST`, `DB_PORT`,
`DB_USER`, `DB_PASSWORD`, and `DB_DATABASE`. The supplied role must be able to create and drop a
short-lived schema in that database.

Run `pnpm test:pg` with Docker to start a loopback-only PostgreSQL 16 container, run the
coverage suite, and remove the container and its volume on exit. Arguments are forwarded to
the test runner and coverage thresholds still apply. For concurrent runs, set both `DB_PORT`
and `PG_CONTAINER_NAME` to distinct values, for example
`DB_PORT=55435 PG_CONTAINER_NAME=confirm-action-password-pg16-2 pnpm test:pg`.

For repeated runs, use `pnpm pg:start`, then `DB_CLIENT=pg DB_PORT=55434 pnpm quick:test`,
and finish with `pnpm pg:stop`. When connecting to an existing PostgreSQL test
database, set `DB_CLIENT=pg`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and
`DB_DATABASE`. The test role needs permission to create schemas. `pnpm check:changed` skips
PostgreSQL-only specs unless `DB_CLIENT=pg` is set with a reachable database. SQLite remains the
default.

## Documentation

Use Node.js 24 (24.11.1 or later) and run `pnpm install --frozen-lockfile` before using the documentation scripts.

| Script              | What it does                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `pnpm docs:check`   | Validates local Markdown links, heading anchors and marked source examples directly from a fresh checkout |
| `pnpm docs:api`     | Generates the TypeDoc reference under `docs/reference/api/`                                               |
| `pnpm docs:dev`     | Generates the API reference and starts the Astro development server                                       |
| `pnpm docs:build`   | Generates the API reference and builds the site into `docs/dist/`                                         |
| `pnpm docs:preview` | Serves the built site locally with search enabled.                                                        |

The preview and build generate their own API input. Keep generated output out of source control.
`pnpm check:changed` selects both `docs:check` and `docs:build` when Markdown, site configuration,
or other documentation inputs change. With `--static`, it still checks Markdown and skips the site build.

The docs workflow uploads the built site on pull requests and deploys successful builds from `main`
to GitHub Pages. Before the first deployment, set **Settings → Pages → Source** to **GitHub Actions**.
The workflow also supports a manual deployment from `main`.

## Code layout

- `src/` holds the confirmation service, configuration helper, errors, intent hashing and types.
- `providers/` holds the AdonisJS provider and `services/` the container service proxy.
- `stubs/` holds the generated config and migration stubs, wired by `configure.ts`.
- `tests/` mirrors the source; shared fixtures live in `tests/helpers/`.
- `bin/` holds package scripts and helpers used only by those scripts.
- `user-stories/` holds the source-reviewed capability catalogue.

## Pull requests

- Keep each pull request to one change.
- Add or update tests. A bug fix should include a test that fails without the fix.
- Update `README.md` and add a line under `## Unreleased` in [CHANGELOG.md](../CHANGELOG.md) when
  behaviour visible to users changes.
- Error `code` values are public API. Changing or removing one needs a breaking entry in
  [CHANGELOG.md](../CHANGELOG.md).
- Write commit messages in the imperative mood, describing the change.

## Spelling

Prose is British English ("behaviour", "authorisation", "normalise", "catalogue"), and the
framework is "AdonisJS". This covers `README.md`, this file, `user-stories/`, new
comments and changelog entries. Identifiers, configuration keys, file names, error codes, quoted
framework/HTTP names, code samples and published changelog entries keep their existing spelling.
