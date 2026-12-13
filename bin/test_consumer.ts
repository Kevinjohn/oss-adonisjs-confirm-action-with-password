#!/usr/bin/env node

/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { runConsumerApp } from './helpers/consumer/consumer_app.ts'
import { parseConsumerArguments } from './helpers/consumer/arguments.ts'
import {
  installConsumerSignals,
  interruptionExitCode,
  redact,
  runCommand,
} from './helpers/consumer/harness.ts'
import { clusterInUse, managedPostgresInvocation } from './helpers/consumer/managed_postgres.ts'
import { assertSafeTempRoot, readPostgresPort, repoRoot } from './helpers/consumer/settings.ts'
import {
  readSuiteInputs,
  suiteRuntimeClosure,
  verifyOriginalPins,
} from './helpers/consumer_suite_archives.ts'

async function packCandidate() {
  await runCommand({ command: 'pnpm', args: ['build'], cwd: repoRoot })
  const destination = join(tempRoot, 'package')
  await mkdir(destination)
  await runCommand({
    command: 'pnpm',
    args: ['pack', '--pack-destination', destination],
    cwd: repoRoot,
  })
  const entries = await readdir(destination)
  const archives = entries.filter((entry) => entry.endsWith('.tgz'))
  if (archives.length !== 1)
    throw new Error(`Expected one package archive; found ${archives.length}`)
  return join(destination, archives[0])
}

const { profiles, databases } = parseConsumerArguments(process.argv.slice(2))
const suite = await readSuiteInputs(
  process.env,
  '@kevinjohn/adonisjs-confirm-action-with-password',
  'oss-adonisjs-confirm-action-with-password'
)
if (suite && (profiles.length !== 1 || databases.length !== 1))
  throw new Error('Suite archive runs need one --profile and one --database')
const externalPostgres = process.env.CONSUMER_PG_EXTERNAL === '1'
if (databases.includes('pg')) readPostgresPort(process.env.DB_PORT)
installConsumerSignals()
const tempRoot = await mkdtemp(join(tmpdir(), 'adonisjs-confirm-action-consumer-'))
try {
  await assertSafeTempRoot(tempRoot)
} catch (error) {
  await rm(tempRoot, { recursive: true, force: true })
  throw error
}
const postgres = { invocation: managedPostgresInvocation(), started: false }

async function startPostgres() {
  if (!databases.includes('pg') || externalPostgres) return
  const environment = { ...process.env, PG_INVOCATION_ID: postgres.invocation }
  try {
    await runCommand({
      command: 'bash',
      args: ['bin/pg.sh', 'consumer', 'start'],
      cwd: repoRoot,
      environment,
    })
  } catch (error) {
    if (String(error).includes('already in use')) throw new Error(clusterInUse)
    throw error
  }
  postgres.started = true
}

try {
  const archive = suite?.candidate.path ?? (await packCandidate())
  const candidateManifest = suite
    ? JSON.parse(
        await runCommand({
          command: 'tar',
          args: ['-xOf', archive, 'package/package.json'],
          cwd: repoRoot,
        })
      )
    : JSON.parse(await readFile(`${repoRoot}/package.json`, 'utf8'))
  const runtimeArchives = suite ? await suiteRuntimeClosure(suite.archives, suite.candidate) : []
  if (suite)
    await verifyOriginalPins(
      suite.archives.map((entry) => ({
        path: entry.path,
        value: JSON.parse(
          execFileSync('tar', ['-xOf', entry.path, 'package/package.json'], { encoding: 'utf8' })
        ),
      })),
      suite.archives
    )
  await startPostgres()
  for (const profile of profiles) {
    for (const database of databases) {
      const result = await runConsumerApp(
        archive,
        profile,
        database,
        tempRoot,
        externalPostgres,
        suite
          ? {
              archives: runtimeArchives,
              version: candidateManifest.version,
              peerDependencies: candidateManifest.peerDependencies,
            }
          : undefined
      )
      console.log(`\nInstalled-consumer gate passed (${profile}, ${database})`)
      console.log(`Installed package: ${result.installedPath}`)
      console.log(`Installed version: ${result.version}`)
      if (suite)
        await writeFile(
          suite.evidencePath,
          JSON.stringify(
            {
              name: suite.candidate.name,
              version: suite.candidate.version,
              sha256: createHash('sha256')
                .update(await readFile(archive))
                .digest('hex'),
              profile,
              database,
              archives: Object.fromEntries(
                runtimeArchives.map(({ name, sha256 }) => [name, sha256])
              ),
            },
            null,
            2
          ) + '\n'
        )
    }
  }
} catch (error) {
  console.error(redact(error instanceof Error ? error.message : error))
  process.exitCode = 1
} finally {
  if (postgres.started || (!externalPostgres && databases.includes('pg'))) {
    try {
      await runCommand({
        command: 'bash',
        args: ['bin/pg.sh', 'consumer', 'stop'],
        cwd: repoRoot,
        environment: { ...process.env, PG_INVOCATION_ID: postgres.invocation },
        cleanup: true,
      })
    } catch (error) {
      console.error(redact(error instanceof Error ? error.message : error))
      process.exitCode = 1
    }
  }
  await rm(tempRoot, { recursive: true, force: true })
}
await new Promise((resolve) => setImmediate(resolve))
process.exitCode = interruptionExitCode() ?? process.exitCode
