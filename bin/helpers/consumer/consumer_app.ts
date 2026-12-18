/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import { copyFixture } from './fixture.ts'
import { runCommand } from './harness.ts'
import { withPostgresSchema } from './postgres.ts'
import {
  suiteDependencies,
  suiteOverrides,
  verifyInstalledArchive,
  type SuiteArchive,
} from '../../helpers/consumer_suite_archives.ts'
import {
  type Database,
  type Profile,
  fixtureRoot,
  packageName,
  readConsumerEnvironment,
  repoRoot,
} from './settings.ts'

const candidateManifest = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))

function peerVersions(profile: Profile, manifest = candidateManifest) {
  return Object.fromEntries(
    Object.entries(manifest.peerDependencies as Record<string, string>).map(([name, range]) => {
      const selectors = range.split('||').map((part: string) => part.trim())
      const selector = profile === 'floor' ? selectors[0] : selectors.join(' || ')
      return [name, profile === 'floor' ? selector.replace(/^[~^]/, '') : selector]
    })
  ) as Record<string, string>
}

async function installPackedPackage(
  appRoot: string,
  archive: string,
  profile: Profile,
  suiteArchives: SuiteArchive[] = []
) {
  const packedManifest = JSON.parse(
    execFileSync('tar', ['-xOf', archive, 'package/package.json'], { encoding: 'utf8' })
  )
  const peers = peerVersions(profile, packedManifest)
  const packageJson = {
    name: `confirm-action-consumer-${profile}`,
    private: true,
    type: 'module',
    packageManager: candidateManifest.packageManager,
    dependencies: {
      [packageName]: `file:${archive}`,
      ...suiteDependencies(suiteArchives),
      ...Object.fromEntries(
        Object.entries(peers).filter(
          ([name]) => name !== 'typescript' && name !== '@kevinjohn/adonisjs-account-kit'
        )
      ),
      '@kevinjohn/adonisjs-account-kit': suiteArchives.some(
        ({ name }) => name === '@kevinjohn/adonisjs-account-kit'
      )
        ? `file:${suiteArchives.find(({ name }) => name === '@kevinjohn/adonisjs-account-kit')!.path}`
        : `https://github.com/Kevinjohn/oss-adonisjs-account-kit/releases/download/v${peers['@kevinjohn/adonisjs-account-kit']}/kevinjohn-adonisjs-account-kit-${peers['@kevinjohn/adonisjs-account-kit']}.tgz`,
      'better-sqlite3': '^13.0.0',
      'luxon': profile === 'floor' ? '3.4.4' : '^3.4.4',
      'pg': '^8.0.0',
    },
    devDependencies: {
      '@poppinss/ts-exec': '^1.5.2',
      '@types/luxon': '^3.0.0',
      '@types/node': '^24.0.0',
      'typescript': peers.typescript,
      'typescript5': 'npm:typescript@5.9.3',
      'typescript6': 'npm:typescript@6.0.3',
    },
  }
  await writeFile(join(appRoot, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`)
  await writeFile(
    join(appRoot, 'tsconfig.json'),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: 'ESNext',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          rewriteRelativeImportExtensions: true,
          strict: true,
          skipLibCheck: true,
          noEmit: true,
          types: ['node'],
        },
        include: [
          'host.ts',
          'adonisrc.ts',
          'start/env.ts',
          'start/kernel.ts',
          'config/password_confirmations.ts',
          'database/migrations/**/*.ts',
        ],
      },
      null,
      2
    )}\n`
  )
  await writeFile(
    join(appRoot, 'pnpm-workspace.yaml'),
    `${JSON.stringify(
      {
        allowBuilds: { '@swc/core': true, 'better-sqlite3': true, 'esbuild': true },
        overrides: suiteOverrides(suiteArchives),
      },
      null,
      2
    )}\n`
  )
  const environment = consumerLoaderEnvironment(appRoot)
  const pnpmVersion = await runCommand({
    command: 'pnpm',
    args: ['--version'],
    cwd: appRoot,
    environment,
  })
  assert.equal(
    pnpmVersion.trim(),
    candidateManifest.packageManager.split('@').at(-1),
    'The packed consumer must use the package manager version declared by the repository'
  )
  const storeOutput = await runCommand({ command: 'pnpm', args: ['store', 'path'], cwd: repoRoot })
  const storePath = storeOutput.trim()
  await runCommand({
    command: 'pnpm',
    args: ['install', '--no-frozen-lockfile', '--store-dir', storePath],
    cwd: appRoot,
    environment,
  })
}

function versionSatisfies(actual: string, range: string) {
  const compare = (left: string, right: string) => {
    const a = left.split('.').map((part) => Number(part.split('-')[0]))
    const b = right.split('.').map((part) => Number(part.split('-')[0]))
    for (let index = 0; index < 3; index++) {
      if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) - (b[index] ?? 0)
    }
    return 0
  }
  return range.split('||').some((expression) => {
    const selector = expression.trim()
    const caret = selector.startsWith('^')
    const floor = selector.replace(/^[~^]/, '')
    if (compare(actual, floor) < 0) return false
    if (!caret) return actual === floor
    const major = Number(floor.split('.')[0])
    return major === 0 || Number(actual.split('.')[0]) === major
  })
}

