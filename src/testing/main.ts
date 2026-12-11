/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

/** @module Confirmation test utilities */

import { RuntimeException } from '@adonisjs/core/exceptions'
import type { ApplicationService } from '@adonisjs/core/types'
import { PasswordConfirmationsFakes } from '../password_confirmations_fakes.ts'
import type { PasswordConfirmationsFake, PasswordConfirmationsOverrides } from '../types.ts'

export type { PasswordConfirmationsFake, PasswordConfirmationsOverrides }

/**
 * Installs a scoped test fake on the application's confirmation service so both container lookups
 * and `services/main` delegate overridden members while unoverridden members call the real service.
 *
 * @example
 * ```ts
 * import { fakePasswordConfirmations } from '@kevinjohn/adonisjs-confirm-action-with-password/testing'
 *
 * using fake = await fakePasswordConfirmations(app, { consume: async () => {} })
 * ```
 */
export async function fakePasswordConfirmations(
  app: ApplicationService,
  overrides: PasswordConfirmationsOverrides
): Promise<PasswordConfirmationsFake> {
  if (!app.container.hasBinding(PasswordConfirmationsFakes)) {
    throw new RuntimeException(
      'Register the Password Confirmations provider before installing a test fake'
    )
  }
  const fakes = await app.container.make(PasswordConfirmationsFakes)
  return fakes.install(overrides)
}
