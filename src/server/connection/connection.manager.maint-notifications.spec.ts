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

/** A RESP3 server that answers the handshake and records what the client sent. */
async function recordingServer(): Promise<{ port: number; sent: () => string; close: () => void }> {
  const sockets: Socket[] = []
  let received = ''
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.on('data', (data) => {
      received += data.toString()
      for (const [, name] of data.toString().matchAll(/\*\d+\r\n\$\d+\r\n([A-Za-z]+)\r\n/g)) {
        socket.write(name?.toUpperCase() === 'HELLO' ? '%1\r\n$5\r\nproto\r\n:3\r\n' : '+OK\r\n')
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    port: typeof address === 'object' && address !== null ? address.port : 0,
    sent: () => received,
    close: () => {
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

  // Scenario: a value outside the two the library documents, 'enabled' of the driver included.
  // Rule: the boot refuses it, naming the option.
  it.each(['enabled', 'off', '', false, 0])('refuses %p', (value) => {
    const options = {
      connection: { ...CONNECTION, maintNotifications: value }
    } as unknown as BymaxCacheModuleOptions

    expect(() => resolveOptions(options)).toThrow(CacheException)
    expect(() => resolveOptions(options)).toThrow(
      expect.objectContaining({
        code: CACHE_ERROR_CODES.INVALID_OPTIONS,
        details: expect.objectContaining({ option: 'connection.maintNotifications' })
      })
    )
  })
})
