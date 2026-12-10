import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { checkDocumentation, listWorkingTreeFiles } from '../../bin/docs_check.ts'

test('authored documentation passes in a tracked source copy without generated API', async ({
  assert,
  cleanup,
}) => {
  const checkout = fileURLToPath(new URL('../..', import.meta.url))
  const root = await mkdtemp(join(tmpdir(), 'confirm-docs-'))
  cleanup(() => rm(root, { recursive: true, force: true }))

  const files = await copyTrackedSource(checkout, root)

  await assert.rejects(() => stat(join(root, 'docs/reference/api')), /ENOENT/)
  const markdown = files.filter((file) => file.endsWith('.md') && file !== 'CHANGELOG.md')
  const diagnostics = await checkDocumentation(root, markdown)
  assert.deepEqual(diagnostics, [])
})

test('automatic selection omits deleted Markdown and checks retained links to it', async ({
  assert,
  cleanup,
}) => {
  const root = await deletedSourceFixture(cleanup)
  await writeFile(join(root, 'kept.md'), '[Removed](removed.md)\n')
  await writeFile(join(root, 'new.md'), '[Removed](removed.md)\n')

  assert.deepEqual(await checkDocumentation(root), [
    { file: 'kept.md', line: 1, message: 'Missing file: removed.md' },
    { file: 'new.md', line: 1, message: 'Missing file: removed.md' },
  ])
  assert.deepEqual(await checkDocumentation(root, ['removed.md']), [
    { file: 'removed.md', line: 1, message: 'Cannot read Markdown file: removed.md' },
  ])
})

test('a deleted candidate through an escaping parent still fails containment', async ({
  assert,
  cleanup,
}) => {
  const checkout = await deletedSourceFixture(cleanup)
  const outside = await mkdtemp(join(tmpdir(), 'confirm-docs-outside-'))
  cleanup(() => rm(outside, { recursive: true, force: true }))
  const parent = join(checkout, 'parent')
  await mkdir(parent)
  await writeFile(join(parent, 'page.md'), '# Page\n')
  execFileSync('git', ['add', '--', 'parent/page.md'], { cwd: checkout })
  await rm(parent, { recursive: true })
  await symlink(outside, parent, 'dir')

  assert.deepEqual(await checkDocumentation(checkout), [
    {
      file: 'parent/page.md',
      line: 1,
      message: 'Link points outside the checkout: parent/page.md',
    },
  ])
})

test('the tracked source copy omits deleted paths and copies surviving assets', async ({
  assert,
  cleanup,
}) => {
  const source = await deletedSourceFixture(cleanup)
  const root = await mkdtemp(join(tmpdir(), 'confirm-docs-copy-'))
  cleanup(() => rm(root, { recursive: true, force: true }))

  const copied = await copyTrackedSource(source, root)
  assert.deepEqual(copied, ['asset.txt', 'kept.md'])
  assert.equal(await readFile(join(root, 'asset.txt'), 'utf8'), 'example asset')
  await assert.rejects(() => stat(join(root, 'removed.md')), /ENOENT/)
  assert.deepEqual(await checkDocumentation(root, ['kept.md']), [])
})

async function deletedSourceFixture(cleanup: (callback: () => Promise<void>) => void) {
  const root = await mkdtemp(join(tmpdir(), 'confirm-docs-git-'))
  cleanup(() => rm(root, { recursive: true, force: true }))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root })
  git('init', '--quiet')
  await writeFile(join(root, 'asset.txt'), 'example asset')
  await writeFile(join(root, 'kept.md'), '[Example](asset.txt)\n')
  await writeFile(join(root, 'removed.md'), '# Removed\n')
  git('add', '--', 'asset.txt', 'kept.md', 'removed.md')
  await rm(join(root, 'removed.md'))
  return root
}

async function copyTrackedSource(source: string, root: string): Promise<string[]> {
  const files = await listWorkingTreeFiles(source)
  for (const file of files) {
    const target = join(root, file)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(join(source, file), target)
  }

  return files
}
