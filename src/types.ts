/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import type { AccountKit } from '@kevinjohn/adonisjs-account-kit'
import type { CurrentAccountContext, Trx, UserId } from '@kevinjohn/adonisjs-account-kit/types'
import type { Database } from '@adonisjs/lucid/database'
import type { LimiterManager } from '@adonisjs/limiter'
import type { PasswordConfirmations } from './password_confirmations.ts'

/** Dependencies for constructing the service without the AdonisJS provider. */
export interface PasswordConfirmationsDependencies {
  kit: Pick<AccountKit, 'authentication'>
  db: Database
  config: ResolvedPasswordConfirmationsConfig
  /** Used when the config gives no `verifyPassword`; the provider passes the app hash service. */
  verifyPassword: (hashed: string, password: string) => Promise<boolean>
  /** The app's limiter manager; required unless `throttle` is false. */
  limiter?: Pick<LimiterManager<any>, 'use'>
  /**
   * Epoch milliseconds. Injectable for tests. Issuance, spend and prune each read this clock, so
   * keep it synchronised across every process that shares the confirmations table.
   */
  now?: () => number
}

/**
 * The context Account Kit provides to an active `authentication.withCurrent` callback. Never
 * construct one.
 */
export type KitContext = CurrentAccountContext

/** The operation a password confirmation is bound to, not a grant of resource permission. */
export interface ConfirmationRequest {
  /** A stable operation name, such as `transfer-ownership`. */
  operation: string
  /** The resource key the operation applies to, such as a company id. */
  scope: string
  /**
   * The exact operation contents. JSON values only; bound by a canonical SHA-256 hash of its JSON
   * projection. Keep it small. The service snapshots this projection at method entry.
   */
  intent: unknown
}

/** `ConfirmationRequest` plus the password the user typed to confirm it. */
export interface ConfirmPasswordRequest extends ConfirmationRequest {
  password: string
}

/** The confirmation a client sends back with the sensitive request. */
export interface ConsumeRequest extends ConfirmationRequest {
  confirmationId: string
}

/** Returned by `confirmPassword`. */
export interface IssuedConfirmation {
  confirmationId: string
  /**
   * When the confirmation stops being spendable, as epoch milliseconds by the issuing process's
   * clock. Another process judges it by its own clock, so clock skew moves it by that much.
   */
  expiresAt: number
}

/** Host authorisation callback, run under the Account Kit lock at both issuance stages and at spend. */
export type AuthorizeConfirmation = (
  context: KitContext,
  request: Readonly<ConfirmationRequest>
) => Promise<boolean>

/** Options for `config/password_confirmations.ts`. */
export interface PasswordConfirmationsConfig {
  /**
   * How long a confirmation stays spendable after the password check. Default `'5m'`. A duration
   * string such as `'5m'`, or a whole number of milliseconds. Throttle durations count seconds.
   */
  window?: string | number
  /** The confirmations table. Default `password_confirmations`. */
  table?: string
  /**
   * The users table Account Kit manages. Default `users`. The default hash reader looks up the
   * row by the account's ID and checks its `email` matches the account's. A missing row, another
   * address or no string `password` throws `RuntimeException`, as a wrong config, before any
   * attempt is charged.
   */
  usersTable?: string
  /**
   * Reads the stored password hash through the Kit transaction. Default: the `password` column of
   * `usersTable`, where Account Kit's SQL and Lucid adapters keep it; set this with a custom
   * `UsersAdapter` that stores it elsewhere or has no `email` column. Use `trx` only, no side
   * effects: it may run again on a retry. A custom reader is trusted: `null` is a wrong password
   * and counts toward the throttle.
   */
  readPasswordHash?: (userId: UserId, trx: Trx) => Promise<string | null>
  /**
   * Checks a password against the stored hash. Default: the application's hash service. Return
   * false for a wrong or malformed password; a throw is rethrown and refunds the attempt (an
   * `AggregateError` carrying both faults, with the throw as `cause`, if the refund fails too).
   */
  verifyPassword?: (hashed: string, password: string) => Promise<boolean>
  /** Require a policy by default. Choose 'password-only' when the host handles access checks. */
  authorization?: 'required' | 'password-only'
  /**
   * Host authorisation callback that the account context and request can answer, such as "only
   * the resource owner" or "only an account with the operation's role". Request-bound state, such
   * as masquerade, is not in the context: check it in the route before confirming and before
   * spending. Anything other than literal `true` refuses. Use
   * `context.trx` only, no side effects: it runs at both issuance stages, at spend, and again on a
   * retry. The callback receives the frozen canonical request. Supply it here or through
   * `PasswordConfirmationAuthorization` when `authorization` is `'required'`.
   */
  authorize?: AuthorizeConfirmation
  /**
   * Failed password confirmations allowed per account through the app's `@adonisjs/limiter`
   * before it is blocked. Default 5 per minute, then blocked for 20 minutes (Account Kit's sign-in
   * identity budget). `false` turns throttling off; the host must then throttle the route.
   * Arming a block takes separate limiter writes: a store failure between them surfaces as the
   * store error and leaves partial state until `duration` ends (see `blockDuration`).
   */
  throttle?: false | Partial<ConfirmationThrottle>
}

/** A failed-attempt budget for `confirmPassword`. */
export interface ConfirmationThrottle {
  requests: number
  /** A duration string such as `'1 minute'`, or a whole number of seconds. At least one second. */
  duration: string | number
  /**
   * A duration string such as `'20 minutes'`, or a whole number of seconds. At least one second.
   * Arming the block writes the block, then clears the attempt counter, then the failure counter,
   * one key at a time. A limiter store failure there surfaces as the store error. If clearing the
   * attempt counter fails and the block ends inside the counting `duration`, a correct password
   * is refused until that window ends. If clearing the failure counter fails, the next wrong
   * password within the window arms the block again. If the block write itself fails, the
   * counters refuse until the window ends and a longer block is lost.
   */
  blockDuration: string | number
}

/** @inline */
interface PasswordConfirmationsSettings {
  windowMs: number
  table: string
  usersTable: string
  /** Custom password hash reader carried through configuration validation. */
  readPasswordHash?: PasswordConfirmationsConfig['readPasswordHash']
  /** Custom password verifier carried through configuration validation. */
  verifyPassword?: PasswordConfirmationsConfig['verifyPassword']
  throttle: false | ConfirmationThrottle
}

/** Configuration with every default filled in and the required policy, if any, available. */
export type ResolvedPasswordConfirmationsConfig = PasswordConfirmationsSettings &
  (
    | { authorization: 'password-only'; authorize?: never }
    | { authorization: 'required'; authorize: AuthorizeConfirmation }
  )

/** Validated configuration before the provider loads any deferred policy. */
export type ConfiguredPasswordConfirmationsConfig =
  | ResolvedPasswordConfirmationsConfig
  | (PasswordConfirmationsSettings & { authorization: 'required'; authorize?: never })

/** Loads an authorization callback at service resolution. Returning undefined fails resolution. */
export type LoadConfirmationAuthorization = () =>
  AuthorizeConfirmation | undefined | Promise<AuthorizeConfirmation | undefined>

/** Active test fake handle that restores the real confirmation service when disposed or restored. */
export interface PasswordConfirmationsFake extends Disposable {
  /**
   * Restores the real confirmation service. Calling it again does nothing, and disposing the
   * handle calls it too.
   *
   * @example
   * ```ts
   * fake.restore()
   * ```
   */
  restore(): void
}

/** Method or property overrides applied to the application's confirmation service during a test. */
export type PasswordConfirmationsOverrides = Partial<PasswordConfirmations>
