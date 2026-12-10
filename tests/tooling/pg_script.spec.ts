import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from '@japa/runner'
import { registerCancellationCleanup } from '../helpers/cancellation.ts'
import { captureChildOutput, collectExit, isAlive, waitForFile } from '../helpers/child_process.ts'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const runnerPath = path.join(repoRoot, 'bin/pg.sh')

type Fixture = {
  directory: string
  bin: string
  created: string
  metadata: string
  createStarted: string
  releaseCreate: string
  createTerminated: string
  startStarted: string
  startTerminated: string
  releaseStart: string
  readyStarted: string
  readyTerminated: string
  releaseReady: string
  removeStarted: string
  removeTerminated: string
  releaseRemove: string
  releaseLaunch: string
  startSignalSent: string
  pullStarted: string
  pullTerminated: string
  releasePull: string
  listStarted: string
  listTerminated: string
  releaseList: string
  dockerLog: string
  testStarted: string
  testTerminated: string
  testChildPid: string
  childPid: string
  dockerChildPid: string
  releaseDescendant: string
  descendantDone: string
  latePublication: string
  groupProbe: string
  groupReprobe: string
  groupSignal: string
  env: NodeJS.ProcessEnv
  child?: ChildProcess
  childClosed: boolean
  completion?: Awaited<ReturnType<typeof captureChildOutput>>['closed']
  dispose(): Promise<void>
}

async function cleanupFixture(fixture: Fixture) {
  const { child, completion } = fixture
  if (child?.pid && completion && !fixture.childClosed) {
    const closed = completion.then(
      () => true,
      () => true
    )
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    if (!(await Promise.race([closed, delay(15_000, false, { ref: false })]))) {
      for (const file of [
        fixture.releaseCreate,
        fixture.releasePull,
        fixture.releaseStart,
        fixture.releaseReady,
        fixture.releaseRemove,
        fixture.releaseLaunch,
        fixture.releaseList,
        fixture.testTerminated,
      ])
        await writeFile(file, '')
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await Promise.race([closed, delay(2000, false, { ref: false })])
    }
  }
  if (fixture.env.MOCK_LINGERING_DESCENDANT === '1') {
    await writeFile(fixture.releaseDescendant, '')
    const record = await readFile(fixture.childPid, 'utf8').catch(() => '')
    const pid = Number(record)
    if (/^[1-9]\d*\n$/.test(record) && Number.isSafeInteger(pid) && (await isAlive(pid))) {
      // The descendant can also have stopped on the launcher signal. No PID record is signalled.
      const deadline = Date.now() + 2000
      while (Date.now() < deadline && (await isAlive(pid))) {
        if (
          await readFile(fixture.descendantDone, 'utf8').then(
            () => true,
            () => false
          )
        )
          break
        await delay(20)
      }
    }
  }
  child?.stdout?.destroy()
  child?.stderr?.destroy()
  await rm(fixture.directory, { recursive: true, force: true })
}

