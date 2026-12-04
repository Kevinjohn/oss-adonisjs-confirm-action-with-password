/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { test } from '@japa/runner'
import type { ApplicationService, ContainerBindings } from '@adonisjs/core/types'
import type { CurrentAccountInput, Trx, UserId } from '@kevinjohn/adonisjs-account-kit/types'
import {
  defineConfig,
  type AuthorizeConfirmation,
  type ConfiguredPasswordConfirmationsConfig,
  type ConfirmationRequest,
  type ConfirmPasswordRequest,
  type ConsumeRequest,
  type IssuedConfirmation,
  type KitContext,
  type LoadConfirmationAuthorization,
  type PasswordConfirmationAuthorization,
  type PasswordConfirmations,
  type PasswordConfirmationsConfig,
  type PasswordConfirmationsDependencies,
  type PasswordConfirmationsFake as RootPasswordConfirmationsFake,
  type PasswordConfirmationsOverrides as RootPasswordConfirmationsOverrides,
  type ResolvedPasswordConfirmationsConfig,
} from '../index.ts'
import type {
  PasswordConfirmationsFake as TypesPasswordConfirmationsFake,
  PasswordConfirmationsOverrides as TypesPasswordConfirmationsOverrides,
} from '../src/types.ts'
import type passwordConfirmations from '../services/main.ts'
import type PasswordConfirmationsProvider from '../providers/password_confirmations_provider.ts'
import { readTsDoc } from './helpers/tsdoc.ts'
import type {
  fakePasswordConfirmations,
  PasswordConfirmationsFake,
  PasswordConfirmationsOverrides,
} from '../src/testing/main.ts'

