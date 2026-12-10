import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { captureChildOutput, collectExit, waitForFile } from '../helpers/child_process.ts'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

test('interrupt waits for a TERM-resistant descendant after the command leader exits', async ({
  assert,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'confirm-consumer-harness-'))
  const readyFile = join(directory, 'ready.json')
  let runner: ReturnType<typeof spawn> | undefined
  let group: number | undefined
  let groupCleanupError: unknown
  try {
    await writeFile(
      join(directory, 'command.mjs'),
      `import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const supervisor = process.ppid
const descendant = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); process.send('ready'); setTimeout(() => process.exit(0), 8000)"], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
descendant.once('message', () => {
  writeFileSync(process.env.READY_FILE, JSON.stringify({ group: process.pid, pid: descendant.pid }))
  process.kill(supervisor, 'SIGTERM')
})\n`
    )
    const harnessUrl = new URL('../../bin/helpers/consumer/harness.ts', import.meta.url).href
    const runnerSource = `
      import { readFileSync } from 'node:fs'
      import { runCommand, interruptionExitCode } from ${JSON.stringify(harnessUrl)}
      try {
        await runCommand({ command: process.execPath, args: ['command.mjs'], cwd: ${JSON.stringify(directory)}, environment: process.env })
      } catch (error) {
        if (!(error instanceof Error) || !error.message.endsWith('command.mjs interrupted by SIGTERM')) throw error
        process.exitCode = interruptionExitCode() ?? 1
      }
      const { group, pid } = JSON.parse(readFileSync(process.env.READY_FILE, 'utf8'))
      try {
        process.kill(pid, 0)
        throw new Error('descendant was still alive when command cleanup resumed')
      } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
      process.stdout.write('command group exited before caller cleanup\\n')
    `
    const environment: NodeJS.ProcessEnv = {
      ...process.env,
      READY_FILE: readyFile,
      TS_EXEC_PWD: repoRoot,
    }
    delete environment.NODE_OPTIONS
    delete environment.NODE_PATH
    runner = spawn(
      process.execPath,
      ['--import=@poppinss/ts-exec', '--input-type=module', '-e', runnerSource],
      { cwd: repoRoot, env: environment, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    const output = await captureChildOutput(runner)
    const ready = JSON.parse(await waitForFile(readyFile)) as { group: number; pid: number }
    group = ready.group
    const result = await collectExit(runner, output)
    assert.equal(result.code, 143, result.text)
    assert.include(result.text, 'command group exited before caller cleanup')
  } finally {
    if (group && process.platform !== 'win32') {
      try {
        process.kill(-group, 'SIGKILL')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
          groupCleanupError = error
        }
      }
    }
    if (runner && runner.exitCode === null && runner.signalCode === null) runner.kill('SIGKILL')
    await rm(directory, { recursive: true, force: true })
  }
  assert.isUndefined(
    groupCleanupError,
    `could not terminate command process group: ${String(groupCleanupError)}`
  )
}).timeout(10_000)