async function makeFixture(
  registerCleanup: (callback: () => void | Promise<void>) => void,
  options: {
    waitForCreate?: boolean
    failCreate?: boolean
    foreignName?: boolean
    invalidPort?: boolean
    missingImage?: boolean
    waitForPull?: boolean
    partialCreateBeforeWait?: boolean
    daemonUnavailable?: boolean
    expireCreateDeadline?: boolean
    signalDuringTestLaunch?: boolean
    lingeringDescendant?: boolean
    retireProcessGroup?: boolean
    delayedCreatePublication?: boolean
    waitForStart?: boolean
    waitForReady?: boolean
    waitForRemoval?: boolean
    ignoreRemoveTerm?: boolean
    waitForList?: boolean
    signalDuringStartLaunch?: boolean
  } = {}
): Promise<Fixture> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'confirm-action-pg-script-'))
  const bin = path.join(directory, 'bin')
  await mkdir(bin)
  let disposal: Promise<void> | undefined
  const fixture: Fixture = {
    directory,
    bin,
    created: path.join(directory, 'created-container'),
    metadata: path.join(directory, 'container-metadata'),
    createStarted: path.join(directory, 'create-started'),
    releaseCreate: path.join(directory, 'release-create'),
    createTerminated: path.join(directory, 'create-terminated'),
    startStarted: path.join(directory, 'start-started'),
    startTerminated: path.join(directory, 'start-terminated'),
    releaseStart: path.join(directory, 'release-start'),
    readyStarted: path.join(directory, 'ready-started'),
    readyTerminated: path.join(directory, 'ready-terminated'),
    releaseReady: path.join(directory, 'release-ready'),
    removeStarted: path.join(directory, 'remove-started'),
    removeTerminated: path.join(directory, 'remove-terminated'),
    releaseRemove: path.join(directory, 'release-remove'),
    releaseLaunch: path.join(directory, 'release-launch'),
    startSignalSent: path.join(directory, 'start-signal-sent'),
    pullStarted: path.join(directory, 'pull-started'),
    pullTerminated: path.join(directory, 'pull-terminated'),
    releasePull: path.join(directory, 'release-pull'),
    listStarted: path.join(directory, 'list-started'),
    listTerminated: path.join(directory, 'list-terminated'),
    releaseList: path.join(directory, 'release-list'),
    dockerLog: path.join(directory, 'docker.log'),
    testStarted: path.join(directory, 'test-started'),
    testTerminated: path.join(directory, 'test-terminated'),
    testChildPid: path.join(directory, 'test-child.pid'),
    childPid: path.join(directory, 'descendant.pid'),
    dockerChildPid: path.join(directory, 'docker-child.pid'),
    releaseDescendant: path.join(directory, 'release-descendant'),
    descendantDone: path.join(directory, 'descendant-done'),
    latePublication: path.join(directory, 'late-publication'),
    groupProbe: path.join(directory, 'group-probe-seen'),
    groupReprobe: path.join(directory, 'group-reprobed'),
    groupSignal: path.join(directory, 'group-signaled'),
    env: {},
    childClosed: false,
    dispose: () => (disposal ??= cleanupFixture(fixture)),
  }
  const unregisterCancellation = registerCancellationCleanup(fixture.dispose)
  registerCleanup(async () => {
    try {
      await fixture.dispose()
    } finally {
      unregisterCancellation()
    }
  })

  const dockerScript = [
    '#!/usr/bin/env bash',
    'set -eu',
    'printf \'%s\\n\' "$*" >> "$MOCK_DOCKER_LOG"',
    'if [[ "${MOCK_DOCKER_UNAVAILABLE:-0}" == 1 ]]; then',
    '  if [[ "$1 $2" == "image pull" ]]; then printf \'%s\\n\' "$$" > "$MOCK_DOCKER_CHILD_PID"; fi',
    '  echo "Cannot connect to the Docker daemon" >&2',
    '  exit 19',
    'fi',
    'if [[ "$1 $2" == "image inspect" ]]; then',
    '  if [[ "${MOCK_SIGNAL_DURING_START_LAUNCH:-0}" == 1 ]]; then printf \'%s\\n\' "$$" > "$MOCK_DOCKER_CHILD_PID"; trap \'touch "$MOCK_START_TERMINATED"; exit 0\' TERM; touch "$MOCK_START_SIGNAL_SENT"; until [[ -e "$MOCK_RELEASE_LAUNCH" ]]; do sleep 0.02; done; fi',
    '  [[ "${MOCK_IMAGE_PRESENT:-1}" == 1 ]] && exit 0 || exit 1',
    'fi',
    'if [[ "$1 $2" == "image pull" ]]; then',
    '  printf \'%s\\n\' "$$" > "$MOCK_DOCKER_CHILD_PID"',
    '  trap \'touch "$MOCK_PULL_TERMINATED"; exit 0\' TERM',
    '  touch "$MOCK_PULL_STARTED"',
    '  if [[ "${MOCK_WAIT_FOR_PULL:-0}" == 1 ]]; then',
    '    until [[ -e "$MOCK_RELEASE_PULL" ]]; do sleep 0.02; done',
    '  fi',
    '  exit 0',
    'fi',
    'if [[ "$1 $2" == "container create" ]]; then',
    '  container_name="" owner="" mode=""',
    '  while (($#)); do',
    '    if [[ "$1" == --name ]]; then container_name="$2"; shift 2; continue; fi',
    '    if [[ "$1" == --label && "$2" == "$MOCK_INVOCATION_LABEL="* ]]; then',
    '      printf \'%s\\n\' "${2##*=}" > "$MOCK_INVOCATION_VALUE"',
    '    fi',
    '    if [[ "$1" == --label && "$2" == "$MOCK_OWNER_LABEL="* ]]; then owner="${2#*=}"; fi',
    '    if [[ "$1" == --label && "$2" == "$MOCK_MODE_LABEL="* ]]; then mode="${2#*=}"; fi',
    '    shift',
    '  done',
    '  printf \'%s\\n\' "$$" > "$MOCK_DOCKER_CHILD_PID"',
    '  trap \'touch "$MOCK_CREATE_TERMINATED"; exit 0\' TERM',
    '  if [[ "${MOCK_PARTIAL_CREATE_BEFORE_WAIT:-0}" == 1 ]]; then',
    '    printf \'%s\\n\' fixture-container > "$MOCK_CREATED"',
    '    printf \'%s\\n\' "$container_name" "$owner" "$mode" > "$MOCK_METADATA"',
    '  fi',
    '  if [[ "${MOCK_DELAYED_CREATE_PUBLICATION:-0}" == 1 ]]; then',
    '    printf \'%s\\n\' "$container_name" "$owner" "$mode" > "$MOCK_METADATA.pending"',
    '  fi',
    '  touch "$MOCK_CREATE_STARTED"',
    '  if [[ "${MOCK_WAIT_FOR_CREATE:-0}" == 1 ]]; then',
    '    until [[ -e "$MOCK_RELEASE_CREATE" ]]; do sleep 0.02; done',
    '  fi',
    '  if [[ "${MOCK_FOREIGN_NAME:-0}" == 1 ]]; then exit 125; fi',
    '  if [[ ! -e "$MOCK_CREATED" ]]; then printf \'%s\\n\' fixture-container > "$MOCK_CREATED"; fi',
    '  printf \'%s\\n\' "$container_name" "$owner" "$mode" > "$MOCK_METADATA"',
    '  if [[ "${MOCK_FAIL_CREATE:-0}" == 1 ]]; then exit 23; fi',
    "  printf '%s\\n' fixture-container",
    '  exit 0',
    'fi',
    'if [[ "$1 $2" == "container start" ]]; then',
    '  printf \'%s\\n\' "$$" > "$MOCK_DOCKER_CHILD_PID"',
    '  if [[ "${MOCK_SIGNAL_DURING_START_LAUNCH:-0}" == 1 ]]; then kill -TERM "$PPID"; touch "$MOCK_START_SIGNAL_SENT"; fi',
    '  if [[ "${MOCK_WAIT_FOR_START:-0}" == 1 ]]; then trap \'touch "$MOCK_START_TERMINATED"; exit 0\' TERM; touch "$MOCK_START_STARTED"; until [[ -e "$MOCK_RELEASE_START" ]]; do sleep 0.02; done; fi',
    '  exit 0',
    'fi',
    'if [[ "$1" == exec && "$*" == *pg_isready* ]]; then',
    '  printf \'%s\\n\' "$$" > "$MOCK_DOCKER_CHILD_PID"',
    '  if [[ "${MOCK_WAIT_FOR_READY:-0}" == 1 ]]; then trap \'touch "$MOCK_READY_TERMINATED"; exit 0\' TERM; touch "$MOCK_READY_STARTED"; until [[ -e "$MOCK_RELEASE_READY" ]]; do sleep 0.02; done; fi',
    '  exit 0',
    'fi',
    'if [[ "$1" == exec && "$*" == *postgres* ]]; then echo version; exit 0; fi',
    'if [[ "$1 $2 $3" == "container ls -aq" ]]; then',
    '  if [[ "${MOCK_WAIT_FOR_LIST:-0}" == 1 ]]; then printf \'%s\\n\' "$$" > "$MOCK_DOCKER_CHILD_PID"; trap \'touch "$MOCK_LIST_TERMINATED"; exit 0\' TERM; touch "$MOCK_LIST_STARTED"; until [[ -e "$MOCK_RELEASE_LIST" ]]; do sleep 0.02; done; fi',
    '  invocation="" name_filter="" owner_filter="" mode_filter=""',
    '  while (($#)); do',
    '    if [[ "$1" == --filter && "$2" == name=* ]]; then name_filter="${2#name=^/}"; name_filter="${name_filter%\$}"; fi',
    '    if [[ "$1" == --filter && "$2" == label="$MOCK_OWNER_LABEL="* ]]; then owner_filter="${2#label=$MOCK_OWNER_LABEL=}"; fi',
    '    if [[ "$1" == --filter && "$2" == label="$MOCK_MODE_LABEL="* ]]; then mode_filter="${2#label=$MOCK_MODE_LABEL=}"; fi',
    '    if [[ "$1" == --filter && "$2" == label="$MOCK_INVOCATION_LABEL="* ]]; then',
    '      invocation="${2##*=}"',
    '    fi',
    '    shift',
    '  done',
    '  if [[ -n "$invocation" && -f "$MOCK_METADATA.pending" ]]; then',
    '    mv "$MOCK_METADATA.pending" "$MOCK_METADATA"',
    '    printf \'%s\\n\' fixture-container > "$MOCK_CREATED"',
    '    touch "$MOCK_LATE_PUBLICATION"',
    '    exit 0',
    '  fi',
    '  if [[ -f "$MOCK_CREATED" && -f "$MOCK_METADATA" ]]; then',
    '    metadata=()',
    '    while IFS= read -r line; do metadata[${#metadata[@]}]="$line"; done < "$MOCK_METADATA"',
    '    if [[ ( -z "$invocation" || ( -f "$MOCK_INVOCATION_VALUE" && "$invocation" == "$(cat "$MOCK_INVOCATION_VALUE")" ) ) &&',
    '          ( -z "$name_filter" || "$name_filter" == "${metadata[0]}" ) &&',
    '          ( -z "$owner_filter" || "$owner_filter" == "${metadata[1]}" ) &&',
    '          ( -z "$mode_filter" || "$mode_filter" == "${metadata[2]}" ) ]]; then',
    '    cat "$MOCK_CREATED"',
    '    fi',
    '  fi',
    '  exit 0',
    'fi',
    'if [[ "$1 $2" == "container rm" ]]; then',
    '  printf \'%s\\n\' "$$" > "$MOCK_DOCKER_CHILD_PID"',
    '  if [[ "${MOCK_WAIT_FOR_REMOVAL:-0}" == 1 && ! -e "$MOCK_REMOVE_TERMINATED" ]]; then trap \'touch "$MOCK_REMOVE_TERMINATED"; if [[ "${MOCK_IGNORE_REMOVE_TERM:-0}" != 1 ]]; then exit 0; fi\' TERM; touch "$MOCK_REMOVE_STARTED"; until [[ -e "$MOCK_RELEASE_REMOVE" ]]; do sleep 0.02; done; fi',
    '  rm -f "$MOCK_CREATED" "$MOCK_METADATA"; exit 0',
    'fi',
    'exit 0',
  ].join('\n')
  await writeFile(path.join(bin, 'docker'), dockerScript, { mode: 0o755 })
  const pnpmScript = [
    '#!/usr/bin/env bash',
    'set -eu',
    'touch "$MOCK_TEST_STARTED"',
    'printf \'%s\\n\' "$$" > "$MOCK_TEST_CHILD_PID"',
    'if [[ "${MOCK_SIGNAL_DURING_TEST_LAUNCH:-0}" == 1 ]]; then',
    '  trap \'touch "$MOCK_TEST_TERMINATED"; exit 0\' TERM',
    '  kill -TERM "$PPID"',
    '  while [[ ! -e "$MOCK_TEST_TERMINATED" ]]; do sleep 0.02; done',
    'fi',
    'if [[ "${MOCK_LINGERING_DESCENDANT:-0}" == 1 ]]; then',
    '  (',
    "    trap 'exit 0' TERM",
    '    attempts=0',
    '    until [[ -e "$MOCK_RELEASE_DESCENDANT" ]]; do',
    '      if (( attempts++ >= 400 )); then exit 2; fi',
    '      sleep 0.025',
    '    done',
    '    touch "$MOCK_DESCENDANT_DONE"',
    '  ) &',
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
    MOCK_METADATA: fixture.metadata,
    MOCK_CREATE_STARTED: fixture.createStarted,
    MOCK_RELEASE_CREATE: fixture.releaseCreate,
    MOCK_CREATE_TERMINATED: fixture.createTerminated,
    MOCK_START_STARTED: fixture.startStarted,
    MOCK_START_TERMINATED: fixture.startTerminated,
    MOCK_READY_STARTED: fixture.readyStarted,
    MOCK_READY_TERMINATED: fixture.readyTerminated,
    MOCK_REMOVE_STARTED: fixture.removeStarted,
    MOCK_REMOVE_TERMINATED: fixture.removeTerminated,
    MOCK_RELEASE_START: fixture.releaseStart,
    MOCK_RELEASE_READY: fixture.releaseReady,
    MOCK_RELEASE_REMOVE: fixture.releaseRemove,
    MOCK_RELEASE_LAUNCH: fixture.releaseLaunch,
    MOCK_START_SIGNAL_SENT: fixture.startSignalSent,
    MOCK_PULL_STARTED: fixture.pullStarted,
    MOCK_PULL_TERMINATED: fixture.pullTerminated,
    MOCK_RELEASE_PULL: fixture.releasePull,
    MOCK_LIST_STARTED: fixture.listStarted,
    MOCK_LIST_TERMINATED: fixture.listTerminated,
    MOCK_RELEASE_LIST: fixture.releaseList,
    MOCK_INVOCATION_LABEL: 'io.kevinjohn.confirm-action-password.invocation',
    MOCK_OWNER_LABEL: 'io.kevinjohn.confirm-action-password.test-root',
    MOCK_MODE_LABEL: 'io.kevinjohn.confirm-action-password.mode',
    MOCK_INVOCATION_VALUE: path.join(directory, 'invocation-value'),
    MOCK_TEST_STARTED: fixture.testStarted,
    MOCK_TEST_TERMINATED: fixture.testTerminated,
    MOCK_TEST_CHILD_PID: fixture.testChildPid,
    MOCK_CHILD_PID: fixture.childPid,
    MOCK_DOCKER_CHILD_PID: fixture.dockerChildPid,
    MOCK_RELEASE_DESCENDANT: fixture.releaseDescendant,
    MOCK_DESCENDANT_DONE: fixture.descendantDone,
    MOCK_LATE_PUBLICATION: fixture.latePublication,
    MOCK_IMAGE_PRESENT: options.missingImage ? '0' : '1',
    MOCK_WAIT_FOR_PULL: options.waitForPull ? '1' : '0',
    MOCK_PARTIAL_CREATE_BEFORE_WAIT: options.partialCreateBeforeWait ? '1' : '0',
    MOCK_DELAYED_CREATE_PUBLICATION: options.delayedCreatePublication ? '1' : '0',
    MOCK_DOCKER_UNAVAILABLE: options.daemonUnavailable ? '1' : '0',
    MOCK_GROUP_PROBE: fixture.groupProbe,
    MOCK_GROUP_REPROBE: fixture.groupReprobe,
    MOCK_GROUP_SIGNAL: fixture.groupSignal,
    MOCK_GROUP_UNEXPECTED: path.join(directory, 'group-unexpected'),
    MOCK_WAIT_FOR_CREATE: options.waitForCreate ? '1' : '0',
    MOCK_WAIT_FOR_START: options.waitForStart ? '1' : '0',
    MOCK_WAIT_FOR_READY: options.waitForReady ? '1' : '0',
    MOCK_WAIT_FOR_REMOVAL: options.waitForRemoval ? '1' : '0',
    MOCK_WAIT_FOR_LIST: options.waitForList ? '1' : '0',
    MOCK_IGNORE_REMOVE_TERM: options.ignoreRemoveTerm ? '1' : '0',
    MOCK_SIGNAL_DURING_START_LAUNCH: options.signalDuringStartLaunch ? '1' : '0',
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
    if [[ -f "$MOCK_TEST_CHILD_PID" && "\${3:-}" == "-$(cat "$MOCK_TEST_CHILD_PID")" ]]; then
      if [[ ! -e "$MOCK_GROUP_PROBE" ]]; then touch "$MOCK_GROUP_PROBE"; return 1; fi
      touch "$MOCK_GROUP_REPROBE"
      return 0
    fi
    builtin kill "$@"
    return $?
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
  if (options.expireCreateDeadline) {
    const bashEnv = path.join(directory, 'bash-env')
    await writeFile(
      bashEnv,
      'sleep() { if [[ -e "$MOCK_CREATE_STARTED" ]]; then SECONDS=$((SECONDS + 60)); fi; command sleep "$@"; }\n'
    )
    fixture.env.BASH_ENV = bashEnv
  }
  return fixture
}

