/** A file changed since the merge-base. Deleted files select checks but are never passed to tools. */
export interface ChangedFile {
  path: string
  deleted: boolean
}

/** One `pnpm` command run by `pnpm check:changed`. */
export interface ChangedCheckStep {
  label: string
  command: string[]
  /** Environment overrides for checks that need a specific runtime backend. */
  env?: Record<string, string>
  /** Report the number of tests the step executed. */
  countsTests?: boolean
  /** Fail when the step executes no tests: its file filter is wrong. */
  requiresTests?: boolean
}

export interface SkippedCheckStep {
  label: string
  skip: string
}

export type PlannedCheckStep = ChangedCheckStep | SkippedCheckStep

type BuildCheckStepOptions = Omit<ChangedCheckStep, 'label' | 'command'>

const dependencyFiles = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']
// Formatter configuration (and package.json, which pins Prettier) can change any file's format.
const formatterInputs = [
  /^\.prettierrc/,
  /^\.prettierignore$/,
  /^\.editorconfig$/,
  /^package\.json$/,
]

const isSpec = (path: string) => /^tests\/.+\.spec\.ts$/.test(path)
const isPostgresSpec = (path: string) => path === 'tests/postgres.spec.ts'
const isTypeScript = (path: string) => /\.[cm]?tsx?$/.test(path)
const isEslintIgnored = (path: string) => /^(tests\/fixtures|tmp)\//.test(path)
const isLintable = (path: string) =>
  (/\.[cm]?[jt]sx?$/.test(path) && !isEslintIgnored(path)) || dependencyFiles.includes(path)

const isDocumentationInput = (path: string) =>
  path.endsWith('.md') ||
  /^(docs|\.vitepress|patches|src|providers|services|stubs)\//.test(path) ||
  [
    '.github/workflows/docs.yml',
    'bin/docs_check.ts',
    'configure.ts',
    'index.ts',
    'tsconfig.json',
    'typedoc.json',
    ...dependencyFiles,
  ].includes(path)

/** Files that cannot change the built package: specs, workflows, docs, stories and root Markdown. */
function isOutsidePackage(path: string): boolean {
  return /^(docs|tests|user-stories|\.github)\//.test(path) || /^[^/]+\.md$/.test(path)
}

export interface PlanOptions {
  /** Leave out whole suites and builds: one shared run covers them for a batch. */
  static?: boolean
  /** Run PostgreSQL-only specs against an already configured PostgreSQL database. */
  postgres?: boolean
}

