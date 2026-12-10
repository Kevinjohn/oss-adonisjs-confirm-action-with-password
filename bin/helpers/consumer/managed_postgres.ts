/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

export const clusterInUse =
  'The bin/pg.sh cluster is already running for another run. Stop it with `pnpm pg:stop`, or ' +
  'set CONSUMER_PG_EXTERNAL=1 and DB_* to use a server you manage.'

type ManagedCluster = {
  /** `bin/pg.sh status` reports a running cluster. */
  isRunning: () => boolean
  /** `bin/pg.sh start`; returns its output, or throws an error carrying it. */
  start: () => string
}

/**
 * Start the `bin/pg.sh` cluster for this run. A run uses only a cluster it started, so no other
 * run can stop it midway and this run never stops a cluster someone else relies on. `ownership`
 * is set before the start, so an interrupted start is still stopped; stopping a cluster that
 * never started is a no-op.
 */
export function startManagedPostgres(cluster: ManagedCluster, ownership: { owned: boolean }) {
  if (cluster.isRunning()) throw new Error(clusterInUse)
  ownership.owned = true
  let output: string
  try {
    output = cluster.start()
  } catch (error) {
    // `pg.sh start` fails when another run's cluster is up on a different port.
    if (String(error).includes('already running')) ownership.owned = false
    throw ownership.owned ? error : new Error(clusterInUse)
  }
  // Another run started the cluster between the status check and this start.
  if (output.includes('already running')) {
    ownership.owned = false
    throw new Error(clusterInUse)
  }
}
