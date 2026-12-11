/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

/** @module Application confirmation service */

import app from '@adonisjs/core/services/app'
import type { PasswordConfirmations } from '../src/password_confirmations.ts'

/**
 * The application's confirmation service, resolved once the app has booted. If that resolution
 * fails, for example because a registered policy loader throws, importing this module fails for
 * the life of the process. `app.container.make('password_confirmations.manager')` retries a failed
 * loader on each lookup; restart the process to recover the import.
 *
 * @example
 * ```ts
 * import passwordConfirmations from '@kevinjohn/adonisjs-confirm-action-with-password/services/main'
 *
 * const removed = await passwordConfirmations.prune()
 * ```
 */
let passwordConfirmations: PasswordConfirmations

await app.booted(async () => {
  passwordConfirmations = await app.container.make('password_confirmations.manager')
})

export { passwordConfirmations as default }