async function start(
  fixture: Fixture,
  mode: 'start' | 'stop' | 'test' | 'consumer-start' | 'consumer-stop' = 'test'
) {
  fixture.childClosed = false
  const args = mode.startsWith('consumer-') ? ['consumer', mode.slice('consumer-'.length)] : [mode]
  const child = spawn('bash', [runnerPath, ...args], {
    cwd: repoRoot,
    detached: true,
    env: fixture.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  fixture.child = child
  child.once('close', () => (fixture.childClosed = true))
  const output = await captureChildOutput(child)
  fixture.completion = output.closed
  return { child, output }
}

async function run(
  fixture: Fixture,
  mode: 'start' | 'stop' | 'test' | 'consumer-start' | 'consumer-stop' = 'test'
) {
  const { child, output } = await start(fixture, mode)
  return collectExit(child, output)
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

test('bounds invocation cleanup when its Docker lookup is held', async ({ cleanup, assert }) => {
  const fixture = await makeFixture(cleanup, { failCreate: true, waitForList: true })
  const { child, output } = await start(fixture)
  const resultPromise = collectExit(child, output)
  await waitForFile(fixture.listStarted)
  const dockerPidContents = await readFile(fixture.dockerChildPid, 'utf8')
  const dockerPid = Number(dockerPidContents.trim())
  const result = await resultPromise
  const log = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 23, result.text)
  assert.isFalse(await isAlive(dockerPid))
  assert.match(result.text, /Cleanup failed for PostgreSQL invocation/)
  assert.match(log, /container ls -aq .*label=io\.kevinjohn\.confirm-action-password\.invocation=/)
  assert.notMatch(log, /container start/)
}).timeout(10_000)

test('cancels a missing-image pull and leaves no owned child or container', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, { missingImage: true, waitForPull: true })
  const { child, output } = await start(fixture)
  await waitForFile(fixture.pullStarted)
  if (process.env.MOCK_CANCEL_SUITE_MARKER) {
    const dockerPidContents = await readFile(fixture.dockerChildPid, 'utf8')
    const dockerPid = Number(dockerPidContents.trim())
    const marker = process.env.MOCK_CANCEL_SUITE_MARKER
    const temporaryMarker = `${marker}.tmp`
    await writeFile(temporaryMarker, JSON.stringify({ directory: fixture.directory, dockerPid }))
    await rename(temporaryMarker, marker)
    await new Promise<void>(() => {})
  }
  const dockerPidContents = await readFile(fixture.dockerChildPid, 'utf8')
  const dockerPid = Number(dockerPidContents.trim())
  process.kill(-child.pid!, 'SIGTERM')
  await waitForFile(fixture.pullTerminated)
  const result = await collectExit(child, output)
  const dockerLog = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 143, result.text)
  assert.isFalse(await isAlive(dockerPid))
  assert.notMatch(result.text, /Cleanup failed|Usage:/)
  assert.match(dockerLog, /image inspect postgres:16/)
  assert.match(dockerLog, /image pull postgres:16/)
  assert.notMatch(dockerLog, /container create/)
  assert.match(
    dockerLog,
    /container ls -aq .*label=io\.kevinjohn\.confirm-action-password\.invocation=/
  )
  await assert.rejects(() => readFile(fixture.created), /ENOENT/)
  await assert.rejects(() => readFile(fixture.releasePull), /ENOENT/)
}).timeout(10_000)

