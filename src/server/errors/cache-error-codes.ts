/**
 * Server-side error code re-exports and human-readable messages.
 *
 * Layer: server. The canonical codes live in the zero-dependency shared subpath;
 * this module re-exports them for server-side consumers and attaches the default
 * English message catalog. A `Map` (not an index signature) backs the lookup so
 * a runtime `code` value can never trigger object-injection.
 */
import { CACHE_ERROR_CODES, type CacheErrorCode } from '../../shared/constants/error-codes'

export { CACHE_ERROR_CODES }
export type { CacheErrorCode }

/**
 * Default end-user-facing messages per error code (English; consumers localize
 * upstream). Covers every code in {@link CACHE_ERROR_CODES}; unknown codes fall
 * back to a generic message at the `CacheException` throw site.
 *
 * Exposed as a {@link ReadonlyMap} so a consumer cannot mutate the shared
 * catalog — `.set`/`.delete`/`.clear` are compile errors. A `Map` (not an index
 * signature) still backs it so a runtime `code` can never trigger object-injection.
 */
export const CACHE_ERROR_MESSAGES: ReadonlyMap<CacheErrorCode, string> = new Map<
  CacheErrorCode,
  string
>([
  [
    CACHE_ERROR_CODES.CONNECTION_FAILED,
    'Could not establish the Redis connection: the connection options are missing or invalid, or the client did not become ready.'
  ],
  [CACHE_ERROR_CODES.COMMAND_TIMEOUT, 'Redis command timed out.'],
  [CACHE_ERROR_CODES.CONNECTION_LOST, 'Redis connection was lost during the operation.'],
  [CACHE_ERROR_CODES.SERIALIZATION_FAILED, 'Failed to serialize the value.'],
  [CACHE_ERROR_CODES.DESERIALIZATION_FAILED, 'Failed to deserialize the cached value.'],
  [
    CACHE_ERROR_CODES.INVALID_NAMESPACE,
    "Namespace or key separator is invalid: the namespace is empty, contains the separator or a Redis glob metacharacter, or the separator is empty. keyEscaping must be 'legacy' or 'strict', a separator containing '%' is rejected under keyEscaping 'strict' (and by escapePart in either mode), and so is one containing a glob metacharacter or an astral character or an unpaired surrogate (idPrefixPattern also refuses one under keyEscaping 'legacy', where every boundary of a pattern would become a wildcard)."
  ],
  [
    CACHE_ERROR_CODES.INVALID_KEY,
    "Cache key prefix or id is empty, or, under keyEscaping 'strict', a scan or keys pattern contains a character of the key separator, which no stored key holds."
  ],
  [CACHE_ERROR_CODES.SCRIPT_NOT_REGISTERED, 'Tried to execute an unregistered Lua script.'],
  [CACHE_ERROR_CODES.SCRIPT_EXECUTION_FAILED, 'Lua script returned a Redis error.'],
  [CACHE_ERROR_CODES.SCRIPT_REGISTRY_MISSING, 'eval called without registering any scripts.'],
  [CACHE_ERROR_CODES.FLUSH_DISABLED_IN_PRODUCTION, 'flushNamespace is disabled in production.'],
  [CACHE_ERROR_CODES.CLUSTER_MISCONFIGURED, 'Cluster mode requires cluster.nodes.'],
  [
    CACHE_ERROR_CODES.SENTINEL_MISCONFIGURED,
    'Sentinel mode requires sentinel.sentinels and sentinel.name.'
  ],
  [CACHE_ERROR_CODES.SHUTDOWN_TIMEOUT, 'Graceful shutdown exceeded the timeout.'],
  [
    CACHE_ERROR_CODES.UNSUPPORTED_IN_CLUSTER,
    'This operation requires standalone or sentinel mode; it is not supported in cluster mode.'
  ],
  [
    CACHE_ERROR_CODES.INVALID_SCOPE,
    'An administration scope is malformed: empty field, duplicate id, or a match pattern with no literal prefix.'
  ],
  [CACHE_ERROR_CODES.SCOPE_NOT_FOUND, 'No administration scope is declared under that id.'],
  [
    CACHE_ERROR_CODES.SCOPE_NOT_READABLE,
    'This administration scope withholds values; listing, types, TTLs and sizes remain available.'
  ],
  [
    CACHE_ERROR_CODES.KEY_NOT_IN_SCOPE,
    'That key does not belong to the named administration scope.'
  ],
  [
    CACHE_ERROR_CODES.INVALID_TTL,
    'A TTL in seconds must be a safe integer, and at least 1 for a write that sets one.'
  ],
  [CACHE_ERROR_CODES.VALIDATION_FAILED, 'The stored value does not match the expected shape.'],
  [
    CACHE_ERROR_CODES.INVALID_OPTIONS,
    'A configuration option has a value the library cannot honour.'
  ],
  [
    CACHE_ERROR_CODES.INVALID_QUERY,
    'An administration listing was asked for a type or an expiry outside the closed set it accepts.'
  ],
  [
    CACHE_ERROR_CODES.AUDIT_ACTOR_REQUIRED,
    'Reveals are audited and the call named no actor, so nothing was read.'
  ],
  [
    CACHE_ERROR_CODES.AUDIT_FAILED,
    'A reveal could not be recorded by the audit sink, so the value was discarded.'
  ],
  [
    CACHE_ERROR_CODES.AUDIT_UNAVAILABLE,
    'Removals are audited and no audit sink is bound, so nothing was removed.'
  ],
  [
    CACHE_ERROR_CODES.SCOPE_NOT_WRITABLE,
    'This administration scope does not allow removals; nothing was removed.'
  ]
])
