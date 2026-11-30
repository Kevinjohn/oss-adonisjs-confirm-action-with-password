/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { RuntimeException } from '@adonisjs/core/exceptions'
import type { PasswordConfirmations } from './password_confirmations.ts'
import {
  PasswordConfirmationsFakeScope,
  type PasswordConfirmationsFake,
} from './password_confirmations_fake_scope.ts'

/** Method or property overrides applied to the application's confirmation service during a test. */
export type PasswordConfirmationsOverrides = Partial<PasswordConfirmations>

/** Per-application fake registry that wraps the container-managed confirmation service in a proxy. */
export class PasswordConfirmationsFakes {
  #overrides: PasswordConfirmationsOverrides | undefined

  wrap(service: PasswordConfirmations): PasswordConfirmations {
    return new Proxy(service, {
      get: (target, key) => {
        if (this.#overrides && Object.hasOwn(this.#overrides, key)) {
          return this.#overrides[key as keyof PasswordConfirmationsOverrides]
        }
        const value = Reflect.get(target, key, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }

  install(overrides: PasswordConfirmationsOverrides): PasswordConfirmationsFake {
    if (this.#overrides !== undefined) {
      throw new RuntimeException(
        'Password confirmations already has an active test fake for this application'
      )
    }
    this.#overrides = { ...overrides }
    return new PasswordConfirmationsFakeScope(() => {
      this.#overrides = undefined
    })
  }
}
