/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseConsumerArguments } from './arguments.ts'

export const packageName = '@kevinjohn/adonisjs-confirm-action-with-password'
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
export const fixtureRoot = join(repoRoot, 'tests/fixtures/packed_consumer')

if (Number(process.versions.node.split('.')[0]) !== 24) {
  throw new Error(`The installed-consumer gate requires Node 24; found ${process.versions.node}`)
}

export type { Database, Profile } from './arguments.ts'
export const { profiles, databases } = parseConsumerArguments(process.argv.slice(2))
export const externalPostgres = process.env.CONSUMER_PG_EXTERNAL === '1'
export const tempRoot = await mkdtemp(join(tmpdir(), 'adonisjs-confirm-action-consumer-'))

export function readConsumerEnvironment(appRoot: string, database: 'sqlite' | 'pg') {
  const inherited = { ...process.env }
  if (database === 'pg' && !externalPostgres) {
    for (const name of Object.keys(inherited)) {
      if (name.startsWith('PG')) delete inherited[name]
    }
    inherited.DB_HOST = '127.0.0.1'
    inherited.DB_USER = 'package_test'
    inherited.DB_PASSWORD = 'package_test'
    inherited.DB_DATABASE = 'package_test'
  }
  const environment: NodeJS.ProcessEnv = {
    ...inherited,
    CI: 'true',
    NODE_ENV: 'test',
    DB_CLIENT: database === 'pg' ? 'pg' : 'better-sqlite3',
    DB_HOST: process.env.DB_HOST ?? '127.0.0.1',
    DB_PORT: process.env.DB_PORT ?? '55434',
    DB_USER: process.env.DB_USER ?? 'package_test',
    DB_PASSWORD: process.env.DB_PASSWORD ?? 'package_test',
    DB_DATABASE: process.env.DB_DATABASE ?? 'package_test',
  }
  if (database === 'sqlite') {
    return { ...environment, DB_DATABASE: join(appRoot, 'db.sqlite3') }
  }
  if (externalPostgres) return environment
  return {
    ...environment,
    DB_HOST: '127.0.0.1',
    DB_PORT: process.env.DB_PORT ?? '55434',
    DB_USER: 'package_test',
    DB_PASSWORD: 'package_test',
    DB_DATABASE: 'package_test',
  }
}
