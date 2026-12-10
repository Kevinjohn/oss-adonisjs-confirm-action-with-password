import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { runCommand } from '../../bin/helpers/consumer/harness.ts'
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
import { renameSync, writeFileSync } from 'node:fs'
const supervisor = process.ppid
const descendant = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); process.send('ready'); setTimeout(() => process.exit(0), 8000)"], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
descendant.once('message', () => {
  const ready = process.env.READY_FILE
  writeFileSync(ready + '.pending', JSON.stringify({ group: process.pid, pid: descendant.pid }))
  renameSync(ready + '.pending', ready)
  process.kill(supervisor, 'SIGTERM')
})\n`
    )
    const harnessUrl = new URL('../../bin/helpers/consumer/harness.ts', import.meta.url).href
    const runnerSource = `
      import { readFileSync } from 'node:fs'
      import { installConsumerSignals, runCommand, interruptionExitCode } from ${JSON.stringify(harnessUrl)}
      installConsumerSignals()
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
    assert.isTrue(Number.isInteger(ready.group) && ready.group > 1)
    assert.isTrue(Number.isInteger(ready.pid) && ready.pid > 1)
    group = ready.group
    const result = await collectExit(runner, output)
    if (result.text.includes('command group exited before caller cleanup')) group = undefined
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

test('a missing command reports the spawn failure', async ({ assert }) => {
  await assert.rejects(
    () =>
      runCommand({
        command: join(repoRoot, 'missing-executable-for-consumer-test'),
        args: [],
        cwd: repoRoot,
      }),
    /could not start.*ENOENT/
  )
})

test('a successful leader cannot leave an owned descendant running', async ({ assert }) => {
  const descendant = `
    process.on('SIGTERM', () => {})
    process.send('ready')
    setTimeout(() => process.exit(0), 4000)
  `
  const leader = `
    const { spawn } = require('node:child_process')
    const child = spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    child.once('message', () => {
      process.stdout.write(String(child.pid), () => process.exit(0))
    })
  `
  const output = await runCommand({
    command: process.execPath,
    args: ['-e', leader],
    cwd: repoRoot,
  })
  const pid = Number(output.trim())
  assert.isTrue(Number.isInteger(pid) && pid > 1)
  assert.throws(() => process.kill(pid, 0), /ESRCH/)
})

test('interrupt leaves time for the PostgreSQL launcher to finish cleanup', async ({ assert }) => {
  const directory = await mkdtemp(join(tmpdir(), 'confirm-consumer-launcher-'))
  try {
    await mkdir(join(directory, 'bin'))
    await writeFile(
      join(directory, 'bin/pg.sh'),
      `set -eu
test "$PPID" = "$1"
test "$1" -gt 1
trap 'sleep 1.2; echo postgres-cleanup-complete; exit 0' TERM
kill -TERM "$1"
while :; do sleep 0.1; done
`
    )
    const harnessUrl = new URL('../../bin/helpers/consumer/harness.ts', import.meta.url).href
    const script = `
      import { installConsumerSignals, runCommand, interruptionExitCode } from ${JSON.stringify(harnessUrl)}
      installConsumerSignals()
      try {
        await runCommand({ command: 'bash', args: ['bin/pg.sh', String(process.pid)], cwd: ${JSON.stringify(directory)} })
      } catch (error) {
        if (!(error instanceof Error) || !error.message.endsWith('interrupted by SIGTERM')) throw error
        process.exitCode = interruptionExitCode() ?? 1
      }
    `
    const runner = spawn(
      process.execPath,
      ['--import=@poppinss/ts-exec', '--input-type=module', '-e', script],
      { cwd: repoRoot, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    const output = await captureChildOutput(runner)
    const result = await collectExit(runner, output)
    assert.equal(result.code, 143, result.text)
    assert.include(result.text, 'postgres-cleanup-complete')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
