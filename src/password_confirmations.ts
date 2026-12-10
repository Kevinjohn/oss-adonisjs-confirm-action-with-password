/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { createHash, randomBytes } from 'node:crypto'
import { RuntimeException } from '@adonisjs/core/exceptions'
import type { Database } from '@adonisjs/lucid/database'
import type { DatabaseQueryBuilderContract } from '@adonisjs/lucid/types/querybuilder'
import { errors as limiterErrors } from '@adonisjs/limiter'
import type { Limiter } from '@adonisjs/limiter'
import type { CurrentAccountInput, UserId } from '@kevinjohn/adonisjs-account-kit/types'
import { buildConfirmationBinding } from './intent_hash.ts'
import {
  E_PASSWORD_CONFIRMATION_DENIED,
  E_PASSWORD_CONFIRMATION_FORBIDDEN,
  E_PASSWORD_CONFIRMATION_INVALID_REQUEST,
  E_PASSWORD_CONFIRMATION_REQUIRED,
  E_PASSWORD_CONFIRMATION_STALE,
  E_PASSWORD_CONFIRMATION_THROTTLED,
  E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED,
} from './errors.ts'
import type {
  AuthorizeConfirmation,
  IssuedConfirmation,
  KitContext,
  ConfirmationRequest,
  ConfirmPasswordRequest,
  ConfirmationThrottle,
  ResolvedPasswordConfirmationsConfig,
  ConsumeRequest,
  PasswordConfirmationsDependencies,
} from './types.ts'

type ThrottleKeys = { attemptKey: string; failureKey: string; blockKey: string }

type Throttle =
  { state: 'disabled' } | { state: 'enabled'; limiter: Limiter; config: ConfirmationThrottle }

type OpenThrottleReservation = {
  state: 'open'
  keys: ThrottleKeys
  refundableUntil: number
  throttle: Extract<Throttle, { state: 'enabled' }>
}

type ThrottleReservation = { state: 'disabled' } | OpenThrottleReservation

type ThrottleAdmission =
  | ThrottleReservation
  | { state: 'burst_saturated'; retryAfterSeconds: number }
  | { state: 'blocked'; retryAfterSeconds: number }

type ConfirmationRows = { state: 'spendable'; now: number } | { state: 'prunable'; now: number }

type Issuance =
  | { state: 'stale' }
  | { state: 'issuable'; verifiedAt: number; issuedAt: number; expiresAt: number }

function snapshotCurrentAccount(input: CurrentAccountInput): CurrentAccountInput {
  return {
    userId: input.userId,
    revision: input.revision,
    tokenId: input.tokenId,
    sessionHandle: input.sessionHandle,
  }
}

function extractAffectedRowCount(result: unknown) {
  return Array.isArray(result) ? Number(result[0]) : Number(result)
}

function generateConfirmationId() {
  const hex = randomBytes(16).toString('hex')
  // Preserve the released layout without reserving any version or variant bits.
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}

/**
 * Ask for the password again before a sensitive operation, built on Account Kit's public
 * `authentication.withCurrent`. Issuance reads and writes under the account lock in two Kit
 * transactions; password verification and limiter storage occur outside them. Spending requires
 * the active Kit transaction and rolls back with the protected write. Pruning uses the database
 * directly, independently of the account lock.
 *
 * Every process judges issuance, spend and prune by its own clock, so keep the clocks of all
 * processes that share the confirmations table synchronised. A process behind the issuer refuses
 * the confirmation with `E_PASSWORD_CONFIRMATION_REQUIRED` until it catches up, and accepts it up
 * to the skew past its deadline. A pruner ahead of the others removes rows up to the skew early.
 *
 * @example
 * ```ts
 * import { PasswordConfirmations } from '@kevinjohn/adonisjs-confirm-action-with-password'
 *
 * const confirmations = new PasswordConfirmations(dependencies)
 * const confirmationWindowMs = confirmations.windowMs
 * ```
 */
export class PasswordConfirmations {
  readonly #accountKit: PasswordConfirmationsDependencies['kit']
  readonly #db: Database
  readonly #config: ResolvedPasswordConfirmationsConfig
  readonly #authorize?: AuthorizeConfirmation
  readonly #verifyPassword: PasswordConfirmationsDependencies['verifyPassword']
  readonly #readNow: () => number
  readonly #throttle: Throttle
  readonly #throttleTransitions = new Map<string, Promise<void>>()
  readonly #pendingRefunds = new Map<string, Set<OpenThrottleReservation>>()

