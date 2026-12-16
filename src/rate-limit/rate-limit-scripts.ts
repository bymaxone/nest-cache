/**
 * Lua bodies of the rate-limit store. Both scripts take the same two keys, the counter and the block
 * marker of one rate-limit key, which carry one hash tag and so route to one slot in Cluster. Each runs
 * atomically on the primary. Time is the server's own, read as the remaining lifetime of a key, so
 * instances with skewed clocks agree.
 *
 * The window is fixed: the first hit opens it, and the counter's lifetime is the window. A block lasts
 * `blockMs` or until the window ends, whichever is later, and a hit during a block neither counts nor
 * extends it. No input reaches a script body; every value arrives as `KEYS` or `ARGV`, validated before
 * the call.
 *
 * Replies: `hit` answers four integers `{hits, resetMs, isBlocked, blockResetMs}`; `clear` answers how
 * many keys it removed.
 *
 * Layer: rate-limit, the Lua the store runs on the server.
 */

/** Registered name of the count-and-decide script. */
export const RATE_LIMIT_HIT_SCRIPT = 'bymax-rate-limit-hit'

/** Registered name of the remove-both-keys script. */
export const RATE_LIMIT_CLEAR_SCRIPT = 'bymax-rate-limit-clear'

/** `KEYS` = counter, block marker; `ARGV` = window ms, block ms, limit. */
export const RATE_LIMIT_HIT_LUA = `
local blockTtl = redis.call('PTTL', KEYS[2])
if blockTtl > 0 then
  local held = tonumber(redis.call('GET', KEYS[1])) or 0
  local left = redis.call('PTTL', KEYS[1])
  if left < 0 then left = 0 end
  return {held, left, 1, blockTtl}
end
local hits = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
if hits > tonumber(ARGV[3]) then
  local block = tonumber(ARGV[2])
  if block > 0 then
    if ttl > block then block = ttl end
    redis.call('SET', KEYS[2], '1', 'PX', block)
    return {hits, ttl, 1, block}
  end
  return {hits, ttl, 1, 0}
end
return {hits, ttl, 0, 0}
`

/** `KEYS` = counter, block marker. */
export const RATE_LIMIT_CLEAR_LUA = `
return redis.call('UNLINK', KEYS[1], KEYS[2])
`
