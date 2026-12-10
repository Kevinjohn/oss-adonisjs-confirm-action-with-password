/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import assert from 'node:assert/strict'
import { access, readFile, realpath, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { copyFixture } from './fixture.ts'
import { runCommand } from './harness.ts'
import { verifyPostgresMigration, withPostgresSchema } from './postgres.ts'
import {
  type Database,
  type Profile,
  fixtureRoot,
  packageName,
  readConsumerEnvironment,
  repoRoot,
  tempRoot,
} from './settings.ts'

const floorPeers = {
  '@adonisjs/assembler': '8.0.0',
  '@adonisjs/core': '7.0.0',
  '@adonisjs/limiter': '3.0.0',
  '@adonisjs/lucid': '22.4.2',
  '@adonisjs/session': '8.1.0',
  '@kevinjohn/adonisjs-account-kit': '0.17.3',
  '@vinejs/vine': '4.4.0',
  'typescript': '5.9.3',
}

const latestPeers = {
  '@adonisjs/assembler': '^8.0.0',
  '@adonisjs/core': '^7.0.0',
  '@adonisjs/limiter': '^3.0.0',
  '@adonisjs/lucid': '^22.4.2',
  '@adonisjs/session': '^8.1.0',
  '@kevinjohn/adonisjs-account-kit': '0.17.3',
  '@vinejs/vine': '^4.4.0',
  'typescript': '^6.0.3',
}

async function installPackedPackage(appRoot: string, archive: string, profile: Profile) {
  const packageJson = {
    name: `confirm-action-consumer-${profile}`,
    private: true,
    type: 'module',
    packageManager: 'pnpm@11.23.0',
    dependencies: {
      [packageName]: `file:${archive}`,
      '@adonisjs/assembler':
        profile === 'floor'
          ? floorPeers['@adonisjs/assembler']
          : latestPeers['@adonisjs/assembler'],
      '@adonisjs/core':
        profile === 'floor' ? floorPeers['@adonisjs/core'] : latestPeers['@adonisjs/core'],
      '@adonisjs/limiter':
        profile === 'floor' ? floorPeers['@adonisjs/limiter'] : latestPeers['@adonisjs/limiter'],
      '@adonisjs/lucid':
        profile === 'floor' ? floorPeers['@adonisjs/lucid'] : latestPeers['@adonisjs/lucid'],
      '@adonisjs/session':
        profile === 'floor' ? floorPeers['@adonisjs/session'] : latestPeers['@adonisjs/session'],
      '@kevinjohn/adonisjs-account-kit':
        'https://github.com/Kevinjohn/oss-adonisjs-account-kit/releases/download/v0.17.3/kevinjohn-adonisjs-account-kit-0.17.3.tgz',
      '@vinejs/vine':
        profile === 'floor' ? floorPeers['@vinejs/vine'] : latestPeers['@vinejs/vine'],
      'better-sqlite3': '^13.0.0',
      'luxon': profile === 'floor' ? '3.4.4' : '^3.4.4',
      'pg': '^8.0.0',
    },
    devDependencies: {
      '@poppinss/ts-exec': '^1.5.2',
      '@types/luxon': '^3.0.0',
      '@types/node': '^24.0.0',
      'typescript': profile === 'floor' ? floorPeers.typescript : latestPeers.typescript,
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
    `allowBuilds:\n  '@swc/core': true\n  better-sqlite3: true\n  esbuild: true\n`
  )
  assert.equal(
    runCommand({ command: 'pnpm', args: ['--version'], cwd: appRoot }).trim(),
    '11.23.0',
    'The packed consumer must use the package manager version declared by the repository'
  )
  const storePath = runCommand({ command: 'pnpm', args: ['store', 'path'], cwd: repoRoot }).trim()
  runCommand({
    command: 'pnpm',
    args: ['install', '--no-frozen-lockfile', '--store-dir', storePath],
    cwd: appRoot,
  })
}

async function inspectInstalledPackage(appRoot: string, profile: Profile) {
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
  assert.equal(metadata.version, '0.13.0')
  if (profile === 'floor') {
    for (const [name, version] of Object.entries(floorPeers)) {
      const peer = JSON.parse(
        await readFile(join(appRoot, 'node_modules', name, 'package.json'), 'utf8')
      )
      assert.equal(peer.version, version, `${name} did not resolve to the declared floor`)
    }
  }
  return { installedPath, version: metadata.version }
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
    runCommand({
      command: process.execPath,
      args: ['--input-type=module', '-e', expression],
      cwd: appRoot,
      environment,
    })
    const declaration = join(appRoot, 'node_modules', packageName, target.replace(/\.js$/, '.d.ts'))
    await access(declaration)
  }
  runCommand({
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

function typecheckPublicApi(appRoot: string, environment: NodeJS.ProcessEnv) {
  for (const [compiler, version] of [
    ['typescript5', '5.9.3'],
    ['typescript6', '6.0.3'],
  ]) {
    const path = `node_modules/${compiler}/bin/tsc`
    assert.equal(
      runCommand({
        command: process.execPath,
        args: [path, '--version'],
        cwd: appRoot,
        environment,
      }).trim(),
      `Version ${version}`
    )
    runCommand({ command: process.execPath, args: [path, '--noEmit'], cwd: appRoot, environment })
  }
}

async function runConsumerHost(appRoot: string, environment: NodeJS.ProcessEnv, profile: Profile) {
  runCommand({
    command: process.execPath,
    args: [
      '--import=@poppinss/ts-exec',
      'host.ts',
      packageName,
      '0.13.0',
      profile === 'floor' ? '5.9.3' : '6.0.3',
    ],
    cwd: appRoot,
    environment,
  })
}

/** Install the packed release into a clean host, then boot it against each selected database. */
export async function runConsumerApp(archive: string, profile: Profile, database: Database) {
  const appRoot = join(tempRoot, `${profile}-${database}`)
  await copyFixture(fixtureRoot, appRoot)
  await installPackedPackage(appRoot, archive, profile)
  const installed = await inspectInstalledPackage(appRoot, profile)
  const environment = readConsumerEnvironment(appRoot, database)
  await verifyExports(appRoot, environment)
  await withPostgresSchema(environment, async (isolatedEnvironment, schema, client) => {
    await runConsumerHost(appRoot, isolatedEnvironment, profile)
    if (schema && client) await verifyPostgresMigration(client, schema)
  })
  typecheckPublicApi(appRoot, environment)
  return { appRoot, ...installed }
}