test.group('public types', () => {
  test('services/main and container binding resolve to PasswordConfirmations', ({
    expectTypeOf,
  }) => {
    expectTypeOf<typeof passwordConfirmations>().toEqualTypeOf<PasswordConfirmations>()
    expectTypeOf<
      ContainerBindings['password_confirmations.manager']
    >().toEqualTypeOf<PasswordConfirmations>()
    expectTypeOf<PasswordConfirmationsProvider>().toHaveProperty('register')
  })

  test('defineConfig distinguishes a deferred policy from resolved config and infers callbacks', ({
    expectTypeOf,
  }) => {
    const defaults = defineConfig()
    expectTypeOf(defaults).toEqualTypeOf<ConfiguredPasswordConfirmationsConfig>()
    expectTypeOf(defaults).not.toExtend<ResolvedPasswordConfirmationsConfig>()

    const custom = defineConfig({
      window: '3 minutes',
      throttle: false,
      readPasswordHash: async (userId, trx) => {
        expectTypeOf(userId).toEqualTypeOf<UserId>()
        expectTypeOf(trx).toEqualTypeOf<Trx>()
        return null
      },
      authorize: async (context, request) => {
        expectTypeOf(context).toEqualTypeOf<KitContext>()
        expectTypeOf(request).toEqualTypeOf<Readonly<ConfirmationRequest>>()
        return true
      },
    })
    expectTypeOf(custom).toEqualTypeOf<ResolvedPasswordConfirmationsConfig>()
    expectTypeOf(
      defineConfig({ authorization: 'password-only' })
    ).toEqualTypeOf<ResolvedPasswordConfirmationsConfig>()
    expectTypeOf<PasswordConfirmationsConfig>().toExtend<
      NonNullable<Parameters<typeof defineConfig>[0]>
    >()
  })

  test('direct service config forbids missing required policies and policies in password-only mode', ({
    expectTypeOf,
  }) => {
    type Settings = Omit<ResolvedPasswordConfirmationsConfig, 'authorization' | 'authorize'>
    expectTypeOf<
      Settings & { authorization: 'required' }
    >().not.toExtend<ResolvedPasswordConfirmationsConfig>()
    expectTypeOf<
      Settings & { authorization: 'password-only'; authorize: AuthorizeConfirmation }
    >().not.toExtend<ResolvedPasswordConfirmationsConfig>()
    expectTypeOf<
      Extract<ResolvedPasswordConfirmationsConfig, { authorization: 'required' }>['authorize']
    >().toEqualTypeOf<AuthorizeConfirmation>()
  })

  test('withConfirmation infers callback return type and types KitContext', ({ expectTypeOf }) => {
    const runWithConfirmation = (
      service: PasswordConfirmations,
      input: CurrentAccountInput,
      request: ConsumeRequest
    ) =>
      service.withConfirmation(input, request, async (context, confirmed) => {
        expectTypeOf(context).toEqualTypeOf<KitContext>()
        expectTypeOf(context.trx).toEqualTypeOf<Trx>()
        expectTypeOf(context.account.id).toEqualTypeOf<UserId>()
        expectTypeOf(confirmed).toEqualTypeOf<Readonly<ConfirmationRequest>>()
        return { accountId: context.account.id, written: true as const }
      })

    expectTypeOf(runWithConfirmation).returns.toEqualTypeOf<
      Promise<{ accountId: UserId; written: true }>
    >()

    expectTypeOf<PasswordConfirmations['confirmPassword']>().returns.toEqualTypeOf<
      Promise<IssuedConfirmation>
    >()
    expectTypeOf<PasswordConfirmations['consume']>().returns.toEqualTypeOf<Promise<void>>()
    expectTypeOf<PasswordConfirmations['prune']>().returns.toEqualTypeOf<Promise<number>>()
  })

  test('PasswordConfirmationsDependencies, request types and authorization loader contracts', ({
    expectTypeOf,
  }) => {
    expectTypeOf<
      PasswordConfirmationsDependencies['config']
    >().toEqualTypeOf<ResolvedPasswordConfirmationsConfig>()
    expectTypeOf<PasswordConfirmationsDependencies['verifyPassword']>().toEqualTypeOf<
      (hashed: string, password: string) => Promise<boolean>
    >()
    expectTypeOf<PasswordConfirmationsDependencies['now']>().toEqualTypeOf<
      (() => number) | undefined
    >()

    expectTypeOf<ConfirmPasswordRequest>().toExtend<ConfirmationRequest>()
    expectTypeOf<ConsumeRequest>().toExtend<ConfirmationRequest>()
    expectTypeOf<AuthorizeConfirmation>().toEqualTypeOf<
      (context: KitContext, request: Readonly<ConfirmationRequest>) => Promise<boolean>
    >()
    expectTypeOf<PasswordConfirmationAuthorization['register']>().parameters.toEqualTypeOf<
      [load: LoadConfirmationAuthorization]
    >()
  })

  test('testing entrypoint exports fakePasswordConfirmations, PasswordConfirmationsFake and PasswordConfirmationsOverrides', ({
    expectTypeOf,
  }) => {
    expectTypeOf<typeof fakePasswordConfirmations>().parameters.toEqualTypeOf<
      [app: ApplicationService, overrides: PasswordConfirmationsOverrides]
    >()
    expectTypeOf<typeof fakePasswordConfirmations>().returns.toEqualTypeOf<
      Promise<PasswordConfirmationsFake>
    >()
    expectTypeOf<PasswordConfirmationsFake>().toExtend<Disposable>()
    expectTypeOf<PasswordConfirmationsFake['restore']>().toEqualTypeOf<() => void>()
    expectTypeOf<PasswordConfirmationsOverrides>().toEqualTypeOf<Partial<PasswordConfirmations>>()
  })

  test('root and ./types export the same testing types as ./testing', ({ expectTypeOf }) => {
    expectTypeOf<TypesPasswordConfirmationsFake>().toEqualTypeOf<PasswordConfirmationsFake>()
    expectTypeOf<TypesPasswordConfirmationsOverrides>().toEqualTypeOf<PasswordConfirmationsOverrides>()
    expectTypeOf<RootPasswordConfirmationsFake>().toEqualTypeOf<PasswordConfirmationsFake>()
    expectTypeOf<RootPasswordConfirmationsOverrides>().toEqualTypeOf<PasswordConfirmationsOverrides>()
  })

  test('PasswordConfirmationsFake.restore has an example that starts from the handle', async ({
    assert,
  }) => {
    const doc = await readTsDoc('src/types.ts', 'PasswordConfirmationsFake', 'restore')
    const examples = doc.tags.filter((tag) => tag.name === 'example').map((tag) => tag.text)
    assert.isTrue(
      examples.some((example) => /^```ts\nfake\.restore\(\)/.test(example.trim())),
      `restore examples: ${JSON.stringify(examples)}`
    )
  })
})
