#!/usr/bin/env node

/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { spawnSync } from 'node:child_process'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { runConsumerApp } from './helpers/consumer/consumer_app.ts'
import { interruptionExitCode, redact, runCommand } from './helpers/consumer/harness.ts'
import { startManagedPostgres } from './helpers/consumer/managed_postgres.ts'
import {
  databases,
  externalPostgres,
  profiles,
  repoRoot,
  tempRoot,
} from './helpers/consumer/settings.ts'

async function packCandidate() {
  runCommand({ command: 'pnpm', args: ['build'], cwd: repoRoot })
  const destination = join(tempRoot, 'package')
  await mkdir(destination)
  runCommand({ command: 'pnpm', args: ['pack', '--pack-destination', destination], cwd: repoRoot })
  const entries = await readdir(destination)
  const archives = entries.filter((entry) => entry.endsWith('.tgz'))
  if (archives.length !== 1)
    throw new Error(`Expected one package archive; found ${archives.length}`)
  return join(destination, archives[0])
}

const postgres = { owned: false }

function startPostgres() {
  if (!databases.includes('pg') || externalPostgres) return
  startManagedPostgres(
    {
      isRunning: () => {
        const name = process.env.PG_CONTAINER_NAME ?? 'confirm-action-password-pg16'
        const result = spawnSync(
          'docker',
          ['container', 'ls', '-q', '--filter', `name=^/${name}$`],
          { cwd: repoRoot, encoding: 'utf8' }
        )
        return result.status === 0 && result.stdout.trim().length > 0
      },
      start: () => runCommand({ command: 'bash', args: ['bin/pg.sh', 'start'], cwd: repoRoot }),
    },
    postgres
  )
}

try {
  const archive = await packCandidate()
  startPostgres()
  for (const profile of profiles) {
    for (const database of databases) {
      const result = await runConsumerApp(archive, profile, database)
      console.log(`\nInstalled-consumer gate passed (${profile}, ${database})`)
      console.log(`Installed package: ${result.installedPath}`)
      console.log(`Installed version: ${result.version}`)
    }
  }
  await rm(tempRoot, { recursive: true, force: true })
} catch (error) {
  console.error(redact(error instanceof Error ? (error.stack ?? error.message) : error))
  console.error(`Consumer run directory kept for inspection: ${tempRoot}`)
  process.exitCode = 1
} finally {
  if (postgres.owned) {
    try {
      runCommand({ command: 'bash', args: ['bin/pg.sh', 'stop'], cwd: repoRoot, cleanup: true })
    } catch (error) {
      console.error(redact(error instanceof Error ? (error.stack ?? error.message) : error))
      process.exitCode = 1
    }
  }
}
await new Promise((resolve) => setImmediate(resolve))
process.exitCode = interruptionExitCode() ?? process.exitCode
