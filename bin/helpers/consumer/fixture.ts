/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { cp, mkdir } from 'node:fs/promises'

/** Copy the one checked in host script; the host creates every other fixture file itself. */
export async function copyFixture(source: string, destination: string) {
  await mkdir(destination, { recursive: true })
  await cp(`${source}/host.ts`, `${destination}/host.ts`)
}
