/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto'

export const clusterInUse =
  'The bin/pg.sh cluster is already running for another run. Stop it with `pnpm pg:stop`, or ' +
  'set CONSUMER_PG_EXTERNAL=1 and DB_* to use a server you manage.'

/** A unique selector lets cleanup remove only the container created by this invocation. */
export function managedPostgresInvocation() {
  return randomUUID()
}