test('runs invocation cleanup after interrupting a gated Docker inspect', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, { signalDuringStartLaunch: true })
  const { child, output } = await start(fixture)
  await waitForFile(fixture.startSignalSent)
  process.kill(-child.pid!, 'SIGTERM')
  await waitForFile(fixture.startTerminated)
  const result = await collectExit(child, output)
  const log = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 143, result.text)
  assert.match(log, /image inspect postgres:16/)
  assert.match(log, /container ls -aq .*label=io\.kevinjohn\.confirm-action-password\.invocation=/)
  assert.notMatch(log, /container create/)
  assert.notMatch(result.text, /Cleanup failed|Usage:/)
}).timeout(10_000)

for (const phase of ['start', 'readiness'] as const) {
  test(`cancels a blocked Docker ${phase} call and removes its container`, async ({
    cleanup,
    assert,
  }) => {
    const fixture = await makeFixture(cleanup, {
      waitForStart: phase === 'start',
      waitForReady: phase === 'readiness',
    })

    const { child, output } = await start(fixture)
    const started = phase === 'start' ? fixture.startStarted : fixture.readyStarted
    const terminated = phase === 'start' ? fixture.startTerminated : fixture.readyTerminated
    await waitForFile(started)
    const dockerPidContents = await readFile(fixture.dockerChildPid, 'utf8')
    const dockerPid = Number(dockerPidContents.trim())
    process.kill(-child.pid!, 'SIGTERM')
    await waitForFile(terminated)
    const result = await collectExit(child, output)
    const log = await readFile(fixture.dockerLog, 'utf8')
    assert.equal(result.code, 143, result.text)
    assert.equal(await isAlive(dockerPid), false)
    assert.match(log, /container rm -fv fixture-container/)
    await assert.rejects(() => readFile(fixture.created), /ENOENT/)
  }).timeout(10_000)
}

