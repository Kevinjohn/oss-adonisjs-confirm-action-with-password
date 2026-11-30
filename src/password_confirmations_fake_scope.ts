/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

/** Active test fake handle that restores the real confirmation service when disposed or restored. */
export interface PasswordConfirmationsFake extends Disposable {
  restore(): void
}

/** Idempotent disposable scope that clears an installed confirmation service fake once. */
export class PasswordConfirmationsFakeScope implements PasswordConfirmationsFake {
  #restore: (() => void) | undefined

  constructor(restore: () => void) {
    this.#restore = restore
  }

  restore(): void {
    const restore = this.#restore
    if (!restore) return
    this.#restore = undefined
    restore()
  }

  [Symbol.dispose](): void {
    this.restore()
  }
}
