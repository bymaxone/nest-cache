/**
 * Contract tests of `connection.maintRelaxedCommandTimeout` and `connection.maintRelaxedSocketTimeout`,
 * against the REAL ioredis class.
 *
 * Layer: server. From 6.1.0 ioredis relaxes the command and socket timeouts while the server announces
 * a maintenance window, to the larger of the ordinary timeout and the relaxed one. Standalone and
 * sentinel clients are built from the `connection` block, so both must carry the two options.
 */
import { createServer, type Socket } from 'node:net'

import type { Redis } from 'ioredis'

import { applyDefaults, resolveOptions } from '../config/default-options'
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import type { BymaxCacheModuleOptions } from '../interfaces/cache-module-options.interface'
import { ConnectionManager } from './connection.manager'

/** The first word of each command of a chunk. */
const COMMANDS = /\*\d+\r\n\$\d+\r\n([A-Za-z]+)\r\n/g

/** A RESP3 server that opens a maintenance window with its `PING` reply and never answers a `GET`. */
async function migratingServer(): Promise<{ port: number; close: () => void }> {
  const sockets: Socket[] = []
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.on('data', (data) => {
      for (const [, name = ''] of data.toString().matchAll(COMMANDS)) {
        const command = name.toUpperCase()
        if (command === 'HELLO') socket.write('%1\r\n$5\r\nproto\r\n:3\r\n')
        else if (command === 'PING') socket.write('>3\r\n$9\r\nMIGRATING\r\n:1\r\n:15\r\n+PONG\r\n')
        else if (command !== 'GET') socket.write('+OK\r\n')
      }
    })
  })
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

/** The value of `option` a client was given, which the types of 6.0.0 do not name. */
const given = (client: unknown, option: string): unknown =>
  Reflect.get((client as Redis).options, option)

const OPTIONS = ['maintRelaxedCommandTimeout', 'maintRelaxedSocketTimeout'] as const

describe('connection.maintRelaxedCommandTimeout and connection.maintRelaxedSocketTimeout', () => {
  // Run after a failed assertion too, so that an open socket never keeps the test process alive.
  const cleanups: Array<() => unknown> = []
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  })

  // Scenario: the host sets both options on a standalone connection.
  // Rule: the main and the subscriber clients are built with them.
  it('reach the standalone clients', () => {
    const manager = new ConnectionManager(
      applyDefaults({
        connection: {
          lazyConnect: true,
          maintRelaxedCommandTimeout: 12_345,
          maintRelaxedSocketTimeout: 23_456.5
        }
      }),
      undefined
    )
    cleanups.push(() => manager.onApplicationShutdown())
    const subscriber = manager.createSubscriberClient()
    cleanups.push(() => (subscriber as Redis).disconnect())

    for (const client of [manager.getClient(), subscriber]) {
      expect(given(client, 'maintRelaxedCommandTimeout')).toBe(12_345)
      expect(given(client, 'maintRelaxedSocketTimeout')).toBe(23_456.5)
    }
  })

  // Scenario: sentinel mode, whose client is built from the same `connection` block.
  // Rule: the options reach it.
  it('reach a sentinel client', () => {
    const manager = new ConnectionManager(
      applyDefaults({
        mode: 'sentinel',
        sentinel: { name: 'primary', sentinels: [{ host: '127.0.0.1', port: 1 }] },
        connection: {
          lazyConnect: true,
          maintRelaxedCommandTimeout: 12_345,
          maintRelaxedSocketTimeout: 23_456
        }
      }),
      undefined
    )
    cleanups.push(() => manager.onApplicationShutdown())
    const client = manager.getClient()

    expect(given(client, 'maintRelaxedCommandTimeout')).toBe(12_345)
    expect(given(client, 'maintRelaxedSocketTimeout')).toBe(23_456)
  })

  // Scenario: the host leaves both options unset.
  // Rule: the client keeps the default of the installed driver, as a client built without them does.
  it.each(OPTIONS)('%s unset keeps the driver default', (option) => {
    const manager = new ConnectionManager(
      applyDefaults({ connection: { lazyConnect: true } }),
      undefined
    )
    cleanups.push(() => manager.onApplicationShutdown())
    const plain = new (jest.requireActual('ioredis').Redis)({ lazyConnect: true }) as Redis

    expect(given(manager.getClient(), option)).toBe(given(plain, option))
  })

  // Scenario: a server opens a maintenance window, then leaves a command unanswered.
  // Rule: the command times out after the relaxed timeout the host set, which the error names.
  // ioredis 6.0.0, the floor of the peer range, has no maintenance windows: the ordinary timeout applies.
  it('a command in a maintenance window times out after the relaxed timeout', async () => {
    const server = await migratingServer()
    const manager = new ConnectionManager(
      applyDefaults({
        connection: {
          host: '127.0.0.1',
          port: server.port,
          enableReadyCheck: false,
          commandTimeout: 20,
          maintRelaxedCommandTimeout: 150
        }
      }),
      undefined
    )
    cleanups.push(server.close, () => manager.onApplicationShutdown())
    await manager.onModuleInit()
    const client = manager.getClient()
    await client.ping()

    const error: unknown = await client.get('k').catch((rejection: unknown) => rejection)

    const { version } = require('ioredis/package.json') as { version: string }
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(
      version.startsWith('6.0.')
        ? 'Command timed out'
        : 'Command timed out during server maintenance (relaxed timeout: 150ms)'
    )
  })

  // Scenario: the boot reads the options through the snapshot of the `connection` block.
  // Rule: a value the timer would store as 1 ms is refused there, naming the option.
  it.each(OPTIONS)('%s is checked by the boot', (option) => {
    const options = {
      connection: { host: '127.0.0.1', [option]: Infinity }
    } as unknown as BymaxCacheModuleOptions

    expect(() => resolveOptions(options)).toThrow(
      expect.objectContaining({
        code: CACHE_ERROR_CODES.INVALID_OPTIONS,
        details: expect.objectContaining({ option: `connection.${option}` })
      })
    )
  })
})
