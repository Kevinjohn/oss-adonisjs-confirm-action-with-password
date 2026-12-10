/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { relative } from 'node:path'
import { repoRoot } from './settings.ts'

export function redact(value: unknown, environment: NodeJS.ProcessEnv = process.env) {
  let text = String(value)
  const secrets = Object.entries(environment)
    .filter(
      ([name, secret]) =>
        secret && /(PASSWORD|PASSWD|SECRET|TOKEN|CREDENTIAL|PRIVATE.?KEY|API.?KEY)/i.test(name)
    )
    .map(([, secret]) => secret)
    .filter((secret): secret is string => Boolean(secret))
  for (const secret of new Set(secrets)) text = text.split(secret).join('[REDACTED]')
  return text
}

const signalExitCodes = { SIGINT: 130, SIGTERM: 143 } as const
let interruptedBy: keyof typeof signalExitCodes | undefined
let interruptActiveCommand: (() => void) | undefined

/** Install process-level interruption handling for the consumer CLI. */
export function installConsumerSignals() {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      interruptedBy ??= signal
      interruptActiveCommand?.()
    })
  }
}

export function interruptionExitCode() {
  return interruptedBy && signalExitCodes[interruptedBy]
}

function signalCommand(child: ChildProcess, signal: NodeJS.Signals) {
  const pid = child.pid
  if (!pid || pid <= 1) return
  try {
    if (process.platform === 'win32') child.kill(signal)
    else process.kill(-pid, signal)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}

function commandGroupIsAlive(child: ChildProcess) {
  if (!child.pid || child.pid <= 1) return false
  if (process.platform === 'win32') return child.exitCode === null && child.signalCode === null
  try {
    process.kill(-child.pid, 0)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw error
  }
}

async function waitForCommandGroupExit(child: ChildProcess, timeout: number) {
  const deadline = Date.now() + timeout
  while (commandGroupIsAlive(child)) {
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  return true
}

async function stopCommand(child: ChildProcess, grace: number) {
  signalCommand(child, 'SIGTERM')
  if (await waitForCommandGroupExit(child, grace)) return
  signalCommand(child, 'SIGKILL')
  if (!(await waitForCommandGroupExit(child, 2_000))) {
    throw new Error('The owned consumer command group did not exit after SIGKILL')
  }
}

type CommandOptions = {
  command: string
  args: string[]
  cwd: string
  environment?: NodeJS.ProcessEnv
  cleanup?: boolean
  timeoutMs?: number
}

/** Run one command, keep raw stdout for internal parsing, and redact displayed output. */
export async function runCommand({
  command,
  args,
  cwd,
  environment = process.env,
  cleanup = false,
  timeoutMs = 10 * 60_000,
}: CommandOptions): Promise<string> {
  const label = redact(`${command} ${args.join(' ')}`, environment)
  if (interruptedBy && !cleanup) throw new Error(`${label} interrupted by ${interruptedBy}`)
  console.log(`\n[${relative(repoRoot, cwd) || '.'}] $ ${label}`)
  const child = spawn(command, args, {
    cwd,
    env: environment,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const grace = command === 'bash' && args[0] === 'bin/pg.sh' ? 45_000 : 1_000
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout += chunk
  })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk
  })
  let timedOut = false
  const result = await new Promise<{
    code: number | null
    signal: NodeJS.Signals | null
    error?: Error
    terminationFailure?: unknown
  }>((resolve) => {
    const closed = new Promise<void>((complete) => child.once('close', complete))
    const forceClose = Promise.withResolvers<void>()
    let retiring = false
    const finish = (error?: Error, terminationFailure?: unknown) => {
      clearTimeout(deadline)
      if (interruptActiveCommand === stop) interruptActiveCommand = undefined
      resolve({ code: child.exitCode, signal: child.signalCode, error, terminationFailure })
    }
    const retire = () => {
      if (retiring) return
      retiring = true
      const finishStop = (terminationFailure?: unknown) => {
        child.stdout.destroy()
        child.stderr.destroy()
        child.unref()
        finish(undefined, terminationFailure)
      }
      void stopCommand(child, grace).then(async () => {
        await Promise.race([closed, forceClose.promise])
        finishStop()
      }, finishStop)
    }
    const stop = () => {
      forceClose.resolve()
      retire()
    }
    if (!cleanup) interruptActiveCommand = stop
    const deadline = setTimeout(() => {
      timedOut = true
      stop()
    }, timeoutMs)
    child.once('error', (error) => finish(error))
    child.once('exit', () => {
      if (!retiring && commandGroupIsAlive(child)) retire()
    })
    void closed.then(() => {
      if (!retiring) finish()
    })
  })
  const output = stdout + stderr
  if (output) console.log(redact(output, environment).trimEnd())
  if (result.terminationFailure) throw result.terminationFailure
  if (timedOut) throw new Error(`${label} exceeded its deadline`)
  if (interruptedBy && !cleanup) throw new Error(`${label} interrupted by ${interruptedBy}`)
  if (result.error || result.code !== 0) {
    const outcome = result.error ? 'could not start' : (result.code ?? result.signal ?? 'unknown')
    throw new Error(
      `${label} failed (${outcome}): ${redact(result.error?.message ?? output.slice(-6000), environment)}`
    )
  }
  return stdout
}