function consumerLoaderEnvironment(appRoot: string) {
  const environment = { ...process.env }
  delete environment.NODE_OPTIONS
  delete environment.NODE_PATH
  environment.TS_EXEC_PWD = appRoot
  return environment
}

async function inspectInstalledPackage(
  appRoot: string,
  profile: Profile,
  phase: 'configure' | 'runtime',
  expectedVersion = candidateManifest.version,
  suiteArchives: SuiteArchive[] = [],
  candidatePeerDependencies = candidateManifest.peerDependencies
) {
  const packageRoot = join(appRoot, 'node_modules', packageName)
  const installedPath = await realpath(packageRoot)
  const appModules = await realpath(join(appRoot, 'node_modules'))
  const sourceRoot = await realpath(repoRoot)
  assert.ok(
    installedPath.startsWith(`${appModules}${sep}`),
    `Unexpected install path: ${installedPath}`
  )
  assert.ok(!installedPath.startsWith(`${sourceRoot}${sep}`), 'Consumer resolved package source')
  const metadata = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'))
  assert.equal(metadata.name, packageName)
  assert.equal(metadata.version, expectedVersion)
  for (const archive of suiteArchives)
    await verifyInstalledArchive(archive, join(appRoot, 'node_modules', archive.name))
  const installedPeers: Record<string, string> = {}
  const packageRequire = createRequire(join(installedPath, 'package.json'))
  for (const [name, range] of Object.entries(
    peerVersions(profile, { peerDependencies: candidatePeerDependencies })
  )) {
    if (phase === 'runtime' && name === '@adonisjs/assembler') continue
    const peerRoot = join(appRoot, 'node_modules', name)
    const peer = JSON.parse(await readFile(join(peerRoot, 'package.json'), 'utf8'))
    const peerPath = await realpath(peerRoot)
    assert.ok(peerPath.startsWith(`${appModules}${sep}`), `${name} resolved outside the consumer`)
    let actualRoot = dirname(await realpath(packageRequire.resolve(name)))
    while (true) {
      const peerManifest = await readFile(join(actualRoot, 'package.json'), 'utf8')
        .then((contents) => JSON.parse(contents) as { name?: string })
        .catch((error) => {
          if (error.code === 'ENOENT') return undefined
          throw error
        })
      if (peerManifest?.name === name) break
      const parent = dirname(actualRoot)
      assert.notEqual(parent, actualRoot, `${name} did not resolve from the installed candidate`)
      actualRoot = parent
    }
    assert.equal(await realpath(actualRoot), peerPath, `${name} candidate peer resolution differs`)
    installedPeers[name] = peer.version
    if (profile === 'floor') {
      const lower = range.split('||')[0].trim().replace(/^[~^]/, '')
      assert.equal(peer.version, lower, `${name} did not resolve to the declared floor`)
    } else {
      assert.ok(
        versionSatisfies(peer.version, range),
        `${name}@${peer.version} is outside ${range}`
      )
    }
  }
  return { installedPath, version: metadata.version, peers: installedPeers }
}