test('reports Docker daemon and invocation cleanup failures during image pull', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, { missingImage: true, daemonUnavailable: true })
  const result = await run(fixture)
  const dockerLog = await readFile(fixture.dockerLog, 'utf8')
  const dockerPidContents = await readFile(fixture.dockerChildPid, 'utf8')
  const dockerPid = Number(dockerPidContents.trim())
  assert.equal(result.code, 19, result.text)
  assert.match(result.text, /Cannot connect to the Docker daemon/)
  assert.match(result.text, /Cleanup failed for PostgreSQL invocation/)
  assert.isFalse(await isAlive(dockerPid))
  assert.match(dockerLog, /image pull postgres:16/)
  assert.notMatch(dockerLog, /container create/)
}).timeout(10_000)

test('cancels a blocked create and removes its partial container by invocation label', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, {
    waitForCreate: true,
    partialCreateBeforeWait: true,
  })
  const { child, output } = await start(fixture)
  await waitForFile(fixture.createStarted)
  const dockerPidContents = await readFile(fixture.dockerChildPid, 'utf8')
  const dockerPid = Number(dockerPidContents.trim())
  assert.equal(await readFile(fixture.created, 'utf8'), 'fixture-container\n')
  process.kill(-child.pid!, 'SIGTERM')
  await waitForFile(fixture.createTerminated)
  const result = await collectExit(child, output)
  const dockerLog = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 143, result.text)
  assert.isFalse(await isAlive(dockerPid))
  assert.notMatch(result.text, /Cleanup failed|Usage:/)
  assert.match(
    dockerLog,
    /container ls -aq .*label=io\.kevinjohn\.confirm-action-password\.invocation=/
  )
  assert.match(dockerLog, /container rm -fv fixture-container/)
  assert.notMatch(dockerLog, /container start/)
  await assert.rejects(() => readFile(fixture.created), /ENOENT/)
  await assert.rejects(() => readFile(fixture.releaseCreate), /ENOENT/)
}).timeout(10_000)

