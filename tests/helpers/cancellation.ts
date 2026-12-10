type Cleanup = () => Promise<void>

const cleanups = new Set<Cleanup>()
const handlers = [
  ['SIGHUP', () => interrupt(129)],
  ['SIGINT', () => interrupt(130)],
  ['SIGTERM', () => interrupt(143)],
] as const
let interrupting = false

function interrupt(status: number) {
  if (interrupting) return
  interrupting = true
  void Promise.allSettled([...cleanups].map(async (cleanup) => cleanup())).then((results) => {
    for (const result of results) {
      if (result.status === 'rejected')
        console.error('Interrupted test cleanup failed', result.reason)
    }
    process.exit(status)
  })
}

/** Registers resources to release before a signal ends the test process. */
export function registerCancellationCleanup(cleanup: Cleanup): () => void {
  if (cleanups.size === 0) {
    for (const [signal, handler] of handlers) process.on(signal, handler)
  }
  cleanups.add(cleanup)
  return () => {
    cleanups.delete(cleanup)
    if (cleanups.size === 0 && !interrupting) {
      for (const [signal, handler] of handlers) process.off(signal, handler)
    }
  }
}
