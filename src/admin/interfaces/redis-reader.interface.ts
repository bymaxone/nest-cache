/**
 * The Redis commands the administration surface issues.
 *
 * Layer: admin. Declared as capabilities rather than taken as ioredis's `Redis`
 * so a unit test can supply a plain object with no cast — a cast would be a
 * blocking finding under this repository's suppression policy, making the narrow
 * interface a correctness requirement rather than a convenience. The real client
 * satisfies these structurally, which a compile-time check in the service pins.
 *
 * **Every command named here is read-only.** No `DEL`, no `SET`, no `EXPIRE`, no
 * `UNLINK`, no `FLUSHDB`. That is worth stating because the client this surface
 * holds can do all of them — and it is enforced rather than asserted: the
 * `check:admin-readonly` and `check:admin-types` gates fail the build if a mutating
 * command appears in this subpath or its reader is cast out of this contract.
 */

/**
 * The commands `IRedisReader.call` may send: the read commands this surface uses that have no
 * method on the reader. `pnpm check:admin-types` holds the union to the installed ioredis's table of
 * write commands, so adding a name here is a deliberate edit that the gate checks.
 */
export type AdminReadCommand = 'GETRANGE' | 'HSCAN' | 'SSCAN' | 'ZRANGE'

/** One entry of a pipeline's result: an error, or a value. */
/**
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export type PipelineReply = [Error | null, unknown]

/** A pipeline being composed, chainable the way ioredis's commander is. */
/**
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export interface IRedisPipeline {
  /** Queues `TYPE`. */
  type(key: string): IRedisPipeline
  /** Queues `TTL`. */
  ttl(key: string): IRedisPipeline
  /** Queues `MEMORY USAGE`. */
  memory(subcommand: 'USAGE', key: string): IRedisPipeline
  /** Sends the batch. */
  exec(): Promise<PipelineReply[] | null>
}

/** The subset of the Redis client this surface reads through. */
/**
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export interface IRedisReader {
  /** Cursor-based key iteration. */
  scan(
    cursor: string | number,
    matchToken: 'MATCH',
    pattern: string,
    countToken: 'COUNT',
    count: number | string
  ): Promise<[string, string[]]>
  /** Cursor-based key iteration restricted to one Redis type. */
  scan(
    cursor: string | number,
    matchToken: 'MATCH',
    pattern: string,
    countToken: 'COUNT',
    count: number | string,
    typeToken: 'TYPE',
    type: string
  ): Promise<[string, string[]]>
  /** Measures a round trip. */
  ping(): Promise<string>
  /** Reads the server's whole `INFO` text. */
  info(): Promise<string>
  /** Opens a batch. */
  pipeline(): IRedisPipeline
  /** Reads one key's type. */
  type(key: string): Promise<string>
  /** Reads one key's remaining life in seconds. */
  ttl(key: string): Promise<number>
  /** Reads a string's value. */
  get(key: string): Promise<string | null>
  /** Reads a hash's fields. */
  hgetall(key: string): Promise<Record<string, string>>
  /** Reads a set's members. */
  smembers(key: string): Promise<string[]>
  /** Reads a slice of a list. */
  lrange(key: string, start: number, stop: number): Promise<string[]>
  /**
   * Sends a command by name.
   *
   * Present for the one read this interface cannot express as a method:
   * ioredis's `zrange` overload set cannot be narrowed to a four-argument
   * signature (measured — TypeScript resolves the assignment against a nine
   * argument overload and rejects it), so the sorted-set read goes through here
   * as `ZRANGE key start stop WITHSCORES`.
   *
   * The command is typed as {@link AdminReadCommand}, so a write, or a name computed at run
   * time, does not compile; `check:admin-types` and `check:admin-readonly` hold the same line.
   */
  call(command: AdminReadCommand, ...args: (string | number)[]): Promise<unknown>
}

/** How the administration surface obtains its reader. */
/**
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export interface IRedisReaderSource {
  /**
   * Returns the client.
   *
   * The library's own `CacheService.getClient()` refuses cluster mode with
   * `cache.unsupported_in_cluster`, so the cluster refusal this surface needs
   * comes from the same rule the rest of the library applies rather than a
   * second copy of it.
   */
  getClient(): IRedisReader
}
