import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { checkDocumentation } from '../../bin/docs_check.ts'

test('authored documentation passes in a tracked source copy without generated API', async ({
  assert,
  cleanup,
}) => {
  const checkout = fileURLToPath(new URL('../..', import.meta.url))
  const root = await mkdtemp(join(tmpdir(), 'confirm-docs-'))
  cleanup(() => rm(root, { recursive: true, force: true }))

  const files = execFileSync('git', ['ls-files', '-z'], { cwd: checkout, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
  for (const file of files) {
    const target = join(root, file)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(join(checkout, file), target)
  }

  await assert.rejects(() => stat(join(root, 'docs/reference/api')), /ENOENT/)
  const markdown = files.filter((file) => file.endsWith('.md') && file !== 'CHANGELOG.md')
  const diagnostics = await checkDocumentation(root, markdown)
  assert.deepEqual(diagnostics, [])
})
