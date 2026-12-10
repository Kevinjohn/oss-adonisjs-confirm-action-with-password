import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from '@japa/runner'
import { captureChildOutput, collectExit, isAlive, waitForFile } from '../helpers/child_process.ts'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const runnerPath = path.join(repoRoot, 'bin/pg.sh')

type Fixture = {
  directory: string
  bin: string
  created: string
  createStarted: string
  releaseCreate: string
  dockerLog: string
  testStarted: string
  testTerminated: string
  childPid: string
  groupProbe: string
  groupReprobe: string
  groupSignal: string
  env: NodeJS.ProcessEnv
  child?: ChildProcess
  childClosed: boolean
}

async function makeFixture(
  registerCleanup: (callback: () => void | Promise<void>) => void,
  options: {
    waitForCreate?: boolean
    failCreate?: boolean
    foreignName?: boolean
    invalidPort?: boolean
    signalDuringTestLaunch?: boolean
    lingeringDescendant?: boolean
    retireProcessGroup?: boolean
  } = {}
): Promise<Fixture> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'confirm-action-pg-script-'))
  const bin = path.join(directory, 'bin')
  await mkdir(bin)
  const fixture: Fixture = {
    directory,
    bin,
    created: path.join(directory, 'created-container'),
    createStarted: path.join(directory, 'create-started'),
    releaseCreate: path.join(directory, 'release-create'),
    dockerLog: path.join(directory, 'docker.log'),
    testStarted: path.join(directory, 'test-started'),
    testTerminated: path.join(directory, 'test-terminated'),
    childPid: path.join(directory, 'descendant.pid'),
    groupProbe: path.join(directory, 'group-probe-seen'),
    groupReprobe: path.join(directory, 'group-reprobed'),
    groupSignal: path.join(directory, 'group-signaled'),
    env: {},
    childClosed: false,
  }
  registerCleanup(async () => {
    await writeFile(fixture.releaseCreate, '')
    await writeFile(fixture.testTerminated, '')
    const child = fixture.child
    if (child?.pid) {
      const closed = fixture.childClosed
        ? Promise.resolve()
        : new Promise<void>((resolve) => child.once('close', () => resolve()))
      if (!fixture.childClosed) {
        child.kill('SIGTERM')
        await closed
      }
      const pidContents = await readFile(fixture.childPid, 'utf8').catch(() => '')
      const pid = Number(pidContents.trim())
      const alive = Number.isSafeInteger(pid) && pid > 1 ? await isAlive(pid) : false
      if (alive) {
        process.kill(pid, 'SIGKILL')
      }
    }
    child?.stdout?.destroy()
    child?.stderr?.destroy()
    await rm(directory, { recursive: true, force: true })
  })

  const dockerScript = [
    '#!/usr/bin/env bash',
    'set -eu',
    'printf \'%s\\n\' "$*" >> "$MOCK_DOCKER_LOG"',
    'if [[ "$1 $2" == "container create" ]]; then',
    '  while (($#)); do',
    '    if [[ "$1" == --label && "$2" == "$MOCK_INVOCATION_LABEL="* ]]; then',
    '      printf \'%s\\n\' "${2##*=}" > "$MOCK_INVOCATION_VALUE"',
    '    fi',
    '    shift',
    '  done',
    '  touch "$MOCK_CREATE_STARTED"',
    '  if [[ "${MOCK_WAIT_FOR_CREATE:-0}" == 1 ]]; then',
    '    until [[ -e "$MOCK_RELEASE_CREATE" ]]; do sleep 0.02; done',
    '  fi',
    '  if [[ "${MOCK_FOREIGN_NAME:-0}" == 1 ]]; then exit 125; fi',
    '  printf \'%s\\n\' fixture-container > "$MOCK_CREATED"',
    '  if [[ "${MOCK_FAIL_CREATE:-0}" == 1 ]]; then exit 23; fi',
    "  printf '%s\\n' fixture-container",
    '  exit 0',
    'fi',
    'if [[ "$1 $2" == "container start" ]]; then exit 0; fi',
    'if [[ "$1" == exec && "$*" == *pg_isready* ]]; then exit 0; fi',
    'if [[ "$1" == exec && "$*" == *postgres* ]]; then echo version; exit 0; fi',
    'if [[ "$1 $2 $3" == "container ls -aq" ]]; then',
    '  invocation=""',
    '  while (($#)); do',
    '    if [[ "$1" == --filter && "$2" == label="$MOCK_INVOCATION_LABEL="* ]]; then',
    '      invocation="${2##*=}"',
    '    fi',
    '    shift',
    '  done',
    '  if [[ -f "$MOCK_CREATED" && -n "$invocation" && -f "$MOCK_INVOCATION_VALUE" &&',
    '        "$invocation" == "$(cat "$MOCK_INVOCATION_VALUE")" ]]; then',
    '    cat "$MOCK_CREATED"',
    '  fi',
    '  exit 0',
    'fi',
    'if [[ "$1 $2 $3" == "container rm -fv" ]]; then rm -f "$MOCK_CREATED"; exit 0; fi',
    'exit 0',
  ].join('\n')
  await writeFile(path.join(bin, 'docker'), dockerScript, { mode: 0o755 })
  const pnpmScript = [
    '#!/usr/bin/env bash',
    'set -eu',
    'touch "$MOCK_TEST_STARTED"',
    'if [[ "${MOCK_SIGNAL_DURING_TEST_LAUNCH:-0}" == 1 ]]; then',
    '  trap \'touch "$MOCK_TEST_TERMINATED"; exit 0\' TERM',
    '  kill -TERM "$PPID"',
    '  while [[ ! -e "$MOCK_TEST_TERMINATED" ]]; do sleep 0.02; done',
    'fi',
    'if [[ "${MOCK_LINGERING_DESCENDANT:-0}" == 1 ]]; then',
    '  sleep 30 &',
    '  printf \'%s\\n\' "$!" > "$MOCK_CHILD_PID"',
    '  exit 0',
    'fi',
  ].join('\n')
  await writeFile(path.join(bin, 'pnpm'), pnpmScript, { mode: 0o755 })
  await writeFile(fixture.dockerLog, '')
  fixture.env = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    PG_CONTAINER_NAME: 'confirm-action-pg-script-fixture',
    DB_PORT: options.invalidPort ? 'not-a-port' : '55434',
    MOCK_DOCKER_LOG: fixture.dockerLog,
    MOCK_CREATED: fixture.created,
    MOCK_CREATE_STARTED: fixture.createStarted,
    MOCK_RELEASE_CREATE: fixture.releaseCreate,
    MOCK_INVOCATION_LABEL: 'io.kevinjohn.confirm-action-password.invocation',
    MOCK_INVOCATION_VALUE: path.join(directory, 'invocation-value'),
    MOCK_TEST_STARTED: fixture.testStarted,
    MOCK_TEST_TERMINATED: fixture.testTerminated,
    MOCK_CHILD_PID: fixture.childPid,
    MOCK_GROUP_PROBE: fixture.groupProbe,
    MOCK_GROUP_REPROBE: fixture.groupReprobe,
    MOCK_GROUP_SIGNAL: fixture.groupSignal,
    MOCK_GROUP_UNEXPECTED: path.join(directory, 'group-unexpected'),
    MOCK_WAIT_FOR_CREATE: options.waitForCreate ? '1' : '0',
    MOCK_FAIL_CREATE: options.failCreate ? '1' : '0',
    MOCK_FOREIGN_NAME: options.foreignName ? '1' : '0',
    MOCK_SIGNAL_DURING_TEST_LAUNCH: options.signalDuringTestLaunch ? '1' : '0',
    MOCK_LINGERING_DESCENDANT: options.lingeringDescendant ? '1' : '0',
  }
  if (options.retireProcessGroup) {
    const bashEnv = path.join(directory, 'bash-env')
    await writeFile(
      bashEnv,
      `kill() {
  if [[ "\${1:-}" == -0 && "\${2:-}" == -- && "\${3:-}" == -* ]]; then
    if [[ ! -e "$MOCK_GROUP_PROBE" ]]; then touch "$MOCK_GROUP_PROBE"; return 1; fi
    touch "$MOCK_GROUP_REPROBE"
    return 0
  fi
  if [[ "\${2:-}" == -- && "\${3:-}" == -* ]]; then
    case "\${1:-}" in
      -TERM|-KILL) touch "$MOCK_GROUP_SIGNAL"; return 0 ;;
    esac
  fi
  touch "$MOCK_GROUP_UNEXPECTED"
  return 1
}
`
    )
    fixture.env.BASH_ENV = bashEnv
  }
  return fixture
}

