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
import { test } from '@japa/runner'
import { assertSafeTempRoot, repoRoot } from '../bin/helpers/consumer/settings.ts'
import { runCommand } from '../bin/helpers/consumer/harness.ts'

const manifest = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
const environment = { ...process.env }
delete environment.NODE_OPTIONS
delete environment.NODE_PATH
delete environment.TS_EXEC_PWD
const requiredExports = {
  '.': './build/index.js',
  './types': './build/src/types.js',
  './testing': './build/src/testing/main.js',
  './services/main': './build/services/main.js',
  './password_confirmations_provider': './build/providers/password_confirmations_provider.js',
}
const requiredFiles = [
  'CHANGELOG.md',
  'LICENSE.md',
  'README.md',
  'build/configure.d.ts',
  'build/configure.js',
  'build/index.d.ts',
  'build/index.js',
  'build/providers/password_confirmations_provider.d.ts',
  'build/providers/password_confirmations_provider.js',
  'build/services/main.d.ts',
  'build/services/main.js',
  'build/src/authorization.d.ts',
  'build/src/authorization.js',
  'build/src/debug.d.ts',
  'build/src/debug.js',
  'build/src/define_config.d.ts',
  'build/src/define_config.js',
  'build/src/errors.d.ts',
  'build/src/errors.js',
  'build/src/intent_hash.d.ts',
  'build/src/intent_hash.js',
  'build/src/password_confirmations.d.ts',
  'build/src/password_confirmations.js',
  'build/src/password_confirmations_fake_scope.d.ts',
  'build/src/password_confirmations_fake_scope.js',
  'build/src/password_confirmations_fakes.d.ts',
  'build/src/password_confirmations_fakes.js',
  'build/src/sql_identifier.d.ts',
  'build/src/sql_identifier.js',
  'build/src/testing/main.d.ts',
  'build/src/testing/main.js',
  'build/src/types.d.ts',
  'build/src/types.js',
  'build/stubs/config/password_confirmations.stub',
  'build/stubs/main.d.ts',
  'build/stubs/main.js',
  'build/stubs/migrations/create_password_confirmations_table.stub',
  'package.json',
]

test.group('Package exports', () => {
  test('declares all five built ESM exports', () => {
    assert.deepEqual(manifest.exports, requiredExports)
  })
  if (!process.env.TEST_BUILT_EXPORTS) return

  test('build excludes tests and tooling directories', async () => {
    const entries = await readdir(new URL('../build/', import.meta.url))
    for (const directory of ['tests', 'bin'])
      assert.ok(!entries.includes(directory), `Unexpected build/${directory}`)
  })

  test('loads built entries and checks the packed inventory', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'confirm-action-built-exports-'))
    try {
      await assertSafeTempRoot(tempRoot)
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
      const archives = files.filter((file) => file.endsWith('.tgz'))
      assert.equal(archives.length, 1, 'pnpm pack must create one archive')
      const [archive] = archives
      const archiveOutput = await runCommand({
        command: 'tar',
        args: ['-tzf', join(archiveDirectory, archive)],
        cwd: repoRoot,
      })
      const entries = archiveOutput
        .trim()
        .split('\n')
        .map((path) => path.replace(/^package\//, ''))
      assert.deepEqual(
        entries.sort(),
        requiredFiles,
        'Packed files must match the package allowlist'
      )
      console.log(`Built exports and packed-file allowlist passed (${entries.length} files)`)
    } finally {
      await rm(tempRoot, { recursive: true, force: true })
    }
  })
})
