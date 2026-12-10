/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { dirname, join, resolve, sep } from 'node:path'
import { stat, realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

export const packageName = '@kevinjohn/adonisjs-confirm-action-with-password'
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
export const fixtureRoot = join(repoRoot, 'tests/fixtures/packed_consumer')

if (Number(process.versions.node.split('.')[0]) !== 24) {
  throw new Error(`The installed-consumer gate requires Node 24; found ${process.versions.node}`)
}

export type { Database, Profile } from './arguments.ts'

export function readPostgresPort(value: string | undefined) {
  if (value === undefined) return undefined
  const port = Number(value)
  if (!/^[1-9][0-9]{0,4}$/.test(value) || port > 65_535) {
    throw new Error('DB_PORT must be an integer from 1 to 65535')
  }
  return port
}

export function readConsumerEnvironment(
  appRoot: string,
  database: 'sqlite' | 'pg',
  externalPostgres = false
) {
  const inherited = { ...process.env }
  delete inherited.NODE_OPTIONS
  delete inherited.NODE_PATH
  inherited.TS_EXEC_PWD = appRoot
  if (database === 'sqlite') {
    for (const name of Object.keys(inherited)) {
      if (name.startsWith('PG')) delete inherited[name]
    }
    inherited.DB_CLIENT = 'better-sqlite3'
  }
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

/** Refuse disposable hosts under the source tree or any inherited dependency tree. */
export async function assertSafeTempRoot(path: string) {
  const root = await realpath(path)
  const source = await realpath(repoRoot)
  if (root === source || root.startsWith(`${source}${sep}`)) {
    throw new Error('Temporary consumer directory must be outside the repository')
  }
  let ancestor = dirname(root)
  while (true) {
    const modules = join(ancestor, 'node_modules')
    const found = await stat(modules).catch((error) => {
      if (error.code !== 'ENOENT') throw error
      return undefined
    })
    if (found)
      throw new Error(`Temporary consumer directory would inherit dependencies from ${modules}`)
    if (ancestor === dirname(ancestor)) break
    ancestor = dirname(ancestor)
  }
}