async function run(fixture: Fixture, mode: 'start' | 'stop' | 'test' = 'test') {
  const child = spawn('bash', [runnerPath, mode], {
    cwd: repoRoot,
    detached: true,
    env: fixture.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  fixture.child = child
  child.once('close', () => (fixture.childClosed = true))
  const output = await captureChildOutput(child)
  const result = await collectExit(child, output)
  return result
}

test('removes a container created by Docker when create exits before returning its id', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, { failCreate: true })
  const result = await run(fixture)
  const dockerLog = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 23, result.text)
  assert.match(
    dockerLog,
    /container ls -aq .*label=io\.kevinjohn\.confirm-action-password\.invocation=/
  )
  assert.match(dockerLog, /container rm -fv fixture-container/)
  await assert.rejects(() => readFile(fixture.created), /ENOENT/)
}).timeout(10_000)

test('cleans an interrupted foreground create by its invocation label', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, { waitForCreate: true, failCreate: true })
  const child = spawn('bash', [runnerPath, 'test'], {
    cwd: repoRoot,
    detached: true,
    env: fixture.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  fixture.child = child
  child.once('close', () => (fixture.childClosed = true))
  const output = await captureChildOutput(child)
  await waitForFile(fixture.createStarted)
  process.kill(-child.pid!, 'SIGTERM')
  await writeFile(fixture.releaseCreate, '')
  const result = await collectExit(child, output)
  const dockerLog = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 143, result.text)
  assert.match(
    dockerLog,
    /container ls -aq .*label=io\.kevinjohn\.confirm-action-password\.invocation=/
  )
  assert.match(dockerLog, /container rm -fv fixture-container/)
  await assert.rejects(() => readFile(fixture.created), /ENOENT/)
}).timeout(10_000)

