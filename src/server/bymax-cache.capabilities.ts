/**
 * What this package says about itself to a host that collects capability contributions: the closed
 * list of names, and the contributor the module registers.
 *
 * Layer: server. The contract is declared here and not imported, so the published package depends
 * on no other for it, at run time or in its declarations. A spec holds these declarations to the
 * real ones of `@bymax-one/nest-core`, which only the tests depend on.
 *
 * The root module reports what its own options decide. The `./admin`, `./observability`,
 * `./rate-limit` and `./idempotency` subpaths are imported by the host and not configured here, so
 * the root cannot observe them and does not report them.
 */
import { Inject, Injectable, SetMetadata } from '@nestjs/common'

import { BYMAX_CACHE_OPTIONS } from './bymax-cache.constants'
import type { ResolvedOptions } from './config/resolved-options'

/** The version of this package, which the build writes in. */
declare const __PACKAGE_VERSION__: string

/**
 * Every capability name this package can contribute. The list is closed: it is never built from
 * configuration, a tenant, a route or any other runtime string.
 */
export const BYMAX_CACHE_CAPABILITIES = Object.freeze([
  'cache',
  'cache.cluster',
  'cache.sentinel',
  'cache.events'
] as const)

/** The metadata key a host reads to find a contributor. */
const CONTRIBUTOR_METADATA = 'bymax-one:capability-contributor'

/** The revision of the contract the contribution is written against. */
const CONTRACT_VERSION = 1

/** One feature a package reports. */
export interface CacheCapabilityEntry {
  readonly name: string
  readonly isEnabled: boolean
  readonly isPublic?: boolean
}

/** What one contributor says about itself. */
export interface CacheCapabilityContribution {
  readonly contractVersion: typeof CONTRACT_VERSION
  readonly package: string
  readonly version: string
  readonly capabilities: readonly CacheCapabilityEntry[]
}

/** A provider that contributes capabilities. */
export interface CacheCapabilityContributor {
  contributeCapabilities(): CacheCapabilityContribution
}

/** Whether each name is on, from the resolved options. Nothing else of the options is read. */
function enabledBy(
  options: ResolvedOptions
): Record<(typeof BYMAX_CACHE_CAPABILITIES)[number], boolean> {
  return {
    cache: true,
    'cache.cluster': options.mode === 'cluster',
    'cache.sentinel': options.mode === 'sentinel',
    'cache.events': options.events != null
  }
}

/**
 * Contributes the capabilities of this package. Every name is reported, enabled or not, and none is
 * public: nothing here decides what a browser renders, and a switched-off name would otherwise
 * read as a missing control.
 */
@SetMetadata(CONTRIBUTOR_METADATA, BYMAX_CACHE_CAPABILITIES)
@Injectable()
export class CacheCapabilitiesContributor implements CacheCapabilityContributor {
  private readonly contribution: CacheCapabilityContribution

  /**
   * Builds the contribution once. Only the names and flags are kept: no connection detail,
   * credential, namespace or key of the options can reach it.
   *
   * @param options - The resolved module options.
   */
  public constructor(@Inject(BYMAX_CACHE_OPTIONS) options: ResolvedOptions) {
    const enabled = enabledBy(options)
    this.contribution = Object.freeze({
      contractVersion: CONTRACT_VERSION,
      package: '@bymax-one/nest-cache',
      version: __PACKAGE_VERSION__,
      capabilities: Object.freeze(
        BYMAX_CACHE_CAPABILITIES.map((name) =>
          Object.freeze({ name, isEnabled: enabled[name], isPublic: false })
        )
      )
    })
  }

  /**
   * Say what this package provides. It is synchronous and never throws.
   *
   * @returns The same frozen contribution on every call.
   */
  public contributeCapabilities(): CacheCapabilityContribution {
    return this.contribution
  }
}
