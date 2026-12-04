/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { InvalidArgumentsException, RuntimeException } from '@adonisjs/core/exceptions'
import { debugAuthorization } from './debug.ts'
import type { AuthorizeConfirmation, LoadConfirmationAuthorization } from './types.ts'

type AuthorizationState =
  | { state: 'unregistered' }
  | { state: 'registered'; load: LoadConfirmationAuthorization }
  | { state: 'resolving'; pending: Promise<AuthorizeConfirmation> }
  | { state: 'resolved'; authorize?: AuthorizeConfirmation }
  | { state: 'failed'; load: LoadConfirmationAuthorization }
  | { state: 'skipped' }

function reportIgnoredLoader() {
  debugAuthorization("authorization: 'password-only' never loads the registered authorize loader")
}

/**
 * Loads an authorisation callback from a host provider when PasswordConfirmations first resolves.
 * In `authorization: 'password-only'` mode a registered loader is never loaded: registration is
 * accepted before or after the service resolves, and
 * `NODE_DEBUG=confirm-action-with-password:authorization` reports the ignored loader.
 *
 * @example
 * ```ts
 * import { PasswordConfirmationAuthorization } from '@kevinjohn/adonisjs-confirm-action-with-password'
 * import type { ApplicationService } from '@adonisjs/core/types'
 *
 * export default class CompanyAuthorizationProvider {
 *   constructor(protected app: ApplicationService) {}
 *
 *   async boot() {
 *     const authorization = await this.app.container.make(PasswordConfirmationAuthorization)
 *     authorization.register(async () => {
 *       const { authorizePasswordConfirmation } = await import('#services/company_authorization')
 *       return authorizePasswordConfirmation
 *     })
 *   }
 * }
 * ```
 */
export class PasswordConfirmationAuthorization {
  #state: AuthorizationState = { state: 'unregistered' }

  /**
   * Registers a loader before the confirmation service is first resolved. The loader must return
   * the policy callback at resolution. In password-only mode the loader is never loaded, before or
   * after resolution; `NODE_DEBUG=confirm-action-with-password:authorization` reports it.
   *
   * @throws {InvalidArgumentsException} The loader is not a function.
   * @throws {RuntimeException} A loader was already registered before the service resolved, or
   * resolution has started in required mode.
   * @example
   * ```ts
   * authorization.register(() => async ({ account, trx }, { scope }) =>
   *   Boolean(await trx.from('companies').where({ id: scope, owner_id: account.id }).first())
   * )
   * ```
   */
  register(load: LoadConfirmationAuthorization): void {
    if (this.#state.state === 'skipped') {
      if (typeof load !== 'function') {
        throw new InvalidArgumentsException(
          'Password confirmation authorize loader must be a function'
        )
      }
      reportIgnoredLoader()
      return
    }
    if (this.#state.state === 'registered') {
      throw new RuntimeException('Password confirmation authorize is already registered')
    }
    if (this.#state.state !== 'unregistered') {
      throw new RuntimeException(
        'Password confirmation authorize must be registered before PasswordConfirmations is first resolved'
      )
    }
    if (typeof load !== 'function') {
      throw new InvalidArgumentsException(
        'Password confirmation authorize loader must be a function'
      )
    }
    this.#state = { state: 'registered', load }
  }

  /** @internal Password-only mode never loads a policy; reports a loader it ignores. */
  skip(): void {
    const { state } = this.#state
    if (state === 'registered') reportIgnoredLoader()
    if (state === 'registered' || state === 'unregistered') this.#state = { state: 'skipped' }
  }

  /** @internal */
  resolve(): Promise<AuthorizeConfirmation | undefined> {
    const current = this.#state
    switch (current.state) {
      case 'unregistered':
        this.#state = { state: 'resolved' }
        return Promise.resolve(undefined)
      case 'resolving':
        return current.pending
      case 'resolved':
        return Promise.resolve(current.authorize)
      case 'skipped':
        return Promise.resolve(undefined)
      case 'registered':
      case 'failed': {
        const { load } = current
        const pending = Promise.resolve()
          .then(load)
          .then((authorize) => {
            if (authorize === undefined || authorize === null) {
              throw new RuntimeException(
                'PasswordConfirmationAuthorization did not load a password confirmation authorize callback'
              )
            }
            if (typeof authorize !== 'function') {
              throw new InvalidArgumentsException(
                'Password confirmation authorize must be a function'
              )
            }
            return authorize
          })
          .then(
            (authorize) => {
              this.#state = { state: 'resolved', authorize }
              return authorize
            },
            (error: unknown) => {
              this.#state = { state: 'failed', load }
              throw error
            }
          )
        this.#state = { state: 'resolving', pending }
        return pending
      }
    }
  }
}
