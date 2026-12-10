#!/usr/bin/env node

/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertSafeTempRoot, repoRoot } from './helpers/consumer/settings.ts'
import { runCommand } from './helpers/consumer/harness.ts'

const manifest = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
const environment = { ...process.env }
delete environment.NODE_OPTIONS
delete environment.NODE_PATH
delete environment.TS_EXEC_PWD
const tempRoot = await mkdtemp(join(tmpdir(), 'confirm-action-built-exports-'))

try {
  await assertSafeTempRoot(tempRoot)
  const requiredExports = {
    '.': './build/index.js',
    './types': './build/src/types.js',
    './testing': './build/src/testing/main.js',
    './services/main': './build/services/main.js',
    './password_confirmations_provider': './build/providers/password_confirmations_provider.js',
  }
  assert.deepEqual(
    manifest.exports,
    requiredExports,
    'The package must retain its five public exports'
  )
  for (const [subpath, target] of Object.entries(requiredExports)) {
    assert.ok(target.startsWith('./build/'), `${subpath} must target a built entry`)
    const javascript = join(repoRoot, target)
    await stat(javascript)
    await stat(javascript.replace(/\.js$/, '.d.ts'))
    const specifier = subpath === '.' ? manifest.name : `${manifest.name}/${subpath.slice(2)}`
    const expression =
      subpath === './services/main'
        ? `import.meta.resolve(${JSON.stringify(specifier)})`
        : `await import(${JSON.stringify(specifier)})`
    await runCommand({
      command: process.execPath,
      args: ['--input-type=module', '-e', expression],
      cwd: repoRoot,
      environment,
    })
  }

  await assert.rejects(
    import(`${manifest.name}/src/password_confirmations.ts`),
    (error: NodeJS.ErrnoException) => error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED'
  )
  await assert.rejects(
    import(`${manifest.name}/build/index.js`),
    (error: NodeJS.ErrnoException) => error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED'
  )

  const archiveDirectory = join(tempRoot, 'archive')
  await mkdir(archiveDirectory)
  await runCommand({
    command: 'pnpm',
    args: ['pack', '--pack-destination', archiveDirectory],
    cwd: repoRoot,
  })
  const files = await readdir(archiveDirectory)
  const [archive] = files.filter((file) => file.endsWith('.tgz'))
  assert.ok(archive, 'pnpm pack must create one archive')
  const archiveOutput = await runCommand({
    command: 'tar',
    args: ['-tzf', join(archiveDirectory, archive)],
    cwd: repoRoot,
  })
  const entries = archiveOutput
    .trim()
    .split('\n')
    .map((path) => path.replace(/^package\//, ''))
  for (const target of Object.values(manifest.exports) as string[]) {
    assert.ok(entries.includes(target.slice(2)), `Archive is missing export target ${target}`)
    assert.ok(entries.includes(target.replace(/^\.\//, '').replace(/\.js$/, '.d.ts')))
  }
  for (const file of [
    'CHANGELOG.md',
    'build/index.js',
    'build/index.d.ts',
    'build/configure.js',
    'build/configure.d.ts',
    'build/stubs/main.js',
    'build/stubs/main.d.ts',
    'build/stubs/config/password_confirmations.stub',
    'build/stubs/migrations/create_password_confirmations_table.stub',
    'build/providers/password_confirmations_provider.js',
    'build/providers/password_confirmations_provider.d.ts',
  ]) {
    assert.ok(entries.includes(file), `Archive is missing required package file ${file}`)
  }
  for (const entry of entries) {
    assert.ok(
      entry === 'package.json' ||
        entry === 'README.md' ||
        entry === 'LICENSE.md' ||
        entry === 'CHANGELOG.md' ||
        entry.startsWith('build/'),
      `Packed file falls outside the package allowlist: ${entry}`
    )
    assert.ok(!entry.startsWith('build/bin/'), `Archive includes build tooling: ${entry}`)
    assert.ok(!entry.startsWith('build/tests/'), `Archive includes tests: ${entry}`)
  }
  console.log(`Built exports and packed-file allowlist passed (${entries.length} files)`)
} finally {
  await rm(tempRoot, { recursive: true, force: true })
}