  constructor(dependencies: PasswordConfirmationsDependencies) {
    const { authorization, authorize } = dependencies.config
    if (authorization === 'password-only' && authorize !== undefined) {
      throw new RuntimeException(
        "Invalid config/password_confirmations.ts: authorize cannot be set with authorization: 'password-only'"
      )
    }
    if (authorization !== 'password-only' && typeof authorize !== 'function') {
      throw new RuntimeException(
        "Invalid config/password_confirmations.ts: register or configure authorize, or explicitly set authorization: 'password-only'"
      )
    }

    this.#accountKit = dependencies.kit
    this.#db = dependencies.db
    this.#config = dependencies.config
    if (
      Buffer.byteLength(this.#config.table, 'utf8') > 63 &&
      this.#db.connection().dialect.name === 'postgres'
    ) {
      throw new E_PASSWORD_CONFIRMATION_INVALID_REQUEST(
        'table must be at most 63 bytes on PostgreSQL'
      )
    }
    this.#authorize = authorize
    this.#verifyPassword = dependencies.config.verifyPassword ?? dependencies.verifyPassword
    this.#readNow = dependencies.now ?? Date.now
    const throttle = dependencies.config.throttle
    if (!throttle) {
      this.#throttle = { state: 'disabled' }
      return
    }
    if (!dependencies.limiter) {
      throw new RuntimeException(
        'Invalid config/password_confirmations.ts: throttle needs @adonisjs/limiter; register its provider or set throttle: false'
      )
    }
    // Only completed wrong passwords arm a block. Limiter's automatic block would also arm it
    // when an in-flight check fills the budget, and could extend it on retries.
    this.#throttle = {
      state: 'enabled',
      limiter: dependencies.limiter.use({
        requests: throttle.requests,
        duration: throttle.duration,
      }),
      config: throttle,
    }
  }

  /**
   * How long a confirmation stays spendable after the password check, in milliseconds.
   *
   * @example
   * ```ts
   * const windowSeconds = passwordConfirmations.windowMs / 1000
   * ```
   */
  get windowMs() {
    return this.#config.windowMs
  }

