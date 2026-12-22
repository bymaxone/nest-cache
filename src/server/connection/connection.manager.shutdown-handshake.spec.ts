/**
 * Contract tests of a shutdown that meets an unfinished handshake, against the REAL ioredis class.
 *
 * Layer: server. A port that accepts and does not complete the handshake keeps a client in `connect`
 * with the driver's own setup commands in flight. Rejecting them at shutdown makes ioredis report the
 * rejection, or the failure of what it sends next, as an `error` of the client, which must reach neither
 * the host nor the boot verdict.
 */
import { createServer, type Socket } from 'node:net'

import { applyDefaults } from '../config/default-options'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { closeClient, cutShort } from '../utils/close-client'
import { ConnectionManager } from './connection.manager'

/** How far the fake server takes the handshake: nowhere, or up to the ready check. */
type Stage = 'before HELLO is answered' | 'after only HELLO is answered' | 'during the ready check'

const STAGES: readonly Stage[] = [
  'before HELLO is answered',
  'after only HELLO is answered',
  'during the ready check'
]

/** The replies of the handshake commands the ready-check stage answers; `INFO` is never answered. */
const REPLIES: Readonly<Record<string, string>> = {
  HELLO: '%1\r\n$5\r\nproto\r\n:3\r\n',
  CLIENT: '+OK\r\n'
}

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

/** A server that stops the handshake at `stage`. */
async function stallingServer(stage: Stage): Promise<{ port: number; close: () => void }> {
  const sockets: Socket[] = []
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.on('data', (data) => {
      if (stage === 'before HELLO is answered') return
      // One reply per command: a command is an array whose first bulk string is its name.
      for (const [, name] of data.toString().matchAll(/\*\d+\r\n\$\d+\r\n([A-Za-z]+)\r\n/g)) {
        const command = (name ?? '').toUpperCase()
        if (stage === 'after only HELLO is answered' && command !== 'HELLO') continue
        const reply = REPLIES[command]
        if (reply !== undefined) socket.write(reply)
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const close = (): void => {
    sockets.forEach((socket) => socket.destroy())
    server.close()
  }
  closers.push(close)
  return { port: typeof address === 'object' && address !== null ? address.port : 0, close }
}

/** Long enough for the handshake to reach its stage, and for a late event to arrive. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 150))

/** A manager on a stalling server, with the `error` events it forwards to the host. */
async function managerAt(stage: Stage): Promise<{
  manager: ConnectionManager
  errors: Array<Record<string, unknown>>
  close: () => void
}> {
  const server = await stallingServer(stage)
  const errors: Array<Record<string, unknown>> = []
  const manager = new ConnectionManager(
    applyDefaults({
      connection: { host: '127.0.0.1', port: server.port },
      shutdownTimeoutMs: 100
    }),
    {
      onEvent: (name, data): void => {
        if (name === 'error') errors.push(data as Record<string, unknown>)
      }
    }
  )
  closers.push(() => disconnectClientOf(manager))
  return { manager, errors, close: server.close }
}

describe.each(STAGES)('a shutdown %s', (stage) => {
  // Scenario: the main client, offline queue off, is forced.
  // Rule: the forced teardown is the only error the host hears.
  it('reports only the forced disconnect of the main client', async () => {
    const { manager, errors, close } = await managerAt(stage)
    const client = manager.getClient()
    await settle()
    expect(client.status).toBe('connect')

    await manager.onApplicationShutdown()
    await settle()
    close()

    expect(errors.map((data) => data['reason'] ?? data['error'])).toStrictEqual([
      'forced_disconnect'
    ])
  })

  // Scenario: the subscriber, offline queue on and empty, quits cleanly.
  // Rule: a clean close reports no error.
  it('reports nothing when the subscriber closes', async () => {
    const { manager, errors, close } = await managerAt(stage)
    const subscriber = manager.createSubscriberClient()
    closers.push(() => subscriber.disconnect())
    await settle()
    expect(subscriber.status).toBe('connect')

    await closeClient(subscriber, 100, () => undefined)
    await settle()
    close()

    expect(errors).toEqual([])
  })

  // Scenario: the application is told to stop while it still waits for ready.
  // Rule: the boot says the connection ended; the library's refusal is not its cause.
  it('fails the boot as an ended connection', async () => {
    const { manager, close } = await managerAt(stage)
    const boot = manager.onModuleInit().catch((error: unknown) => error)
    await settle()

    await manager.onApplicationShutdown()
    const failure = await boot
    close()

    expect(failure).toBeInstanceOf(CacheException)
    expect((failure as CacheException).code).toBe(CACHE_ERROR_CODES.CONNECTION_FAILED)
    expect((failure as CacheException).details).toEqual({ error: 'connection ended before ready' })
    expect((failure as CacheException).cause).toBeUndefined()
  })
})

describe('an error the close did not raise', () => {
  // Scenario: the client reports errors before any close, one of them reading like the refusal.
  // Rule: only what a close raises is held back.
  it.each([
    [
      'the refusal itself',
      new CacheException(CACHE_ERROR_CODES.CONNECTION_LOST, { reason: 'shutdown' })
    ],
    ['a driver error', new Error('boom')]
  ])('still reaches the host: %s', async (_name, error) => {
    const { manager, errors, close } = await managerAt('before HELLO is answered')
    const client = manager.getClient()

    client.emit('error', error)
    await manager.onApplicationShutdown()
    close()

    expect(errors[0]).toMatchObject({ role: 'main', err: error })
  })

  // Scenario: an error raised by the close carries the arguments of the command it was for.
  // Rule: it is redacted all the same, because a listener of the host still receives it.
  it('is redacted even when it is not reported', async () => {
    const { manager, errors, close } = await managerAt('before HELLO is answered')
    const client = manager.getClient()
    await settle()
    await manager.onApplicationShutdown()
    const error = Object.assign(new Error('boom'), {
      command: { name: 'hello', args: ['3', 'AUTH', 'user', 'secret-value'] }
    })
    const reported = errors.length

    client.emit('error', error)
    close()

    expect(errors).toHaveLength(reported)
    expect(error).not.toHaveProperty('command')
  })

  // Scenario: a client is closed from a state with no handshake running.
  // Rule: its later errors are reported as usual.
  it.each(['ready', 'reconnecting', 'connecting'])(
    'does not mark a client closed while %s',
    async (status) => {
      const client = {
        status,
        quit: (): Promise<string> => Promise.resolve('OK'),
        disconnect: (): undefined => undefined
      }

      await closeClient(client, 100, () => undefined)

      expect(cutShort.has(client)).toBe(false)
    }
  )
})