test('reconciles a container published after the first empty cleanup lookup', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, {
    waitForCreate: true,
    delayedCreatePublication: true,
  })
  const { child, output } = await start(fixture)
  await waitForFile(fixture.createStarted)
  process.kill(-child.pid!, 'SIGTERM')
  const result = await collectExit(child, output)
  const log = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 143, result.text)
  assert.equal(await readFile(fixture.latePublication, 'utf8'), '')
  assert.isAtLeast(log.split('container ls -aq').length - 1, 2)
  assert.match(log, /container rm -fv fixture-container/)
  assert.notMatch(result.text, /Cleanup failed|Usage:/)
  await assert.rejects(() => readFile(fixture.created), /ENOENT/)
}).timeout(10_000)

test('bounds a blocked Docker removal and preserves the cancellation result', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, {
    waitForStart: true,
    waitForRemoval: true,
    ignoreRemoveTerm: true,
  })
  const { child, output } = await start(fixture)
  await waitForFile(fixture.startStarted)
  process.kill(-child.pid!, 'SIGTERM')
  await waitForFile(fixture.removeStarted)
  const dockerPidContents = await readFile(fixture.dockerChildPid, 'utf8')
  const dockerPid = Number(dockerPidContents.trim())
  const startedAt = Date.now()
  const result = await collectExit(child, output)
  const elapsed = Date.now() - startedAt
  const log = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 143, result.text)
  assert.isBelow(elapsed, 25_000)
  assert.isFalse(await isAlive(dockerPid))
  assert.match(log, /container rm -fv fixture-container/)
  await assert.rejects(() => readFile(fixture.created), /ENOENT/)
}).timeout(30_000)

