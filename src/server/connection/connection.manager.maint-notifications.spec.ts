/**
 * Contract tests of `connection.maintNotifications`, against the REAL ioredis class.
 *
 * Layer: server. From 6.1.0 ioredis asks a RESP3 server for maintenance notifications during every
 * handshake, unless its option says `'disabled'`. 6.0.0, the floor of the peer range, has no such
 * option and never asks.
 */
import { createServer, type Socket } from 'node:net'

import type { Redis } from 'ioredis'

import { applyDefaults, resolveOptions } from '../config/default-options'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import type { BymaxCacheModuleOptions } from '../interfaces/cache-module-options.interface'
import { ConnectionManager } from './connection.manager'

const HELLO = '%1\r\n$5\r\nproto\r\n:3\r\n'

/** Each command of a chunk, as its name and the argument after it. */
const COMMANDS = /\*\d+\r\n\$\d+\r\n([A-Za-z]+)\r\n(?:\$\d+\r\n([A-Za-z-]+)\r\n)?/g

/** The answer of a data node: the handshake, and `OK` to the rest. */
const dataNode = (name: string): string => (name === 'HELLO' ? HELLO : '+OK\r\n')

/** The answer of a sentinel that names the master listening on `port` and knows no other node. */
const sentinelOf =
  (port: number) =>
  (name: string, argument: string): string => {
    if (name !== 'SENTINEL') return dataNode(name)
    if (argument !== 'get-master-addr-by-name') return '*0\r\n'
    return `*2\r\n$9\r\n127.0.0.1\r\n$${String(port).length}\r\n${port}\r\n`
  }

/** The answer of a data node that announces `MOVING` to `port` ahead of its first `PING` reply. */
const movingTo = (port: number) => {
  const endpoint = `127.0.0.1:${port}`
  let announced = false
  return (name: string): string => {
    if (name !== 'PING') return dataNode(name)
    const push = announced
      ? ''
      : `>4\r\n$6\r\nMOVING\r\n:1\r\n:5\r\n$${endpoint.length}\r\n${endpoint}\r\n`
    announced = true
    return `${push}+PONG\r\n`
  }
}