test('does not remove a same-name container it did not create and stop ignores an invalid port', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, { foreignName: true })
  const testResult = await run(fixture)
  const dockerLog = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(testResult.code, 125, testResult.text)
  assert.match(
    dockerLog,
    /container ls -aq .*label=io\.kevinjohn\.confirm-action-password\.invocation=/
  )
  assert.notMatch(dockerLog, /container rm -fv/)

  await writeFile(fixture.dockerLog, '')
  fixture.env.DB_PORT = 'not-a-port'
  const stopResult = await run(fixture, 'stop')
  const stopLog = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(stopResult.code, 0, stopResult.text)
  assert.match(
    stopLog,
    /container ls -aq .*label=io\.kevinjohn\.confirm-action-password\.mode=start/
  )
  assert.notMatch(stopLog, /container rm -fv/)
}).timeout(10_000)

test('keeps a successfully started manual PostgreSQL container', async ({ cleanup, assert }) => {
  const fixture = await makeFixture(cleanup)
  const result = await run(fixture, 'start')
  const dockerLog = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 0, result.text)
  assert.match(
    dockerLog,
    /container create .*--label io\.kevinjohn\.confirm-action-password\.invocation=/
  )
  assert.notMatch(dockerLog, /container rm -fv/)
  assert.equal(await readFile(fixture.created, 'utf8'), 'fixture-container\n')
}).timeout(10_000)

test('registers the test process before an immediate signal and cleans its container', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, { signalDuringTestLaunch: true })
  const result = await run(fixture)
  const dockerLog = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 143, result.text)
  await waitForFile(fixture.testTerminated)
  assert.match(dockerLog, /container rm -fv fixture-container/)
  await assert.rejects(() => readFile(fixture.created), /ENOENT/)
}).timeout(10_000)

test('reaps test descendants when the test leader exits first', async ({ cleanup, assert }) => {
  const fixture = await makeFixture(cleanup, { lingeringDescendant: true })
  const result = await run(fixture)
  assert.equal(result.code, 0, result.text)
  const pidText = await readFile(fixture.childPid, 'utf8')
  const pid = Number(pidText.trim())
  const alive = await isAlive(pid)
  assert.isFalse(alive)
  if (!alive) await rm(fixture.childPid, { force: true })
}).timeout(10_000)

test('does not probe or signal a process group again after observing it absent', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, { retireProcessGroup: true })
  const result = await run(fixture)
  assert.equal(result.code, 0, result.text)
  assert.equal(await readFile(fixture.groupProbe, 'utf8'), '')
  await assert.rejects(() => readFile(fixture.groupReprobe), /ENOENT/)
  await assert.rejects(() => readFile(fixture.groupSignal), /ENOENT/)
  await assert.rejects(
    () => readFile(path.join(fixture.directory, 'group-unexpected'), 'utf8'),
    /ENOENT/
  )
}).timeout(10_000)