test('bounds a stalled container create and cleans up its child and partial container', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, {
    waitForCreate: true,
    partialCreateBeforeWait: true,
    expireCreateDeadline: true,
  })
  const { child, output } = await start(fixture)
  const resultPromise = collectExit(child, output)
  await waitForFile(fixture.createStarted)
  const dockerPidContents = await readFile(fixture.dockerChildPid, 'utf8')
  const dockerPid = Number(dockerPidContents.trim())
  const result = await resultPromise
  const dockerLog = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 124, result.text)
  assert.match(result.text, /Docker container create timed out after 60s/)
  assert.isFalse(await isAlive(dockerPid))
  assert.match(dockerLog, /container rm -fv fixture-container/)
  assert.notMatch(dockerLog, /container start/)
  assert.notMatch(result.text, /Cleanup failed|Usage:/)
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
  assert.match(dockerLog, /container create --pull=never /)
  assert.notMatch(dockerLog, /container rm -fv/)
  assert.equal(await readFile(fixture.created, 'utf8'), 'fixture-container\n')
}).timeout(10_000)

test('stops only a manually started container owned by the exact name and worktree', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup)
  const started = await run(fixture, 'start')
  assert.equal(started.code, 0, started.text)
  const stopped = await run(fixture, 'stop')
  const log = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(stopped.code, 0, stopped.text)
  assert.match(log, /label=io\.kevinjohn\.confirm-action-password\.mode=start/)
  assert.match(log, /container rm -fv fixture-container/)
  await assert.rejects(() => readFile(fixture.created), /ENOENT/)

  for (const metadata of [
    'confirm-action-pg-script-fixture\n/other/worktree\nstart\n',
    `foreign-name\n${repoRoot}\nstart\n`,
    `confirm-action-pg-script-fixture\n${repoRoot}\ntest\n`,
  ]) {
    await writeFile(fixture.created, 'fixture-container\n')
    await writeFile(fixture.metadata, metadata)
    await writeFile(fixture.dockerLog, '')
    const result = await run(fixture, 'stop')
    const stopLog = await readFile(fixture.dockerLog, 'utf8')
    assert.equal(result.code, 0, result.text)
    assert.notMatch(stopLog, /container rm -fv/)
    assert.equal(await readFile(fixture.created, 'utf8'), 'fixture-container\n')
  }
}).timeout(15_000)

