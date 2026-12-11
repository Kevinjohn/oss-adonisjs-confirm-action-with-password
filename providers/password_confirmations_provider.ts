/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { RuntimeException } from '@adonisjs/core/exceptions'
import type { ApplicationService } from '@adonisjs/core/types'
import { AccountKit } from '@kevinjohn/adonisjs-account-kit'
import { PasswordConfirmations } from '../src/password_confirmations.ts'
import { PasswordConfirmationAuthorization } from '../src/authorization.ts'
import { PasswordConfirmationsFakes } from '../src/password_confirmations_fakes.ts'
import type {
  ConfiguredPasswordConfirmationsConfig,
  ResolvedPasswordConfirmationsConfig,
} from '../src/types.ts'

declare module '@adonisjs/core/types' {
  interface ContainerBindings {
    'password_confirmations.manager': PasswordConfirmations
  }
}

/** Registers the confirmation service and the authorisation loader used by host providers. */
export default class PasswordConfirmationsProvider {
  constructor(protected app: ApplicationService) {}

  /** Registers the manager binding and deferred authorisation loader. */
  register() {
    this.app.container.singleton(
      PasswordConfirmationAuthorization,
      () => new PasswordConfirmationAuthorization()
    )
    this.app.container.singleton(PasswordConfirmationsFakes, () => new PasswordConfirmationsFakes())
    const makeService = async (
      resolver: ReturnType<ApplicationService['container']['createResolver']>
    ) => {
      const config = this.app.config.get<ConfiguredPasswordConfirmationsConfig | undefined>(
        'password_confirmations'
      )
      if (!config?.windowMs) {
        throw new RuntimeException(
          'Invalid config/password_confirmations.ts: export default defineConfig({...})'
        )
      }
      let resolved: ResolvedPasswordConfirmationsConfig
      const authorization = await resolver.make(PasswordConfirmationAuthorization)
      if (config.authorization === 'password-only') {
        authorization.skip()
        resolved = { ...config }
      } else {
        const registered = await authorization.resolve()
        if (registered !== undefined && config.authorize !== undefined) {
          throw new RuntimeException(
            'Invalid config/password_confirmations.ts: authorize is set in both the config and PasswordConfirmationAuthorization'
          )
        }
        const authorize = config.authorize ?? registered
        if (authorize === undefined) {
          throw new RuntimeException(
            "Invalid config/password_confirmations.ts: register or configure authorize, or explicitly set authorization: 'password-only'"
          )
        }
        resolved = { ...config, authorize }
      }
      const hash = await resolver.make('hash')
      // Without the limiter provider, let the constructor explain the throttle requirement.
      const limiter =
        config.throttle && this.app.container.hasBinding('limiter.manager')
          ? await resolver.make('limiter.manager')
          : undefined
      const service = new PasswordConfirmations({
        limiter,
        kit: await resolver.make(AccountKit),
        db: await resolver.make('lucid.db'),
        config: resolved,
        verifyPassword: (hashed, password) => hash.verify(hashed, password),
      })
      const fakes = await resolver.make(PasswordConfirmationsFakes)
      return fakes.wrap(service)
    }

    // The container's singleton binding caches rejections. Share construction here so a later
    // resolution can retry a loader that failed, while successful lookups keep the same service.
    let pending: Promise<PasswordConfirmations> | undefined
    this.app.container.bind('password_confirmations.manager', (resolver) => {
      pending ??= makeService(resolver).catch((error: unknown) => {
        pending = undefined
        throw error
      })
      return pending
    })
  }
}