/** A RESP3 server that answers each command and records what the client sent. */
async function recordingServer(
  answer: (name: string, argument: string) => string = dataNode
): Promise<{ port: number; sent: () => string; close: () => void }> {
  const sockets: Socket[] = []
  let received = ''
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.on('data', (data) => {
      received += data.toString()
      for (const [, name = '', argument = ''] of data.toString().matchAll(COMMANDS)) {
        socket.write(answer(name.toUpperCase(), argument.toLowerCase()))
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    port: typeof address === 'object' && address !== null ? address.port : 0,
    sent: () => received,
    close: (): void => {
      sockets.forEach((socket) => socket.destroy())
      server.close()
    }
  }
}

/** The `maintNotifications` a client was given, which the types of 6.0.0 do not name. */
const given = (client: unknown): unknown =>
  Reflect.get((client as Redis).options, 'maintNotifications')

const CONNECTION = { host: '127.0.0.1', enableReadyCheck: false }

describe('connection.maintNotifications', () => {
  // Run after a failed assertion too, so that an open socket never keeps the test process alive.
  const cleanups: Array<() => unknown> = []
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  })

  // Scenario: the host turns the notifications off, and the main and subscriber clients connect.
  // Rule: neither asks the server for them.
  it("'disabled' sends no CLIENT MAINT_NOTIFICATIONS on either client", async () => {
    const server = await recordingServer()
    const manager = new ConnectionManager(
      applyDefaults({
        connection: { ...CONNECTION, port: server.port, maintNotifications: 'disabled' }
      }),
      undefined
    )
    cleanups.push(server.close, () => manager.onApplicationShutdown())
    await manager.onModuleInit()
    const subscriber = manager.createSubscriberClient() as Redis
    cleanups.push(() => subscriber.disconnect())
    await new Promise((resolve) => subscriber.once('ready', resolve))

    expect(given(manager.getClient())).toBe('disabled')
    expect(given(subscriber)).toBe('disabled')
    expect(server.sent()).toMatch(/hello/i)
    expect(server.sent()).not.toMatch(/maint_notifications/i)
  })

  // Scenario: sentinel mode, whose client is built from the same `connection` block.
  // Rule: the opt-out reaches it.
  it('reaches a sentinel client', async () => {
    const manager = new ConnectionManager(
      applyDefaults({
        mode: 'sentinel',
        sentinel: { name: 'primary', sentinels: [{ host: '127.0.0.1', port: 1 }] },
        connection: { lazyConnect: true, maintNotifications: 'disabled' }
      }),
      undefined
    )

    cleanups.push(() => manager.onApplicationShutdown())
    const client = manager.getClient()

    expect(given(client)).toBe('disabled')
  })

  // Scenario: ioredis asks the sentinels for the master through probe clients it builds from a
  // literal, which does not carry the option. Rule: a probe asks only when the data client does.
  it.each([
    ['disabled' as const, false],
    [undefined, given(new (jest.requireActual('ioredis').Redis)({ lazyConnect: true })) === 'auto']
  ])('%s decides what a sentinel is asked', async (maintNotifications, asks) => {
    const master = await recordingServer()
    const sentinel = await recordingServer(sentinelOf(master.port))
    const manager = new ConnectionManager(
      applyDefaults({
        mode: 'sentinel',
        sentinel: { name: 'primary', sentinels: [{ host: '127.0.0.1', port: sentinel.port }] },
        connection: { enableReadyCheck: false, maintNotifications }
      } as BymaxCacheModuleOptions),
      undefined
    )
    cleanups.push(master.close, sentinel.close, () => manager.onApplicationShutdown())
    await manager.onModuleInit()

    expect(sentinel.sent()).toMatch(/get-master-addr-by-name/i)
    expect(/maint_notifications/i.test(sentinel.sent())).toBe(asks)
  })

  // Scenario: the server of a standalone client announces that it is moving to another endpoint.
  // Rule: the library's own `Connector` rules out the handoff of the driver. A command sent while the
  // driver is giving the attempt up is refused; after that the client keeps answering on its
  // connection, and no error event is reported.
  it('a MOVING notice leaves the client usable on its connection, with no error', async () => {
    const target = await recordingServer()
    const server = await recordingServer(movingTo(target.port))
    const onEvent = jest.fn()
    const manager = new ConnectionManager(
      applyDefaults({ connection: { ...CONNECTION, port: server.port } }),
      { onEvent }
    )
    cleanups.push(target.close, server.close, () => manager.onApplicationShutdown())
    await manager.onModuleInit()
    const client = manager.getClient() as Redis
    const errors = jest.fn()
    client.on('error', errors)

    // The first reply arrives together with the notice. 6.0.0 asks for no notification and ignores it.
    const driverAsks =
      given(new (jest.requireActual('ioredis').Redis)({ lazyConnect: true })) === 'auto'
    const second = client.ping().then(() => client.ping())
    await expect(second.catch((error: Error) => error.message)).resolves.toMatch(
      driverAsks ? /during a connection handoff/ : /^PONG$/
    )
    await new Promise((resolve) => setImmediate(resolve))
    await expect(client.ping()).resolves.toBe('PONG')

    expect(/maint_notifications/i.test(server.sent())).toBe(driverAsks)
    expect(target.sent()).toBe('')
    expect(errors).not.toHaveBeenCalled()
    expect(onEvent).toHaveBeenCalledWith('ready', expect.anything())
    expect(onEvent).not.toHaveBeenCalledWith('error', expect.anything())
  })

  // Scenario: the host says nothing, or says 'auto', or a failed lookup left `null`.
  // Rule: unset keeps the default of the driver; 'auto' is handed over as written.
  it.each([
    [undefined, given(new (jest.requireActual('ioredis').Redis)({ lazyConnect: true }))],
    [null, given(new (jest.requireActual('ioredis').Redis)({ lazyConnect: true }))],
    ['auto', 'auto']
  ])('%s leaves the client with the matching value', async (value, expected) => {
    const manager = new ConnectionManager(
      applyDefaults({
        connection: {
          ...CONNECTION,
          lazyConnect: true,
          maintNotifications: value as 'auto'
        }
      }),
      undefined
    )

    cleanups.push(() => manager.onApplicationShutdown())

    expect(given(manager.getClient())).toBe(expected)
  })

  // Scenario: the host writes one of the two values the library documents.
  // Rule: the boot accepts it and keeps it as written.
  it.each(['auto', 'disabled'] as const)('accepts %p', (value) => {
    const resolved = resolveOptions({ connection: { ...CONNECTION, maintNotifications: value } })

    expect(resolved.connection?.maintNotifications).toBe(value)
  })

  // Scenario: a value outside the two the library documents, 'enabled' of the driver included.
  // Rule: the boot refuses it, naming the option and the values it takes.
  it.each(['enabled', 'off', '', false, 0])('refuses %p', (value) => {
    const options = {
      connection: { ...CONNECTION, maintNotifications: value }
    } as unknown as BymaxCacheModuleOptions

    expect(() => resolveOptions(options)).toThrow(CacheException)
    expect(() => resolveOptions(options)).toThrow(
      expect.objectContaining({
        code: CACHE_ERROR_CODES.INVALID_OPTIONS,
        details: expect.objectContaining({
          option: 'connection.maintNotifications',
          reason: "connection.maintNotifications must be 'auto' or 'disabled'"
        })
      })
    )
  })
})