test('interrupts a held manual-stop lookup and retires the owned Docker process', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, { waitForList: true })
  const started = await run(fixture, 'start')
  assert.equal(started.code, 0, started.text)
  const { child, output } = await start(fixture, 'stop')
  await waitForFile(fixture.listStarted)
  const dockerPidContents = await readFile(fixture.dockerChildPid, 'utf8')
  const dockerPid = Number(dockerPidContents.trim())
  child.kill('SIGTERM')
  const result = await collectExit(child, output)
  const log = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 143, result.text)
  assert.isFalse(await isAlive(dockerPid))
  assert.match(log, /container ls -aq .*label=io\.kevinjohn\.confirm-action-password\.mode=start/)
  assert.notMatch(log, /container rm -fv/)
  await readFile(fixture.listTerminated)
}).timeout(10_000)

test('interrupts a stalled manual stop and bounds its process cleanup', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup, {
    waitForRemoval: true,
    ignoreRemoveTerm: true,
  })
  const started = await run(fixture, 'start')
  assert.equal(started.code, 0, started.text)
  fixture.env.DB_PORT = 'not-a-port'
  const { child, output } = await start(fixture, 'stop')
  await waitForFile(fixture.removeStarted)
  const dockerPidContents = await readFile(fixture.dockerChildPid, 'utf8')
  const dockerPid = Number(dockerPidContents.trim())
  process.kill(-child.pid!, 'SIGTERM')
  const startedAt = Date.now()
  const result = await collectExit(child, output)
  const elapsed = Date.now() - startedAt
  const log = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(result.code, 143, result.text)
  assert.isBelow(elapsed, 25_000)
  assert.isFalse(await isAlive(dockerPid))
  assert.match(log, /container rm -fv fixture-container/)
}).timeout(30_000)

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
  const childPidContents = await readFile(fixture.childPid, 'utf8')
  const pid = Number(childPidContents)
  assert.match(childPidContents, /^[1-9]\d*\n$/)
  assert.isFalse(await isAlive(pid))
  await assert.rejects(() => readFile(fixture.descendantDone), /ENOENT/)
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

test('ordinary PostgreSQL commands generate their own invocation ID', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup)
  fixture.env.PG_INVOCATION_ID = 'inherited-consumer-id'
  const started = await run(fixture, 'start')
  const log = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(started.code, 0, started.text)
  assert.match(log, /--label io\.kevinjohn\.confirm-action-password\.invocation=\d+-\d+-\d+/)
  assert.notInclude(log, 'inherited-consumer-id')
  const stopped = await run(fixture, 'stop')
  assert.equal(stopped.code, 0, stopped.text)
})

test('consumer cleanup selects only its invocation owned PostgreSQL container', async ({
  cleanup,
  assert,
}) => {
  const fixture = await makeFixture(cleanup)
  fixture.env.PG_INVOCATION_ID = 'winning-invocation'
  const started = await run(fixture, 'consumer-start')
  const startedLog = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(started.code, 0, started.text)
  assert.match(
    startedLog,
    /--label io\.kevinjohn\.confirm-action-password\.invocation=winning-invocation/
  )
  assert.ok(await readFile(fixture.created, 'utf8'))

  const manualStop = await run(fixture, 'stop')
  assert.equal(manualStop.code, 0, manualStop.text)
  assert.ok(await readFile(fixture.created, 'utf8'), 'manual stop removed a consumer container')

  fixture.env.PG_INVOCATION_ID = 'losing-invocation'
  const loser = await run(fixture, 'consumer-stop')
  const afterLoser = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(loser.code, 0, loser.text)
  assert.match(
    afterLoser,
    /label=io\.kevinjohn\.confirm-action-password\.invocation=losing-invocation/
  )
  assert.notMatch(afterLoser, /container rm -fv/)
  assert.ok(await readFile(fixture.created, 'utf8'), 'loser removed the winner container')

  fixture.env.PG_INVOCATION_ID = 'winning-invocation'
  const winner = await run(fixture, 'consumer-stop')
  const afterWinner = await readFile(fixture.dockerLog, 'utf8')
  assert.equal(winner.code, 0, winner.text)
  assert.match(afterWinner, /container rm -fv fixture-container/)
  await assert.rejects(() => readFile(fixture.created, 'utf8'), /ENOENT/)
})
