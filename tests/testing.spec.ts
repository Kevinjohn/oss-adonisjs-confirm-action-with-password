/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { test } from '@japa/runner'
import { RuntimeException } from '@adonisjs/core/exceptions'
import { IgnitorFactory } from '@adonisjs/core/factories'
import { E_PASSWORD_CONFIRMATION_REQUIRED } from '../src/errors.ts'
import { PasswordConfirmations } from '../src/password_confirmations.ts'
import { fakePasswordConfirmations } from '../src/testing/main.ts'
import { bootFixture, type Fixture } from './helpers.ts'

const PASSWORD = 'pw-one-Original-7'
const REQUEST = {
  operation: 'delete-account',
  scope: 'workspace-1',
  intent: { workspaceId: 'workspace-1' },
}

test.group('fakePasswordConfirmations', (group) => {
  let fixture: Fixture
  let users = 0

  group.setup(async () => {
    fixture = await bootFixture()
    return () => fixture.close()
  })
  group.each.timeout(30_000)

  async function signInTestUser() {
    const email = `fake-user-${++users}@x.test`
    await fixture.createUser(email, PASSWORD)
    return fixture.login(email, PASSWORD)
  }

  test('overrides reach both services/main and container lookups while unoverridden members delegate to the real service', async ({
    assert,
  }) => {
    const fromContainer = await fixture.app.container.make('password_confirmations.manager')
    // Cache-bust so services/main binds to this test's booted app even if an earlier spec imported it.
    const { default: service } = (await import(
      new URL(`../services/main.ts?fake-test=${Date.now()}`, import.meta.url).href
    )) as { default: PasswordConfirmations }
    assert.strictEqual(service, fromContainer)
    assert.instanceOf(fromContainer, PasswordConfirmations)

    const input = await signInTestUser()
    const expiresAt = Date.now() + 5 * 60_000
    let confirmCalls = 0
    let pruneCalls = 0

    {
      using fake = await fakePasswordConfirmations(fixture.app, {
        confirmPassword: async () => {
          confirmCalls += 1
          return {
            confirmationId: 'fake-confirmation-id',
            expiresAt,
          }
        },
        prune: async () => {
          pruneCalls += 1
          return 42
        },
      })

      assert.isFunction(fake.restore)
      assert.isFunction(fake[Symbol.dispose])

      const viaService = await service.confirmPassword(input, { ...REQUEST, password: 'wrong' })
      const viaContainer = await fromContainer.confirmPassword(input, {
        ...REQUEST,
        password: 'wrong',
      })
      assert.equal(viaService.confirmationId, 'fake-confirmation-id')
      assert.equal(viaContainer.confirmationId, 'fake-confirmation-id')
      assert.equal(confirmCalls, 2)

      assert.equal(await service.prune(), 42)
      assert.equal(await fromContainer.prune(), 42)
      assert.equal(pruneCalls, 2)

      // Unoverridden getter and method still delegate to the real instance with private fields.
      assert.equal(service.windowMs, 5 * 60_000)
      await assert.rejects(
        () =>
          service.withConfirmation(
            input,
            { ...REQUEST, confirmationId: 'not-issued-in-db' },
            async () => 'never'
          ),
        E_PASSWORD_CONFIRMATION_REQUIRED
      )
    }

    // Automatically restored after the `using` block exits.
    const realIssued = await service.confirmPassword(input, { ...REQUEST, password: PASSWORD })
    assert.notEqual(realIssued.confirmationId, 'fake-confirmation-id')
    assert.equal(confirmCalls, 2)
    assert.equal(await service.prune(), 0)
    assert.equal(pruneCalls, 2)
  })

  test('explicit undefined overrides delegate to the real getter and method', async ({
    assert,
  }) => {
    const service = await fixture.app.container.make('password_confirmations.manager')
    const email = 'bruce.wayne@example.test'
    await fixture.createUser(email, PASSWORD)
    const input = await fixture.login(email, PASSWORD)
    using fake = await fakePasswordConfirmations(fixture.app, {
      windowMs: undefined,
      confirmPassword: undefined,
      prune: async () => 42,
    })

    assert.isFunction(fake.restore)
    assert.equal(service.windowMs, 5 * 60_000)
    assert.isFunction(service.confirmPassword)
    const issued = await service.confirmPassword(input, { ...REQUEST, password: PASSWORD })
    assert.isString(issued.confirmationId)
    assert.equal(await service.prune(), 42)
  })

  test('restores automatically when an error is thrown inside the using block', async ({
    assert,
  }) => {
    const fromContainer = await fixture.app.container.make('password_confirmations.manager')

    await assert.rejects(async () => {
      using fake = await fakePasswordConfirmations(fixture.app, {
        prune: async () => 99,
      })
      assert.isDefined(fake)
      assert.equal(await fromContainer.prune(), 99)
      throw new Error('boom inside test')
    }, /boom inside test/)

    assert.equal(await fromContainer.prune(), 0)
  })

  test('early restore is idempotent and does not clear a subsequent fake', async ({ assert }) => {
    const fromContainer = await fixture.app.container.make('password_confirmations.manager')
    let secondFake: Awaited<ReturnType<typeof fakePasswordConfirmations>> | undefined

    try {
      {
        using firstFake = await fakePasswordConfirmations(fixture.app, {
          prune: async () => 11,
        })
        assert.equal(await fromContainer.prune(), 11)

        firstFake.restore()
        firstFake.restore()
        assert.equal(await fromContainer.prune(), 0)

        secondFake = await fakePasswordConfirmations(fixture.app, {
          prune: async () => 22,
        })
        assert.equal(await fromContainer.prune(), 22)
      }

      // Disposing firstFake at block exit must not disturb secondFake.
      assert.equal(await fromContainer.prune(), 22)
    } finally {
      secondFake?.restore()
    }

    assert.equal(await fromContainer.prune(), 0)
  })

  test('rejects installing a second fake while one is active on the same application', async ({
    assert,
  }) => {
    using fake = await fakePasswordConfirmations(fixture.app, {
      prune: async () => 7,
    })
    assert.isDefined(fake)

    await assert.rejects(
      () =>
        fakePasswordConfirmations(fixture.app, {
          prune: async () => 8,
        }),
      RuntimeException
    )

    await assert.rejects(
      () =>
        fakePasswordConfirmations(fixture.app, {
          prune: async () => 8,
        }),
      /Password confirmations already has an active test fake for this application/
    )
  })

  test('rejects when the Password Confirmations provider is not registered', async ({ assert }) => {
    const bareApp = new IgnitorFactory()
      .withCoreProviders()
      .withCoreConfig()
      .create(new URL('../', import.meta.url))
      .createApp('test')
    await bareApp.init()
    await bareApp.boot()

    try {
      await assert.rejects(
        () => fakePasswordConfirmations(bareApp, { prune: async () => 1 }),
        RuntimeException
      )
      await assert.rejects(
        () => fakePasswordConfirmations(bareApp, { prune: async () => 1 }),
        /Register the Password Confirmations provider before installing a test fake/
      )
    } finally {
      await bareApp.terminate()
    }
  })

  test('isolates active fakes across two separate applications', async ({ assert }) => {
    const secondFixture = await bootFixture()
    try {
      const firstService = await fixture.app.container.make('password_confirmations.manager')
      const secondService = await secondFixture.app.container.make('password_confirmations.manager')

      using firstFake = await fakePasswordConfirmations(fixture.app, {
        prune: async () => 101,
      })
      assert.isDefined(firstFake)

      assert.equal(await firstService.prune(), 101)
      assert.equal(await secondService.prune(), 0)

      using secondFake = await fakePasswordConfirmations(secondFixture.app, {
        prune: async () => 202,
      })
      assert.isDefined(secondFake)

      assert.equal(await firstService.prune(), 101)
      assert.equal(await secondService.prune(), 202)
    } finally {
      await secondFixture.close()
    }
  })
})
