/**
 * Contract tests of {@link closeClient} against the REAL ioredis classes.
 *
 * Layer: server. No mock and no Redis server: a client pointed at a port nothing listens on sits in
 * its retry delay with whatever was queued while it was down. These tests are the only guard of what
 * `closeClient` borrows from ioredis, so an ioredis release that changes it fails here.
 */
import { createServer, type Socket } from 'node:net'

import { Cluster, Redis } from 'ioredis'

import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { closeClient } from './close-client'

/** Resolves when `client` reports the given status event, or after `ms`. */
function whenEmitted(client: Redis | Cluster, event: string, ms: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event} within ${ms} ms`)), ms)
    client.once(event, () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/** How a promise ends within `ms`: its rejection, its value, or `pending` when it has not settled. */
async function outcome(promise: Promise<unknown>, ms: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const pending = new Promise((resolve) => {
    timer = setTimeout(() => resolve('pending'), ms)
  })
  try {
    return await Promise.race([
      promise.then(
        () => 'resolved',
        (error: unknown) => error
      ),
      pending
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** A port that accepts connections and never answers, so a client stays short of ready. */
async function silentServer(): Promise<{ port: number; close: () => void }> {
  const sockets: Socket[] = []
  // Read what arrives, so the client's end of stream is seen and the connection closes.
  const server = createServer((socket) => sockets.push(socket.resume()))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    port: typeof address === 'object' && address !== null ? address.port : 0,
    close: (): void => {
      sockets.forEach((socket) => socket.destroy())
      server.close()
    }
  }
}

/** The reply a one-node cluster gives to a command, empty for the ones it leaves unanswered. */
function clusterReply(args: readonly string[], port: number): string {
  const bulk = (text: string): string => `$${String(text.length)}\r\n${text}\r\n`
  const [name, sub] = args
  if (name === 'cluster' && sub === 'slots') {
    return `*1\r\n*3\r\n:0\r\n:16383\r\n*2\r\n${bulk('127.0.0.1')}:${String(port)}\r\n`
  }
  if (name === 'cluster') {
    return bulk('cluster_state:ok')
  }
  if (name === 'info') {
    return bulk('loading:0')
  }
  if (name === 'hello') {
    return '-ERR unknown command\r\n'
  }
  return name === 'get' || name === 'quit' ? '' : '+OK\r\n'
}

/** The commands of a RESP request, each as its lower-cased words. */
function parseCommands(request: string): string[][] {
  const lines = request.split('\r\n')
  const commands: string[][] = []
  for (let index = 0; index < lines.length; index += 1) {
    const header = lines[index] ?? ''
    if (header.startsWith('*')) {
      const words = Number(header.slice(1))
      commands.push(
        Array.from({ length: words }, (_, word) =>
          (lines[index + 2 + word * 2] ?? '').toLowerCase()
        )
      )
      index += words * 2
    }
  }
  return commands
}

/** A one-node cluster that reaches `ready` and then never answers a `GET` or a `QUIT`. */
async function stalledCluster(): Promise<{ port: number; close: () => void }> {
  const sockets: Socket[] = []
  let port = 0
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.on('data', (data) => {
      for (const command of parseCommands(String(data))) {
        socket.write(clusterReply(command, port))
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    port,
    close: (): void => {
      sockets.forEach((socket) => socket.destroy())
      server.close()
    }
  }
}

describe('closeClient against the real ioredis classes', () => {
  // Scenario: ioredis is upgraded.
  // Rule: the flush that closeClient relies on is still there on both client classes.
  it('finds flushQueue on a Redis client and on a Cluster', () => {
    expect([
      typeof Reflect.get(Redis.prototype, 'flushQueue'),
      typeof Reflect.get(Cluster.prototype, 'flushQueue')
    ]).toEqual(['function', 'function'])
  })

  // Scenario: the server is down, the client is in its retry delay, and a command was queued while it
  // was down; the application closes.
  // Rule: the queued command is rejected at once with the library's own refusal, not left to its
  // command timeout, so nothing the library queued keeps the process alive.
  it('rejects a command queued on a reconnecting Redis client when it is closed', async () => {
    const client = new Redis({
      host: '127.0.0.1',
      port: 1,
      retryStrategy: (): number => 600_000,
      commandTimeout: 30_000,
      enableOfflineQueue: true
    })
    client.on('error', () => undefined)
    await whenEmitted(client, 'reconnecting', 5_000)
    const timersBefore = process.getActiveResourcesInfo().filter((name) => name === 'Timeout')
    const queued = client.get('k')

    await closeClient(client, 1_000, () => undefined)
    const result = await outcome(queued, 500)
    const timersAfter = process.getActiveResourcesInfo().filter((name) => name === 'Timeout')
    expect(timersAfter.length).toBeLessThanOrEqual(timersBefore.length)

    expect(result).toBeInstanceOf(CacheException)
    expect((result as CacheException).code).toBe(CACHE_ERROR_CODES.CONNECTION_LOST)
    expect((result as CacheException).details).toEqual({ reason: 'shutdown' })
  })

  // Scenario: the same for a cluster whose nodes are all down.
  // Rule: the same refusal reaches the command queued on it.
  it('rejects a command queued on a reconnecting Cluster when it is closed', async () => {
    const cluster = new Cluster([{ host: '127.0.0.1', port: 1 }], {
      clusterRetryStrategy: (): number => 600_000,
      redisOptions: { commandTimeout: 30_000 },
      enableOfflineQueue: true
    })
    cluster.on('error', () => undefined)
    await whenEmitted(cluster, 'close', 5_000).catch(() => undefined)
    const queued = cluster.get('k')

    await closeClient(cluster, 1_000, () => undefined)
    const result = await outcome(queued, 500)

    expect(result).toBeInstanceOf(CacheException)
    expect((result as CacheException).code).toBe(CACHE_ERROR_CODES.CONNECTION_LOST)
  })

  // Scenario: the server accepted the connection and never answers, so the quit cannot complete and
  // the client is forced closed with a command still queued.
  // Rule: that command gets the library's own refusal, never the driver's plain error.
  it('rejects a command queued on a Redis client that is forced closed', async () => {
    const server = await silentServer()
    const client = new Redis({ host: '127.0.0.1', port: server.port, commandTimeout: 30_000 })
    client.on('error', () => undefined)
    await whenEmitted(client, 'connect', 5_000)
    const queued = outcome(client.get('k'), 2_000)

    await closeClient(client, 100, () => undefined)
    const result = await queued
    server.close()

    expect(result).toBeInstanceOf(CacheException)
    expect((result as CacheException).code).toBe(CACHE_ERROR_CODES.CONNECTION_LOST)
    expect((result as CacheException).details).toEqual({ reason: 'shutdown' })
  })

  // Scenario: a cluster still looking for its slots when the application closes, with a command queued,
  // before it has any node client and after.
  // Rule: the same refusal, whether the cluster's quit completes or is forced.
  it.each([0, 200])(
    'rejects a command queued on a Cluster still connecting after %i ms when it is closed',
    async (delayMs) => {
      const server = await silentServer()
      const cluster = new Cluster([{ host: '127.0.0.1', port: server.port }], {
        redisOptions: { commandTimeout: 30_000 }
      })
      cluster.on('error', () => undefined)
      const queued = outcome(cluster.get('k'), 2_000)
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs))

      await closeClient(cluster, 100, () => undefined)
      const result = await queued
      server.close()

      expect(result).toBeInstanceOf(CacheException)
      expect((result as CacheException).code).toBe(CACHE_ERROR_CODES.CONNECTION_LOST)
    }
  )

  // Scenario: a lazy cluster whose first command has just started the connect, closed in the same tick.
  // Rule: the same refusal, although ioredis may reject that queue itself right after the quit.
  it('rejects the command that has just started a lazy Cluster connecting', async () => {
    const cluster = new Cluster([{ host: '127.0.0.1', port: 1 }], {
      lazyConnect: true,
      redisOptions: { commandTimeout: 30_000 }
    })
    cluster.on('error', () => undefined)
    const queued = outcome(cluster.get('k'), 2_000)

    await closeClient(cluster, 100, () => undefined)
    const result = await queued

    expect(result).toBeInstanceOf(CacheException)
    expect((result as CacheException).details).toEqual({ reason: 'shutdown' })
  })

  // Scenario: a command issued while the quit is still in flight, on a server that never answers; the
  // library hands out the client until the close ends.
  // Rule: it gets the same refusal, also when the quit completes without having sent it.
  it.each([
    ['Redis client', (port: number): Redis<'legacy'> => new Redis({ host: '127.0.0.1', port })],
    ['Cluster', (port: number): Cluster<'legacy'> => new Cluster([{ host: '127.0.0.1', port }])]
  ])('rejects a command issued while the quit of a %s is in flight', async (_name, create) => {
    const server = await silentServer()
    const client = create(server.port)
    client.on('error', () => undefined)
    await new Promise<void>((resolve) => setTimeout(resolve, 100))

    const closing = closeClient(client, 100, () => undefined)
    const late = outcome(client.get('k'), 2_000)
    await closing
    const result = await late
    server.close()

    expect(result).toBeInstanceOf(CacheException)
    expect((result as CacheException).details).toEqual({ reason: 'shutdown' })
  })

  // Scenario: a ready cluster whose node stopped answering, with a command in flight on that node.
  // Rule: the in-flight command gets the library's own refusal, never the driver's plain error.
  it('rejects a command in flight on a node of a ready Cluster that is forced closed', async () => {
    const server = await stalledCluster()
    const cluster = new Cluster([{ host: '127.0.0.1', port: server.port }], {
      redisOptions: { commandTimeout: 30_000, protocol: 2 }
    })
    cluster.on('error', () => undefined)
    await whenEmitted(cluster, 'ready', 5_000)
    const queued = outcome(cluster.get('k'), 2_000)
    await new Promise<void>((resolve) => setTimeout(resolve, 100))

    await closeClient(cluster, 100, () => undefined)
    const result = await queued
    server.close()

    expect(result).toBeInstanceOf(CacheException)
    expect((result as CacheException).details).toEqual({ reason: 'shutdown' })
  })
})
