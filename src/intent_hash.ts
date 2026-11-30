/*
 * @kevinjohn/adonisjs-confirm-action-with-password
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { createHash } from 'node:crypto'
import { E_PASSWORD_CONFIRMATION_INVALID_REQUEST } from './errors.ts'
import type { ConfirmationRequest } from './types.ts'

const MAX_NAME = 255

/**
 * Canonical JSON: keys sorted by UTF-16 code unit, JSON values only. Anything JSON cannot round
 * trip (undefined, functions, non-finite numbers, Dates, class instances) is refused rather than
 * coerced. What is hashed is the JSON projection: own enumerable string keys of plain objects and
 * the indexed elements of arrays. Symbol keys, non-enumerable properties and extra named
 * properties on an array are not part of it, so two values that differ only there share a hash.
 * `__proto__` is an ordinary own key.
 */
function serializeCanonicalIntent(value: unknown, depth = 0): string {
  if (depth > 32) throw new E_PASSWORD_CONFIRMATION_INVALID_REQUEST('intent is nested too deeply')
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new E_PASSWORD_CONFIRMATION_INVALID_REQUEST('non-finite number')
    // Integers past 2^53 have already lost precision, so distinct ids could share a hash; send them
    // as strings. Canonical JSON represents both -0 and 0 as "0"; use strings when the sign matters.
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
      throw new E_PASSWORD_CONFIRMATION_INVALID_REQUEST('unsafe integer; send it as a string')
    }
    return JSON.stringify(value)
  }
  // Array.from visits holes as undefined, so a sparse array is refused like any other non-JSON value.
  if (Array.isArray(value)) {
    return `[${Array.from(value, (item) => serializeCanonicalIntent(item, depth + 1)).join(',')}]`
  }
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new E_PASSWORD_CONFIRMATION_INVALID_REQUEST(
        'intent must contain plain JSON values only'
      )
    }
    const keys = Object.keys(value).sort()
    const record = value as Record<string, unknown>
    return `{${keys.map((key) => `${JSON.stringify(key)}:${serializeCanonicalIntent(record[key], depth + 1)}`).join(',')}}`
  }
  throw new E_PASSWORD_CONFIRMATION_INVALID_REQUEST('intent must contain plain JSON values only')
}

function requireBoundedName(value: unknown, field: string) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_NAME) {
    throw new E_PASSWORD_CONFIRMATION_INVALID_REQUEST(
      `${field} must be a string of 1-${MAX_NAME} characters`
    )
  }
  return value
}

function freezeJsonValue(_key: string, value: unknown): unknown {
  return value !== null && typeof value === 'object' ? Object.freeze(value) : value
}

/** Returns the frozen canonical request and its hash, reading the input fields once. */
export function buildConfirmationBinding(request: ConfirmationRequest) {
  const operation = requireBoundedName(request.operation, 'operation')
  const scope = requireBoundedName(request.scope, 'scope')
  const intent = request.intent
  if (intent === undefined) throw new E_PASSWORD_CONFIRMATION_INVALID_REQUEST('intent is required')
  // Keep the released envelope so existing confirmations retain their bindings.
  const canonical = serializeCanonicalIntent({ action: operation, scope, intent })
  const projection = JSON.parse(canonical, freezeJsonValue) as Pick<ConfirmationRequest, 'intent'>
  const snapshot = Object.freeze({ operation, scope, intent: projection.intent })
  const intentHash = createHash('sha256').update(canonical).digest('hex')
  return { request: snapshot, intentHash }
}
