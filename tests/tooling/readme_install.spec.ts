/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test } from '@japa/runner'

test('README installs the release archive for the current package version', async ({ assert }) => {
  const manifest = JSON.parse(await readFile('package.json', 'utf8'))
  const readme = await readFile('README.md', 'utf8')
  const archive = `${manifest.name.replace('@', '').replace('/', '-')}-${manifest.version}.tgz`
  const installs = [...readme.matchAll(/releases\/download\/(v[^/\s]+)\/(\S+\.tgz)/g)]

  assert.isAbove(installs.length, 0)
  for (const [, tag, file] of installs) {
    assert.equal(tag, `v${manifest.version}`)
    assert.equal(file, archive)
  }
})

test('README links point to the archive, this release or the documentation home on main', async ({
  assert,
}) => {
  const manifest = JSON.parse(await readFile('package.json', 'utf8'))
  const readme = await readFile('README.md', 'utf8')
  // What the archive holds beside the README: package.json `files` plus what pnpm always packs.
  const packed = ['build/', 'CHANGELOG.md', 'LICENSE.md', 'package.json']
  const relative = [...readme.matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)].map(([, target]) => target)
  for (const target of relative) {
    assert.isTrue(
      packed.some((entry) => target === entry || (entry.endsWith('/') && target.startsWith(entry))),
      `${target} is not in the archive; link the tagged repository file instead`
    )
  }
  assert.include(readme, `[Documentation for main](${documentationHome})`)
  assert.equal(
    execFileSync('git', ['ls-files', '--error-unmatch', '--', documentationPath], {
      encoding: 'utf8',
    }).trim(),
    documentationPath
  )
  assert.isTrue(hasReleaseSourceRefs(readme, `v${manifest.version}`))
})

test('the documentation home does not exempt other nonrelease source links', ({ assert }) => {
  const unrelatedLink = documentationHome.replace('/docs/README.md', '/docs/guide/index.md')
  const releaseLink = documentationHome.replace('/main/', '/v1.2.3/')

  assert.isTrue(hasReleaseSourceRefs(`[Guide](${releaseLink})`, 'v1.2.3'))
  assert.isFalse(
    hasReleaseSourceRefs(`[Guide](${releaseLink}) [Source](${unrelatedLink})`, 'v1.2.3')
  )
})

const documentationPath = 'docs/README.md'
const documentationHome = `https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password/blob/main/${documentationPath}`

function hasReleaseSourceRefs(readme: string, versionTag: string): boolean {
  const refs = [
    ...readme.matchAll(
      /https?:\/\/github\.com\/Kevinjohn\/oss-adonisjs-confirm-action-with-password\/blob\/([^/\s]+)\/[^)\s]+/g
    ),
  ].filter(([url]) => url !== documentationHome)
  return refs.length > 0 && refs.every(([, tag]) => tag === versionTag)
}
