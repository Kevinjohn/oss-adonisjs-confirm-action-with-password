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
  'The selected PostgreSQL container is in use. Wait for its run to finish, set a distinct ' +
  'PG_CONTAINER_NAME and DB_PORT, or use CONSUMER_PG_EXTERNAL=1 and DB_* for a server you manage.'

/** A unique selector lets cleanup remove only the container created by this invocation. */
export function managedPostgresInvocation() {
  return randomUUID()
}