async function verifyExports(appRoot: string, environment: NodeJS.ProcessEnv) {
  const manifest = JSON.parse(
    await readFile(join(appRoot, 'node_modules', packageName, 'package.json'), 'utf8')
  )
  for (const [subpath, target] of Object.entries(manifest.exports) as [string, string][]) {
    const specifier = subpath === '.' ? packageName : `${packageName}/${subpath.slice(2)}`
    const expression =
      subpath === './services/main'
        ? `import.meta.resolve(${JSON.stringify(specifier)})`
        : `await import(${JSON.stringify(specifier)})`
    await runCommand({
      command: process.execPath,
      args: ['--input-type=module', '-e', expression],
      cwd: appRoot,
      environment,
    })
    const declaration = join(appRoot, 'node_modules', packageName, target.replace(/\.js$/, '.d.ts'))
    await access(declaration)
  }
  await runCommand({
    command: process.execPath,
    args: [
      '--input-type=module',
      '-e',
      `try { await import(${JSON.stringify(`${packageName}/src/password_confirmations.ts`)}); throw new Error('Unexported package path resolved') } catch (error) { if (error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error }`,
    ],
    cwd: appRoot,
    environment,
  })
}

async function typecheckPublicApi(appRoot: string, environment: NodeJS.ProcessEnv) {
  for (const [compiler, version] of [
    ['typescript5', '5.9.3'],
    ['typescript6', '6.0.3'],
  ]) {
    const path = `node_modules/${compiler}/bin/tsc`
    const compilerVersion = await runCommand({
      command: process.execPath,
      args: [path, '--version'],
      cwd: appRoot,
      environment,
    })
    assert.equal(compilerVersion.trim(), `Version ${version}`)
    await runCommand({
      command: process.execPath,
      args: [path, '--noEmit'],
      cwd: appRoot,
      environment,
    })
  }
}

async function runConsumerHost(
  appRoot: string,
  environment: NodeJS.ProcessEnv,
  candidateVersion: string,
  compiler: string,
  phase: 'configure' | 'runtime'
) {
  await runCommand({
    command: process.execPath,
    args: ['--import=@poppinss/ts-exec', 'host.ts', packageName, candidateVersion, compiler, phase],
    cwd: appRoot,
    environment,
  })
}

/** Install the packed release into a clean host, then boot it against each selected database. */
export async function runConsumerApp(
  archive: string,
  profile: Profile,
  database: Database,
  tempRoot: string,
  externalPostgres = false,
  suite?: {
    archives: SuiteArchive[]
    version: string
    peerDependencies: Record<string, string>
  }
) {
  const appRoot = join(tempRoot, `${profile}-${database}`)
  await copyFixture(fixtureRoot, appRoot)
  await installPackedPackage(appRoot, archive, profile, suite?.archives)
  const configureInstall = await inspectInstalledPackage(
    appRoot,
    profile,
    'configure',
    suite?.version,
    suite?.archives,
    suite?.peerDependencies
  )
  const environment = readConsumerEnvironment(appRoot, database, externalPostgres)
  await verifyExports(appRoot, environment)
  await runConsumerHost(
    appRoot,
    environment,
    suite?.version ?? candidateManifest.version,
    configureInstall.peers.typescript,
    'configure'
  )
  await runCommand({
    command: 'pnpm',
    args: ['remove', '@adonisjs/assembler'],
    cwd: appRoot,
    environment: consumerLoaderEnvironment(appRoot),
  })
  await rm(join(appRoot, 'node_modules'), { recursive: true, force: true })
  await rm(join(appRoot, 'pnpm-lock.yaml'), { force: true })
  await runCommand({
    command: 'pnpm',
    args: ['install', '--no-frozen-lockfile'],
    cwd: appRoot,
    environment: consumerLoaderEnvironment(appRoot),
  })
  const runtimeInstall = await inspectInstalledPackage(
    appRoot,
    profile,
    'runtime',
    suite?.version,
    suite?.archives,
    suite?.peerDependencies
  )
  await withPostgresSchema(environment, async (isolatedEnvironment) => {
    await runConsumerHost(
      appRoot,
      isolatedEnvironment,
      suite?.version ?? candidateManifest.version,
      runtimeInstall.peers.typescript,
      'runtime'
    )
  })
  await typecheckPublicApi(appRoot, environment)
  return { appRoot, ...runtimeInstall }
}
