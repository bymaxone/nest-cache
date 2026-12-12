/**
 * Unit tests for how long the shutdown of both Redis connections may take together.
 *
 * Layer: server. Nest 12 runs the shutdown hooks one dependency level at a time and awaits each level,
 * so the Pub/Sub service, which depends on the connection manager, runs first. The subscriber's close
 * is therefore handed to the manager, which closes both at once: the whole shutdown of a server that
 * stopped answering takes one `shutdownTimeoutMs`, not one per connection.
 */
import { EventEmitter } from 'node:events'

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BymaxCacheModule } from '../bymax-cache.module'
import { PubSubService } from '../services/pubsub.service'
import { ConnectionManager, handOverClose, openHandover } from './connection.manager'

import type { INestApplicationContext } from '@nestjs/common'

// Hoisted registry the mock factory fills with every client the module opens: main first.
var clients: ScriptedClient[]

interface ScriptedClient extends EventEmitter {
  status: string
  quit: jest.Mock
  disconnect: jest.Mock
  subscribe: jest.Mock
}

jest.mock('ioredis', () => {
  class FakeRedis extends EventEmitter implements ScriptedClient {
    status = 'ready'
    quit = jest.fn().mockResolvedValue('OK')
    disconnect = jest.fn()
    subscribe = jest.fn().mockResolvedValue(1)
    unsubscribe = jest.fn().mockResolvedValue(1)
    constructor() {
      super()
      clients.push(this)
    }
  }
  return require('../../test-helpers/ioredis-module').ioredisModule(FakeRedis, FakeRedis)
})

beforeEach(() => {
  clients = []
})

afterEach(() => {
  jest.restoreAllMocks()
})

/** Boots the module over the scripted client, with a subscriber when asked for. */
async function boot(subscribe: boolean): Promise<INestApplicationContext> {
  const moduleRef = await Test.createTestingModule({
    imports: [BymaxCacheModule.forRoot({ connection: { host: 'h' }, namespace: 'handover' })]
  }).compile()
  const app = await moduleRef.init()
  if (subscribe) {
    await app.get(PubSubService).subscribe('news', () => undefined)
  }
  return app
}

/** The main client and the subscriber of a booted app. */
function both(): [ScriptedClient, ScriptedClient] {
  const [main, subscriber] = clients
  if (!main || !subscriber) throw new Error('expected a main client and a subscriber')
  return [main, subscriber]
}

/** A quit the test answers when it chooses. */
function heldQuit(client: ScriptedClient): () => void {
  let answer: (value: string) => void = () => undefined
  client.quit.mockReturnValue(
    new Promise<string>((resolve) => {
      answer = resolve
    })
  )
  return () => answer('OK')
}

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('shutdown of the main client and the subscriber together', () => {
  /** Both quits are sent before either one is answered, so their deadlines run at the same time. */
  it('asks both clients to quit before either has answered', async () => {
    const app = await boot(true)
    const [main, subscriber] = both()
    const answerMain = heldQuit(main)
    const answerSubscriber = heldQuit(subscriber)

    const closing = app.close()
    await turn()

    expect(subscriber.quit).toHaveBeenCalledTimes(1)
    expect(main.quit).toHaveBeenCalledTimes(1)
    answerMain()
    answerSubscriber()
    await closing
  })

  /** The shutdown is not over until the handed-over close is. */
  it('does not finish before the subscriber has closed', async () => {
    const app = await boot(true)
    const [, subscriber] = both()
    const answer = heldQuit(subscriber)
    let closed = false

    const closing = app.close().then(() => {
      closed = true
    })
    await turn()
    expect(closed).toBe(false)
    answer()
    await closing

    expect(closed).toBe(true)
  })

  /** With no subscription there is nothing to hand over, and the main client closes on its own. */
  it('closes the main client when nothing subscribed', async () => {
    const app = await boot(false)

    await app.close()

    expect(clients).toHaveLength(1)
    expect(clients[0]?.quit).toHaveBeenCalledTimes(1)
  })

  /** A manager alone, as `createConnectionManager` hosts it, closes with no Pub/Sub service at all. */
  it('closes the main client of a manager with no Pub/Sub service', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [BymaxCacheModule.forRoot({ connection: { host: 'h' }, namespace: 'handover' })]
    }).compile()
    const manager = moduleRef.get(ConnectionManager)
    await manager.onModuleInit()

    await manager.onApplicationShutdown()

    expect(clients[0]?.quit).toHaveBeenCalledTimes(1)
  })

  /**
   * A subscriber close that rejects is still reported, and the main client closes all the same. The
   * main quit is held for a turn: the rejection must not go unhandled while the manager waits.
   */
  it('closes the main client when the subscriber close rejects', async () => {
    const logged = jest.spyOn(Logger, 'error').mockImplementation(() => undefined)
    const app = await boot(true)
    const [main, subscriber] = both()
    const answerMain = heldQuit(main)
    Object.defineProperty(subscriber, 'status', {
      get: () => {
        throw new Error('status unavailable')
      }
    })

    const closing = app.close()
    await turn()
    answerMain()
    await closing

    expect(main.quit).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'status unavailable' }),
      expect.any(String)
    )
  })

  /** A Pub/Sub hook that fails before it hands anything over leaves the main client's close alone. */
  it('closes the main client when the Pub/Sub shutdown hook throws', async () => {
    jest.spyOn(Logger, 'error').mockImplementation(() => undefined)
    jest
      .spyOn(PubSubService.prototype, 'onApplicationShutdown')
      .mockRejectedValue(new Error('hook failed'))
    const app = await boot(true)
    const [main] = both()

    await app.close()

    expect(main.quit).toHaveBeenCalledTimes(1)
  })

  /** Run after the manager's hook, the Pub/Sub hook has nobody to hand to and waits for itself. */
  it('waits for its own close when the manager has already shut down', async () => {
    const app = await boot(true)
    const [, subscriber] = both()
    const answer = heldQuit(subscriber)
    openHandover(app.get(ConnectionManager))
    await app.get(ConnectionManager).onApplicationShutdown()
    let closed = false

    const closing = app
      .get(PubSubService)
      .onApplicationShutdown()
      .then(() => {
        closed = true
      })
    await turn()
    expect(closed).toBe(false)
    answer()
    await closing

    expect(closed).toBe(true)
  })

  /** An application may substitute the exported manager; announcing the shutdown must not fail on it. */
  it('announces the shutdown to a substituted connection manager without an error', async () => {
    const logged = jest.spyOn(Logger, 'error').mockImplementation(() => undefined)
    const moduleRef = await Test.createTestingModule({
      imports: [BymaxCacheModule.forRoot({ connection: { host: 'h' }, namespace: 'handover' })]
    })
      .overrideProvider(ConnectionManager)
      .useValue({})
      .compile()
    const app = await moduleRef.init()

    await app.close()

    expect(logged).not.toHaveBeenCalled()
  })

  /** Outside an announced shutdown nobody would await a handed close, and one is all it takes. */
  it('takes one handed-over close, and only once the shutdown is announced', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [BymaxCacheModule.forRoot({ connection: { host: 'h' }, namespace: 'handover' })]
    }).compile()
    const manager = moduleRef.get(ConnectionManager)
    await manager.onModuleInit()
    const done = async (): Promise<void> => undefined

    expect(handOverClose(manager, done())).toBe(false)
    openHandover(manager)

    expect(handOverClose(manager, done())).toBe(true)
    expect(handOverClose(manager, done())).toBe(false)
    await manager.onApplicationShutdown()
  })
})
