/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { test } from '@japa/runner'
import { readTsDoc, type TsDoc } from './helpers/tsdoc.ts'

/** The description with each run of whitespace, line breaks included, as one space. */
function readProse(doc: TsDoc) {
  return doc.description.replaceAll(/\s+/g, ' ')
}

/** The text of every tag with this name. */
function readTags(doc: TsDoc, name: string) {
  return doc.tags.filter((tag) => tag.name === name).map((tag) => tag.text)
}

test.group('shipped TSDoc', () => {
  test('withConfirmation documents the AggregateError it passes on from Account Kit', async ({
    assert,
  }) => {
    const doc = await readTsDoc(
      'src/password_confirmations.ts',
      'PasswordConfirmations',
      'withConfirmation'
    )
    const throws = readTags(doc, 'throws')
    assert.isTrue(
      throws.some((text) => text.startsWith('{AggregateError}')),
      JSON.stringify(throws)
    )
  })

  test('fakePasswordConfirmations has an example that starts with its import from ./testing', async ({
    assert,
  }) => {
    const doc = await readTsDoc('src/testing/main.ts', 'fakePasswordConfirmations')
    const examples = readTags(doc, 'example')
    const importLine =
      "import { fakePasswordConfirmations } from '@kevinjohn/adonisjs-confirm-action-with-password/testing'"
    assert.isTrue(
      examples.some((example) => example.trim().startsWith('```ts\n' + importLine + '\n')),
      JSON.stringify(examples)
    )
  })

  test('withConfirmation and consume say the callback cannot open an Account Kit transaction', async ({
    assert,
  }) => {
    for (const member of ['withConfirmation', 'consume']) {
      const doc = await readTsDoc('src/password_confirmations.ts', 'PasswordConfirmations', member)
      const prose = readProse(doc)
      assert.include(prose, 'context.trx', member)
      assert.include(prose, 'Account kit transactions cannot be nested', member)
      assert.include(prose, 'spend rolls back', member)
    }
  })

  test('the window option names the unit of a number', async ({ assert }) => {
    const doc = await readTsDoc('src/types.ts', 'PasswordConfirmationsConfig', 'window')
    assert.include(readProse(doc), 'a whole number of milliseconds')
  })

  test('the service states that processes sharing the table need synchronised clocks', async ({
    assert,
  }) => {
    const doc = await readTsDoc('src/password_confirmations.ts', 'PasswordConfirmations')
    const prose = readProse(doc)
    assert.include(
      prose,
      'keep the clocks of all processes that share the confirmations table synchronised'
    )
    assert.include(prose, 'E_PASSWORD_CONFIRMATION_REQUIRED')
  })

  test('services/main says a failed resolution fails the import until a restart', async ({
    assert,
  }) => {
    const prose = readProse(await readTsDoc('services/main.ts', 'passwordConfirmations'))
    assert.include(prose, 'importing this module fails for the life of the process')
    assert.include(prose, "app.container.make('password_confirmations.manager')")
    assert.include(prose, 'restart the process')
  })

  test('blockDuration states what a limiter store fault while arming leaves behind', async ({
    assert,
  }) => {
    const prose = readProse(
      await readTsDoc('src/types.ts', 'ConfirmationThrottle', 'blockDuration')
    )
    assert.include(
      prose,
      'If clearing the attempt counter fails and the block ends inside the counting `duration`, a correct password is refused until that window ends.'
    )
    assert.include(
      prose,
      'If clearing the failure counter fails, the next wrong password within the window arms the block again.'
    )
    assert.include(prose, 'a longer block is lost')
  })
})