  async #assertConfirmationAllowed(context: KitContext, request: Readonly<ConfirmationRequest>) {
    if (this.#authorize && (await this.#authorize(context, request)) !== true) {
      throw new E_PASSWORD_CONFIRMATION_FORBIDDEN()
    }
  }

  /**
   * Three fixed-width keys per account, so a long string id cannot outgrow the limiter store's key
   * column. `attemptKey` counts reservations (checks in flight plus wrong passwords) and caps the
   * hashes a burst can run; `failureKey` counts completed wrong passwords only; `blockKey` is the block
   * they arm. A refund touches `attemptKey` alone, so it can neither erase a failure nor open a block.
   */
  #buildThrottleKeys(userId: UserId): ThrottleKeys {
    const userIdHash = createHash('sha256').update(String(userId)).digest('hex')
    const attemptKey = `password_confirmations:${userIdHash}`
    return { attemptKey, failureKey: `${attemptKey}:failed`, blockKey: `${attemptKey}:blocked` }
  }

  /**
   * Serialise the short limiter transitions for this account on this service. The limiter API
   * updates one key at a time, so separate processes can still interleave store operations.
   */
  async #withThrottleTransition<T>(keys: ThrottleKeys, transition: () => Promise<T>): Promise<T> {
    const key = keys.attemptKey
    const preceding = this.#throttleTransitions.get(key)
    const settled = Promise.withResolvers<void>()
    this.#throttleTransitions.set(key, settled.promise)
    await preceding
    try {
      return await transition()
    } finally {
      settled.resolve()
      if (this.#throttleTransitions.get(key) === settled.promise) {
        this.#throttleTransitions.delete(key)
      }
    }
  }

  async #readBlock(limiter: Limiter, keys: ThrottleKeys) {
    const block = await limiter.get(keys.blockKey)
    return block && block.consumed > 0 ? block : null
  }

  async #reserveAttempt(userId: UserId): Promise<ThrottleAdmission> {
    const throttle = this.#throttle
    if (throttle.state === 'disabled') return throttle

    const keys = this.#buildThrottleKeys(userId)
    const { limiter } = throttle
    return this.#withThrottleTransition(keys, async () => {
      const block = await this.#readBlock(limiter, keys)
      if (block) return { state: 'blocked', retryAfterSeconds: block.availableIn }

      const checkedAt = performance.now()
      const budget = await limiter.get(keys.attemptKey)
      if (budget && budget.remaining === 0) {
        return { state: 'burst_saturated', retryAfterSeconds: budget.availableIn }
      }

      // Available time is rounded up to seconds. If the bucket already existed, refund only
      // before its earliest possible expiry. A new bucket began after the initial read started.
      const refundDeadline = (availableIn: number) =>
        checkedAt + (budget ? availableIn - 1 : availableIn) * 1000

      // Consume is still the atomic admission check if a different process filled the budget
      // between the read and the write.
      let refundableUntil: number
      try {
        const attempt = await limiter.consume(keys.attemptKey)
        refundableUntil = refundDeadline(attempt.availableIn)
      } catch (error) {
        if (!(error instanceof limiterErrors.E_TOO_MANY_REQUESTS)) throw error
        if (error.response.consumed > error.response.limit) {
          await this.#refundCounter(limiter, keys, refundDeadline(error.response.availableIn))
        }
        const currentBlock = await this.#readBlock(limiter, keys)
        if (currentBlock) return { state: 'blocked', retryAfterSeconds: currentBlock.availableIn }
        return { state: 'burst_saturated', retryAfterSeconds: error.response.availableIn }
      }

      const currentBlock = await this.#readBlock(limiter, keys)
      if (currentBlock) {
        await this.#refundCounter(limiter, keys, refundableUntil)
        return { state: 'blocked', retryAfterSeconds: currentBlock.availableIn }
      }
      const reservation: OpenThrottleReservation = {
        state: 'open',
        keys,
        refundableUntil,
        throttle,
      }
      const pending = this.#pendingRefunds.get(keys.attemptKey) ?? new Set()
      pending.add(reservation)
      this.#pendingRefunds.set(keys.attemptKey, pending)
      return reservation
    })
  }

  async #refundCounter(limiter: Limiter, keys: ThrottleKeys, refundableUntil: number) {
    // Decrement on a missing key creates a zero counter with a fresh duration. Also avoid
    // refunding into a later window when the original reservation has already expired.
    if (performance.now() >= refundableUntil) return

    const counter = await limiter.get(keys.attemptKey)
    if (counter && counter.consumed > 0 && performance.now() < refundableUntil) {
      await limiter.decrement(keys.attemptKey)
    }
  }

  #forgetRefund(reservation: ThrottleReservation) {
    if (reservation.state === 'disabled') return
    const key = reservation.keys.attemptKey
    const pending = this.#pendingRefunds.get(key)
    if (pending?.delete(reservation) && pending.size === 0) this.#pendingRefunds.delete(key)
  }

  async #refundAttempt(reservation: ThrottleReservation) {
    if (reservation.state === 'disabled') return
    const {
      keys,
      refundableUntil,
      throttle: { limiter },
    } = reservation
    await this.#withThrottleTransition(keys, async () => {
      if (!this.#pendingRefunds.get(keys.attemptKey)?.has(reservation)) return
      if (await this.#readBlock(limiter, keys)) return
      await this.#refundCounter(limiter, keys, refundableUntil)
    })
  }

  async #clearAttemptCounter(limiter: Limiter, keys: ThrottleKeys) {
    // Drop outstanding refund claims before clearing the counter. A deletion can fail after
    // changing the store, and a late refund must leave any new counter untouched.
    this.#pendingRefunds.delete(keys.attemptKey)
    await limiter.delete(keys.attemptKey)
  }

  async #recordPasswordFailure(reservation: ThrottleReservation) {
    if (reservation.state === 'disabled') return
    const {
      keys,
      throttle: { limiter, config },
    } = reservation
    await this.#withThrottleTransition(keys, async () => {
      if (await this.#readBlock(limiter, keys)) return
      const failures = await limiter.increment(keys.failureKey)
      if (failures.consumed < config.requests || (await this.#readBlock(limiter, keys))) return

      await limiter.set(keys.blockKey, 1, config.blockDuration)
      // A block shorter than the counting window must end on its own deadline. The limiter writes
      // one key at a time. If the attempt deletion fails, its saturated counter refuses a correct
      // password until the counting window ends, after a shorter block lifts. If the failure
      // deletion fails, the next wrong password in the window arms the block again. If the block
      // write above fails, the counters refuse until the window ends and the longer block is lost.
      await this.#clearAttemptCounter(limiter, keys)
      await limiter.delete(keys.failureKey)
    })
  }

  async #resetThrottle(reservation: ThrottleReservation) {
    if (reservation.state === 'disabled') return
    const {
      keys,
      throttle: { limiter },
    } = reservation
    await this.#withThrottleTransition(keys, async () => {
      // If either counter cannot be cleared, leave the block in place. No later deletion has
      // been started, so an errored reset cannot still be writing when the next transition runs.
      await this.#clearAttemptCounter(limiter, keys)
      await limiter.delete(keys.failureKey)
      await limiter.delete(keys.blockKey)
    })
  }

  #transitionIssuance(verifiedAt: number): Issuance {
    const issuedAt = Math.max(verifiedAt, this.#readNow())
    const expiresAt = verifiedAt + this.#config.windowMs
    if (issuedAt >= expiresAt) return { state: 'stale' }
    return { state: 'issuable', verifiedAt, issuedAt, expiresAt }
  }

  #constrainConfirmationRows(query: DatabaseQueryBuilderContract, rows: ConfirmationRows) {
    const { now } = rows
    const cutoff = now - this.#config.windowMs
    const withinWindow = (nested: DatabaseQueryBuilderContract) => {
      nested
        .whereNull('consumed_at')
        .where('expires_at', '>', now)
        .where('verified_at', '>', cutoff)
    }
    return rows.state === 'prunable' ? query.whereNot(withinWindow) : query.where(withinWindow)
  }

  #requireSignInId(context: KitContext) {
    if (context.signInId === undefined)
      throw new E_PASSWORD_CONFIRMATION_SESSION_REGISTRY_REQUIRED()
    return context.signInId
  }

  async #readPasswordHash({ account, trx }: KitContext) {
    if (this.#config.readPasswordHash) return this.#config.readPasswordHash(account.id, trx)
    const { usersTable } = this.#config
    const row = await trx
      .from(usersTable)
      .select('email', 'password')
      .where('id', account.id)
      .first()
    // The Kit reports a password, so a missing row, another address or no stored hash means the
    // config names a table the Kit does not read. Counting that as a wrong password would block the
    // owner, or check another account's hash.
    if (row?.email !== account.email || typeof row?.password !== 'string') {
      throw new RuntimeException(
        `Invalid config/password_confirmations.ts: usersTable '${usersTable}' does not hold this Account Kit account; set usersTable to Account Kit's users table or supply readPasswordHash`
      )
    }
    return row.password
  }

  /**
   * Checks the current password and issues a confirmation bound to this sign-in, the account's credential
   * revision, and the exact request. Stage 1 snapshots the hash under the Kit lock; the slow hash
   * runs outside any transaction; stage 2 re-runs `withCurrent` with the same `input`, so the Kit
   * re-checks the sign-in and credential revision, and issues only while the window holds.
   *
   * A successful commit resets the throttle. A limiter storage error during reset propagates
   * even though the confirmation row has already been issued.
   *
   * @throws {AggregateError} The password verifier threw and refunding the reserved attempt also
   * failed, or passed on from Account Kit when the work of either Kit transaction and its cleanup
   * both failed.
   * @throws {RuntimeException} With the default hash reader, `usersTable` has no row with the
   * account's ID and email and a stored hash. Nothing is charged to the throttle.
   * @example
   * ```ts
   * const { confirmationId, expiresAt } = await passwordConfirmations.confirmPassword(input, {
   *   operation: 'transfer-ownership',
   *   scope: companyId,
   *   intent: { toUserId },
   *   password,
   * })
   * ```
   */
  async confirmPassword(
    input: CurrentAccountInput,
    request: ConfirmPasswordRequest
  ): Promise<IssuedConfirmation> {
    // The Kit reads these fields on every call. A host that refreshes its credential object in
    // place must not move stage two onto another sign-in than the one whose hash was checked.
    const current = snapshotCurrentAccount(input)
    const { operation, scope, intent } = request
    this.#assertPostgresText(operation, 'operation')
    this.#assertPostgresText(scope, 'scope')
    const binding = buildConfirmationBinding({ operation, scope, intent })
    const password = request.password
    const issuanceSnapshot = await this.#accountKit.authentication.withCurrent(
      current,
      async (context) => {
        const signInId = this.#requireSignInId(context)
        await this.#assertConfirmationAllowed(context, binding.request)
        return {
          userId: context.account.id,
          signInId,
          // An account the Kit reports as passwordless cannot confirm with one, whatever is stored:
          // Account Kit's sign-in refuses it too. A null hash from a custom `readPasswordHash` is
          // a wrong password and counts as one.
          hash: context.account.hasPassword ? await this.#readPasswordHash(context) : null,
        }
      }
    )
    // Reserve an attempt atomically before the hash, so a parallel burst cannot run more hashes than
    // the budget (penalize checks then increments, which a burst races through).
    const reservation = await this.#reserveAttempt(issuanceSnapshot.userId)
    if (reservation.state === 'blocked' || reservation.state === 'burst_saturated') {
      throw new E_PASSWORD_CONFIRMATION_THROTTLED(reservation.retryAfterSeconds)
    }
    let isPasswordCorrect: boolean
    try {
      isPasswordCorrect =
        typeof password === 'string' &&
        issuanceSnapshot.hash !== null &&
        (await this.#verifyPassword(issuanceSnapshot.hash, password))
    } catch (error) {
      // An infrastructure fault is not a wrong guess: give the attempt back. If the refund fails
      // too, report both; whether the attempt is still charged is then unknown.
      try {
        await this.#refundAttempt(reservation)
      } catch (refundError) {
        throw new AggregateError(
          [error, refundError],
          'Password verification failed and its throttle attempt could not be refunded',
          { cause: error }
        )
      }
      throw error
    } finally {
      this.#forgetRefund(reservation)
    }
    if (!isPasswordCorrect) {
      await this.#recordPasswordFailure(reservation)
      throw new E_PASSWORD_CONFIRMATION_DENIED()
    }
    const verifiedAt = this.#readNow()

    const issued = await this.#accountKit.authentication.withCurrent(current, async (context) => {
      if (context.account.id !== issuanceSnapshot.userId)
        throw new E_PASSWORD_CONFIRMATION_REQUIRED()
      const signInId = this.#requireSignInId(context)
      if (signInId !== issuanceSnapshot.signInId) throw new E_PASSWORD_CONFIRMATION_REQUIRED()
      await this.#assertConfirmationAllowed(context, binding.request)
      const issuance = this.#transitionIssuance(verifiedAt)
      if (issuance.state === 'stale') throw new E_PASSWORD_CONFIRMATION_STALE()
      const revision = await context.readCredentialRevision()
      const rows = context.trx.from(this.#config.table).where('account_session_id', signInId)
      await this.#constrainConfirmationRows(rows, {
        state: 'prunable',
        now: issuance.issuedAt,
      }).delete()

      const confirmationId = generateConfirmationId()
      await context.trx.table(this.#config.table).insert({
        id: confirmationId,
        user_id: context.account.id,
        account_session_id: signInId,
        credential_revision: revision,
        operation: binding.request.operation,
        scope: binding.request.scope,
        intent_hash: binding.intentHash,
        verified_at: issuance.verifiedAt,
        issued_at: issuance.issuedAt,
        expires_at: issuance.expiresAt,
        consumed_at: null,
      })
      return { confirmationId, expiresAt: issuance.expiresAt }
    })
    await this.#resetThrottle(reservation)
    return issued
  }

  /**
   * Spends a confirmation inside the caller's `withCurrent` callback. Session and account come from the
   * Kit's context, the credential revision is read live in the same transaction, so nothing the
   * caller passes besides the confirmation and request can widen its binding. The host remains
   * responsible for resource permission. The spend rolls back with the caller's transaction.
   *
   * Write the protected operation through `context.trx`. An Account Kit method that opens its own
   * transaction throws inside the callback ("Account kit transactions cannot be nested"). Let that
   * error propagate so the spend rolls back; catching it and returning commits the spend.
   *
   * @example
   * ```ts
   * await kit.authentication.withCurrent(input, async (context) => {
   *   await passwordConfirmations.consume(context, {
   *     confirmationId,
   *     operation: 'transfer-ownership',
   *     scope: companyId,
   *     intent: { toUserId },
   *   })
   *   await transferOwnership(context, companyId, toUserId)
   * })
   * ```
   */
  async consume(context: KitContext, request: ConsumeRequest) {
    const { operation, scope, intent } = request
    this.#assertPostgresText(operation, 'operation')
    this.#assertPostgresText(scope, 'scope')
    this.#assertPostgresText(request.confirmationId, 'confirmationId')
    const binding = buildConfirmationBinding({ operation, scope, intent })
    const confirmationId = request.confirmationId
    await this.#consume(context, binding, confirmationId)
  }

  async #consume(
    context: KitContext,
    binding: ReturnType<typeof buildConfirmationBinding>,
    confirmationId: string
  ) {
    const signInId = this.#requireSignInId(context)
    await this.#assertConfirmationAllowed(context, binding.request)
    if (typeof confirmationId !== 'string' || confirmationId === '') {
      throw new E_PASSWORD_CONFIRMATION_REQUIRED()
    }
    const now = this.#readNow()
    const revision = await context.readCredentialRevision()
    const query = context.trx
      .from(this.#config.table)
      .where({
        id: confirmationId,
        user_id: context.account.id,
        account_session_id: signInId,
        operation: binding.request.operation,
        scope: binding.request.scope,
        intent_hash: binding.intentHash,
      })
      // Spending before the recorded verification time would violate the row invariant.
      .where('verified_at', '<=', now)
    this.#constrainConfirmationRows(query, { state: 'spendable', now })
    // A confirmation issued before any credential change stays valid while none has happened;
    // null never matches a non-null revision.
    if (revision === null) query.whereNull('credential_revision')
    else query.where('credential_revision', revision)
    if (extractAffectedRowCount(await query.update({ consumed_at: now })) !== 1) {
      throw new E_PASSWORD_CONFIRMATION_REQUIRED()
    }
  }

  /**
   * Spends the confirmation and runs the protected operation in one account transaction.
   * Prefer this over calling `consume` directly. Use the frozen canonical request passed
   * to the callback as the source for the protected write.
   *
   * The callback runs inside an Account Kit transaction: write through `context.trx`. An Account
   * Kit method that opens its own transaction throws there ("Account kit transactions cannot be
   * nested"). Let that error propagate so the spend rolls back; catching it and returning commits
   * the spend without the operation.
   *
   * @throws {AggregateError} Passed on from Account Kit when the spend or the callback fails and the
   * transaction cleanup fails too.
   * @example
   * ```ts
   * await passwordConfirmations.withConfirmation(
   *   input,
   *   { confirmationId, operation: 'transfer-ownership', scope: companyId, intent: { toUserId } },
   *   async (context, confirmed) => {
   *     const { toUserId } = confirmed.intent as { toUserId: string }
   *     return transferOwnership(context, confirmed.scope, toUserId)
   *   }
   * )
   * ```
   */
  async withConfirmation<T>(
    input: CurrentAccountInput,
    request: ConsumeRequest,
    run: (context: KitContext, request: Readonly<ConfirmationRequest>) => Promise<T>
  ): Promise<T> {
    const current = snapshotCurrentAccount(input)
    const { operation, scope, intent } = request
    this.#assertPostgresText(operation, 'operation')
    this.#assertPostgresText(scope, 'scope')
    this.#assertPostgresText(request.confirmationId, 'confirmationId')
    const binding = buildConfirmationBinding({ operation, scope, intent })
    const confirmationId = request.confirmationId
    return this.#accountKit.authentication.withCurrent(current, async (context) => {
      await this.#consume(context, binding, confirmationId)
      return run(context, binding.request)
    })
  }

  /**
   * Deletes spent confirmations and rows past their stored deadline or current window.
   * Schedule it; returns the number of rows removed. It runs three unpaginated deletes one after
   * another, each of which can use the `consumed_at` or `expires_at` index, and commits each on its own.
   *
   * @example
   * ```ts
   * const removed = await passwordConfirmations.prune()
   * ```
   */
  async prune() {
    const { table } = this.#config
    const now = this.#readNow()
    const cutoff = now - this.#config.windowMs
    // One delete per arm of the prunable condition, each index-eligible. A single negated
    // predicate scans the whole table. No shared transaction: holding the first delete's row locks
    // while the next runs could deadlock with issuance's per-sign-in cleanup, and a partial prune
    // leaves only rows the next run removes.
    const deleted = [
      await this.#db.from(table).whereNotNull('consumed_at').delete(),
      await this.#db.from(table).where('expires_at', '<=', now).delete(),
      await this.#db
        .from(table)
        .where('expires_at', '>', now)
        .where('verified_at', '<=', cutoff)
        .delete(),
    ]
    return deleted.reduce((sum, result) => sum + extractAffectedRowCount(result), 0)
  }

  #assertPostgresText(value: unknown, field: string) {
    if (typeof value === 'string' && value.includes('\0')) {
      if (this.#db.connection().dialect.name !== 'postgres') return
      if (field === 'confirmationId') throw new E_PASSWORD_CONFIRMATION_REQUIRED()
      throw new E_PASSWORD_CONFIRMATION_INVALID_REQUEST(`${field} cannot contain a NUL character`)
    }
  }
}
