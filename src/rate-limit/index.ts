/**
 * Public API of the `@bymax-one/nest-cache/rate-limit` subpath: a Redis store for the rate limiter of
 * `@bymax-one/nest-core`. The host binds it to core's rate-limit store token itself, so this subpath
 * holds no runtime import of `@bymax-one/nest-core`.
 *
 * Layer: rate-limit, an optional subpath; this file is its public barrel.
 */
export { RedisRateLimitStore } from './redis-rate-limit-store'
export { RATE_LIMIT_HIT_SCRIPT } from './rate-limit-scripts'
export { RATE_LIMIT_KEY_PREFIX, RATE_LIMIT_SCOPE_ID, rateLimitScope } from './rate-limit-scope'
