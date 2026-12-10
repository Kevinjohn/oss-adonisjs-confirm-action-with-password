/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { readFile } from 'node:fs/promises'
import { test } from '@japa/runner'
import type { Fixture } from './helpers.ts'
import { bootFixture } from './helpers.ts'

/**
 * Canary for the two Account Kit tables this package reads. If any of these fail after a
 * Kit upgrade, confirmations may no longer bind to sign-ins or credentials: do not ship the upgrade.
 */
const KIT_READS = {
  users: ['id', 'password'],
  account_sessions: ['id', 'user_id', 'handle_hash'],
}
const SUPPORTED_KIT = '0.17.3'

let fixture: Fixture

test.group('Account Kit coupling canary', (group) => {
  group.setup(async () => {
    fixture = await bootFixture()
    return () => fixture.close()
  })
  group.each.timeout(30_000)

  test('the installed Account Kit is the pinned version', async ({ assert }) => {
    const manifest = JSON.parse(
      await readFile(
        new URL('../node_modules/@kevinjohn/adonisjs-account-kit/package.json', import.meta.url),
        'utf8'
      )
    )
    const peer = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
      .peerDependencies['@kevinjohn/adonisjs-account-kit']
    assert.equal(
      manifest.version,
      SUPPORTED_KIT,
      `KIT COUPLING: installed Account Kit ${manifest.version}, verified ${SUPPORTED_KIT}. Re-run this canary and the revocation suite before changing the pin.`
    )
    assert.equal(peer, SUPPORTED_KIT, 'KIT COUPLING: peer pin and verified Kit version differ')
  })

  test('the Kit tables still have every column the package reads', async ({ assert }) => {
    for (const [table, columns] of Object.entries(KIT_READS)) {
      const present = Object.keys(
        await fixture.db.connection().getWriteClient().table(table).columnInfo()
      )
      for (const column of columns) {
        assert.include(
          present,
          column,
          `KIT COUPLING: Account Kit no longer has ${table}.${column}; password confirmations would stop ${column === 'password' ? 'verifying passwords' : table === 'users' ? 'finding the account’s password hash' : 'binding to sign-ins'}.`
        )
      }
    }
    if (fixture.db.connection().dialect.name === 'postgres') {
      const foreignKey = await fixture.db
        .from('information_schema.referential_constraints as fk')
        .join('information_schema.key_column_usage as source', (join) => {
          join.on('source.constraint_schema', 'fk.constraint_schema')
          join.on('source.constraint_name', 'fk.constraint_name')
        })
        .join('information_schema.key_column_usage as target', (join) => {
          join.on('target.constraint_schema', 'fk.unique_constraint_schema')
          join.on('target.constraint_name', 'fk.unique_constraint_name')
        })
        .whereRaw('fk.constraint_schema = current_schema()')
        .where({
          'source.table_name': 'password_confirmations',
          'source.column_name': 'account_session_id',
        })
        .select('target.table_name', 'target.column_name', 'fk.delete_rule')
        .first()
      assert.deepEqual(foreignKey, {
        table_name: 'account_sessions',
        column_name: 'id',
        delete_rule: 'CASCADE',
      })
      return
    }
    const foreignKeys: { from: string; table: string; to: string; on_delete: string }[] =
      await fixture.db.rawQuery(`pragma foreign_key_list(password_confirmations)`)
    assert.deepInclude(
      foreignKeys.map(({ from, table, to, on_delete: onDelete }) => ({
        from,
        table,
        to,
        onDelete,
      })),
      { from: 'account_session_id', table: 'account_sessions', to: 'id', onDelete: 'CASCADE' },
      'KIT COUPLING: password_confirmations.account_session_id must cascade from account_sessions.id'
    )
  })

  test('the revision the package reads is the one the Kit advances and checks', async ({
    assert,
  }) => {
    const email = 'canary@x.test'
    await fixture.createUser(email, 'pw-one-Original-7')
    const input = await fixture.login(email, 'pw-one-Original-7')
    const read = () =>
      fixture.kit.authentication.withCurrent(current, ({ readCredentialRevision }) =>
        readCredentialRevision()
      )
    let current = input
    assert.isNull(await read(), 'KIT COUPLING: a fresh account must have no credential revision')
    const { revision } = await fixture.kit.emailPasswordManagement.changePassword({
      actorId: input.userId,
      currentPassword: 'pw-one-Original-7',
      newPassword: 'Correct-Horse-9-battery',
      keepCurrent: { sessionHandle: input.sessionHandle },
    })
    current = { ...input, revision }
    assert.isNotNull(revision)
    assert.equal(
      await read(),
      revision,
      'KIT COUPLING: the live credential revision no longer matches the revision Account Kit returns and checks'
    )
  })
})
