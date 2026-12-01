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

type FakeScopeState = { state: 'active'; restore: () => void } | { state: 'restored' }

/** Idempotent disposable scope that clears an installed confirmation service fake once. */
export class PasswordConfirmationsFakeScope implements PasswordConfirmationsFake {
  #scope: FakeScopeState

  constructor(restore: () => void) {
    this.#scope = { state: 'active', restore }
  }

  restore(): void {
    if (this.#scope.state === 'restored') return
    const { restore } = this.#scope
    this.#scope = { state: 'restored' }
    restore()
  }

  [Symbol.dispose](): void {
    this.restore()
  }
}
