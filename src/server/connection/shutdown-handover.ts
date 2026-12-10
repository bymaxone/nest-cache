/**
 * Announces an application shutdown to the connection manager.
 *
 * Layer: server. Nest runs every `beforeApplicationShutdown` hook before any
 * `onApplicationShutdown` one, so from here on a close handed to the manager has a hook still to
 * come that awaits it. Registered by the module and not exported.
 */
import { Inject, Injectable } from '@nestjs/common'
import type { BeforeApplicationShutdown } from '@nestjs/common'

import { ConnectionManager, openHandover } from './connection.manager'

/** Opens the manager's handover when the application begins to shut down. */
@Injectable()
export class ShutdownHandover implements BeforeApplicationShutdown {
  constructor(@Inject(ConnectionManager) private readonly connection: ConnectionManager) {}

  beforeApplicationShutdown(): void {
    openHandover(this.connection)
  }
}