/** Map the changed files to the repository scripts that check them. */
export function planChangedChecks(
  changes: ChangedFile[],
  { static: staticOnly = false, postgres = false }: PlanOptions = {}
): PlannedCheckStep[] {
  const paths = changes.map((change) => change.path)
  const present = changes.filter((change) => !change.deleted).map((change) => change.path)
  const formattable = present.filter((path) => path !== 'pnpm-lock.yaml')
  const specs = present.filter(isSpec)
  const postgresSpecs = specs.filter(isPostgresSpec)
  const sqliteSpecs = specs.filter((path) => !isPostgresSpec(path))
  const postgresRunSpecs = specs.filter((path) => !isPostgresSpec(path))
  const shouldRunFullSuite = specs.length < changes.length
  const packageChanged = paths.some((path) => !isOutsidePackage(path))
  const postgresTargets = [...postgresRunSpecs, ...postgresSpecs]
  const postgresIntegrationSpec = 'tests/postgres.spec.ts'
  const deletedPostgresIntegrationSpec = changes.some(
    ({ path, deleted }) => path === postgresIntegrationSpec && deleted
  )
  const postgresStaticFallback =
    postgres &&
    staticOnly &&
    shouldRunFullSuite &&
    packageChanged &&
    postgresTargets.length === 0 &&
    !deletedPostgresIntegrationSpec
      ? [postgresIntegrationSpec]
      : []
  const documentationChanged = paths.some(isDocumentationInput)
  const formatAll = paths.some((path) => formatterInputs.some((input) => input.test(path)))

  const buildCheckStep = (
    when: boolean,
    reason: string,
    label: string,
    command: string[],
    options: BuildCheckStepOptions = {}
  ): PlannedCheckStep => (when ? { label, command, ...options } : { label, skip: reason })
  // Under --static a selected suite or build is named in a skip line instead of run.
  const buildSuiteStep = (
    when: boolean,
    reason: string,
    label: string,
    command: string[],
    stepOptions: BuildCheckStepOptions = {}
  ): PlannedCheckStep =>
    when && staticOnly
      ? { label, skip: `--static leaves out ${command.join(' ')}` }
      : buildCheckStep(when, reason, label, command, stepOptions)
  const specsOnly = buildCheckStep(
    sqliteSpecs.length > 0,
    specs.length > 0
      ? 'no SQLite test files changed'
      : changes.length > 0
        ? 'no test files changed'
        : 'no files changed',
    'tests',
    ['pnpm', 'quick:test', ...sqliteSpecs.map((path) => `--files=${path}`)],
    { env: { DB_CLIENT: 'better-sqlite3' }, countsTests: true, requiresTests: true }
  )
  const postgresCheck = buildCheckStep(
    postgres && postgresTargets.length + postgresStaticFallback.length > 0,
    staticOnly
      ? '--static leaves out PostgreSQL tests'
      : postgresRunSpecs.length + postgresSpecs.length === 0
        ? 'no PostgreSQL-only test files changed'
        : 'set DB_CLIENT=pg and database connection settings, then run pnpm check:changed',
    'PostgreSQL tests',
    [
      'pnpm',
      'quick:test',
      ...[...postgresTargets, ...postgresStaticFallback].map((path) => `--files=${path}`),
    ],
    { env: { DB_CLIENT: 'pg' }, countsTests: true, requiresTests: true }
  )
  const postgresStep =
    postgresSpecs.length > 0 ||
    (postgres && (postgresTargets.length > 0 || postgresStaticFallback.length > 0))
      ? [postgresCheck]
      : []

  return [
    formatAll
      ? { label: 'format', command: ['pnpm', 'format:check'] }
      : buildCheckStep(formattable.length > 0, 'no changed files to format', 'format', [
          'pnpm',
          'exec',
          'prettier',
          '--check',
          '--ignore-unknown',
          '--no-error-on-unmatched-pattern',
          '--',
          ...formattable,
        ]),
    // The repository's own lint script carries the zero-warning limit for every caller.
    buildCheckStep(paths.some(isLintable), 'no lintable files changed', 'lint', ['pnpm', 'lint']),
    buildCheckStep(
      paths.some(
        (path) =>
          (isTypeScript(path) && !isEslintIgnored(path)) ||
          path === 'tsconfig.json' ||
          dependencyFiles.includes(path)
      ),
      'no TypeScript or type configuration changed',
      'typecheck',
      ['pnpm', 'typecheck']
    ),
    buildCheckStep(documentationChanged, 'no documentation inputs changed', 'docs:check', [
      'pnpm',
      'docs:check',
    ]),
    ...(!shouldRunFullSuite
      ? [specsOnly, ...postgresStep]
      : staticOnly
        ? [
            { label: 'test suite', skip: '--static leaves out pnpm quick:test' },
            specsOnly,
            ...postgresStep,
          ]
        : [
            {
              label: 'tests',
              command: ['pnpm', 'quick:test'],
              env: { DB_CLIENT: 'better-sqlite3' },
              countsTests: true,
              requiresTests: true,
            },
            ...(postgres
              ? [
                  {
                    label: 'PostgreSQL tests',
                    command: ['pnpm', 'quick:test'],
                    env: { DB_CLIENT: 'pg' },
                    countsTests: true,
                    requiresTests: true,
                  } satisfies ChangedCheckStep,
                ]
              : postgresStep),
          ]),
    buildSuiteStep(packageChanged, 'no package source changed', 'build', ['pnpm', 'build']),
    buildSuiteStep(documentationChanged, 'no documentation inputs changed', 'docs:build', [
      'pnpm',
      'docs:build',
    ]),
  ]
}

/** Count the tests a Japa run executed from its summary line; 0 when none ran. */
export function countExecutedTests(output: string): number {
  // eslint-disable-next-line no-control-regex
  const summary = output.replace(/\u001b\[[0-9;]*m/g, '').match(/^\s*Tests\s+(.+)$/m)?.[1] ?? ''
  return [...summary.matchAll(/(\d+) (passed|failed|regression)/g)].reduce(
    (total, match) => total + Number(match[1]),
    0
  )
}
