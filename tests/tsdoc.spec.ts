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
})
