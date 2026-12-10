import { once } from 'node:events'
import { execFileSync, type ChildProcess } from 'node:child_process'
import { readFile } from 'node:fs/promises'

/** Collect a child's stdout and stderr as it runs. */
export async function captureChildOutput(child: ChildProcess): Promise<{
  text: () => string
  closed: Promise<[number | null, NodeJS.Signals | null]>
}> {
  let output = ''
  child.stdout!.setEncoding('utf8').on('data', (chunk: string) => (output += chunk))
  child.stderr!.setEncoding('utf8').on('data', (chunk: string) => (output += chunk))
  const closed = once(child, 'close') as Promise<[number | null, NodeJS.Signals | null]>
  return { text: () => output, closed }
}

/** Wait for the child's streams to drain, then return its status and everything it wrote. */
export async function collectExit(
  child: ChildProcess,
  output: { text: () => string; closed?: Promise<[number | null, NodeJS.Signals | null]> }
): Promise<{ code: number | null; signal: NodeJS.Signals | null; text: string }> {
  const [code, signal] = await (output.closed ??
    (once(child, 'close') as Promise<[number | null, NodeJS.Signals | null]>))
  return { code, signal, text: output.text() }
}

/** Whether a process is still running; a zombie counts as gone. */
export async function isAlive(pid: number): Promise<boolean> {
  try {
    const stat = await readFile(`/proc/${pid}/stat`, 'utf8')
    const state = stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3)
    return state !== 'Z'
  } catch {
    try {
      process.kill(pid, 0)
      return true
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== 'ESRCH'
    }
  }
}

/** Stable identity for a PID while it is alive, used before fallback cleanup signals. */
export async function processIdentity(pid: number, procRoot?: string): Promise<string | undefined> {
  try {
    const stat = await readFile(`${procRoot ?? '/proc'}/${pid}/stat`, 'utf8')
    const fields = stat
      .slice(stat.lastIndexOf(')') + 2)
      .trim()
      .split(/\s+/)
    return fields[19]
  } catch (error) {
    if (procRoot !== undefined) return undefined
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return undefined
    try {
      const identity = execFileSync('ps', ['-o', 'lstart=,command=', '-p', String(pid)], {
        encoding: 'utf8',
      }).trim()
      return identity || undefined
    } catch {
      return undefined
    }
  }
}

/** Process group for a live PID, using the POSIX `ps` interface on Linux and macOS. */
export function processGroup(pid: number): number | undefined {
  try {
    const group = Number(
      execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).trim()
    )
    return Number.isSafeInteger(group) && group > 1 ? group : undefined
  } catch {
    return undefined
  }
}

/** Poll for a file a child writes; only a missing file is retried. */
export async function waitForFile(filePath: string, timeoutMs = 5000): Promise<string> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      return await readFile(filePath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`Timed out waiting for ${filePath}`)
}

/** Poll for a pid file and return a complete, positive pid. */
export async function waitForPid(filePath: string, timeoutMs = 5000): Promise<number> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const content = await readFile(filePath, 'utf8')
      const pid = Number(content.trim().split(/\s+/)[0])
      if (Number.isSafeInteger(pid) && pid > 0) return pid
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`Timed out waiting for a pid in ${filePath}`)
}
