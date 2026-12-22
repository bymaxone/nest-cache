/**
 * Contract tests of a shutdown after the socket dropped in the middle of a handshake, against the REAL
 * ioredis class.
 *
 * Layer: server. A server that answers `HELLO` and drops the socket leaves the driver's own `SELECT`
 * queued on a client in its retry delay. The close rejects it with the library's refusal, and the driver
 * hands that refusal back as an `error` of the client, which must reach neither the host nor the boot
 * verdict. ioredis 6.0.0, the floor of the peer range, does so on this path.
 */
import { createServer, type Socket } from 'node:net'

import { applyDefaults } from '../config/default-options'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { ConnectionManager } from './connection.manager'

/** Long enough for the drop to be seen, and for a late event to arrive. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 150))

/**
 * Closes of what a test opened: its servers and its clients. A test that fails before its own close
 * would leave them listening, and a close that throws midway leaves its client connected.
 */
const closers: Array<() => void> = []

afterEach(() => {
  for (const close of closers.splice(0)) close()
})

/** Hard-disconnects the client of a manager; one whose boot failed has no client to give. */
const disconnectClientOf = (manager: ConnectionManager): void => {
  try {
    manager.getClient().disconnect()
  } catch {
    // A failed boot already ended the client.
  }
}

/** A manager in its retry delay, on a server that answered `HELLO` and dropped the socket. */
async function managerAfterDrop(enableOfflineQueue = false): Promise<{
  manager: ConnectionManager
  errors: unknown[]
  boot: Promise<unknown>
  close: () => void
}> {
  const sockets: Socket[] = []
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.on('data', () => {
      socket.write('%1\r\n$5\r\nproto\r\n:3\r\n')
      setTimeout(() => socket.destroy(), 50)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const errors: unknown[] = []
  const manager = new ConnectionManager(
    applyDefaults({
      connection: {
        host: '127.0.0.1',
        port: typeof address === 'object' && address !== null ? address.port : 0,
        db: 1,
        enableOfflineQueue,
        retryStrategy: () => 60_000
      },
      shutdownTimeoutMs: 100
    }),
    {
      onEvent: (name, data): void => {
        if (name === 'error') errors.push(data)
      }
    }
  )
  const close = (): void => {
    sockets.forEach((socket) => socket.destroy())
    server.close()
  }
  closers.push(close, () => disconnectClientOf(manager))
  const boot = manager.onModuleInit().catch((error: unknown) => error)
  const client = manager.getClient()
  await settle()
  expect(client.status).toBe('reconnecting')
  return { manager, errors, boot, close }
}

describe('a shutdown after the socket dropped mid-handshake', () => {
  // Scenario: the driver's SELECT is still queued when the shutdown rejects what is queued.
  // Rule: the host hears no error, and the boot says the connection ended, with no cause.
  it('reports no error and fails the boot as an ended connection', async () => {
    const { manager, errors, boot, close } = await managerAfterDrop()

    await manager.onApplicationShutdown()
    const failure = await boot
    await settle()
    close()

    expect(errors).toStrictEqual([])
    expect(failure).toBeInstanceOf(CacheException)
    expect((failure as CacheException).code).toBe(CACHE_ERROR_CODES.CONNECTION_FAILED)
    expect((failure as CacheException).details).toEqual({ error: 'connection ended before ready' })
    expect((failure as CacheException).cause).toBeUndefined()
  })
})

describe('the refusal a close made', () => {
  // Scenario: the driver hands the very refusal the close made back as an `error` of the client, which
  // ioredis 6.0.0 does for a command of its handshake and 6.1.0 does not.
  // Rule: on either release, that instance is not reported.
  it('is not reported when the client emits it', async () => {
    const { manager, errors, boot, close } = await managerAfterDrop(true)
    const client = manager.getClient()
    const queued = client.get('key').catch((error: unknown) => error)

    await manager.onApplicationShutdown()
    const refusal = (await queued) as CacheException
    await boot
    const reported = errors.length
    client.emit('error', refusal)
    close()

    expect(refusal.details).toEqual({ reason: 'shutdown' })
    expect(errors).toHaveLength(reported)
  })
})
