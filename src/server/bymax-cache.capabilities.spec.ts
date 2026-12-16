/**
 * Unit tests for the capability contribution of this package, and its drift against the real contract of
 * `@bymax-one/nest-core`, which only the tests depend on.
 *
 * Layer: server. The contract is declared locally and never imported by the sources; these tests hold
 * the local key, version and shapes to the real ones, and pin the closed list of names.
 */
import 'reflect-metadata'

import { BymaxCoreModule } from '@bymax-one/nest-core'
import {
  BYMAX_CAPABILITY_CONTRACT_VERSION,
  BymaxCapabilityContributor
} from '@bymax-one/nest-core/capabilities'
import type {
  CapabilityContribution,
  ICapabilityContributor
} from '@bymax-one/nest-core/capabilities'
import { Injectable, Module } from '@nestjs/common'
import type { DynamicModule, INestApplicationContext, Type } from '@nestjs/common'
import { ModulesContainer, NestFactory } from '@nestjs/core'

import { version } from '../../package.json'
import { BYMAX_CACHE_OPTIONS } from './bymax-cache.constants'
import { BYMAX_CACHE_CAPABILITIES, CacheCapabilitiesContributor } from './bymax-cache.capabilities'
import type {
  CacheCapabilityContribution,
  CacheCapabilityContributor
} from './bymax-cache.capabilities'
import { BymaxCacheModule } from './bymax-cache.module'
import { resolveOptions } from './config/default-options'
import type { BymaxCacheModuleOptions } from './interfaces/cache-module-options.interface'

/** `true` when each type is assignable to the other and both list the same members. */
type SameShape<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? [keyof A] extends [keyof B]
      ? [keyof B] extends [keyof A]
        ? true
        : false
      : false
    : false
  : false

/** Compiles only while the local types and the real ones describe the same shapes. */
const SAME_SHAPES: [
  SameShape<CacheCapabilityContribution, CapabilityContribution>,
  SameShape<
    CacheCapabilityContribution['capabilities'][number],
    CapabilityContribution['capabilities'][number]
  >,
  SameShape<CacheCapabilityContributor, ICapabilityContributor>
] = [true, true, true]

/** Every metadata entry a class carries, by key. */
function metadataOf(target: object): Map<unknown, unknown> {
  return new Map(
    Reflect.getMetadataKeys(target).map((key) => [key, Reflect.getMetadata(key, target)])
  )
}

/** A contributor built from the options the module would resolve. */
function contributorFor(options: BymaxCacheModuleOptions): CacheCapabilitiesContributor {
  return new CacheCapabilitiesContributor(resolveOptions(options))
}

/** The enabled flag of each name the contribution reports. */
function flagsOf(options: BymaxCacheModuleOptions): Record<string, boolean> {
  return Object.fromEntries(
    contributorFor(options)
      .contributeCapabilities()
      .capabilities.map(({ name, isEnabled }) => [name, isEnabled])
  )
}

describe('the capability contract', () => {
  it('marks the contributor with the metadata the real decorator writes', () => {
    class Twin {}
    Injectable()(Twin)
    BymaxCapabilityContributor(BYMAX_CACHE_CAPABILITIES)(Twin)

    const own = metadataOf(CacheCapabilitiesContributor)
    const real = metadataOf(Twin)
    // The constructor parameter metadata exists only on the contributor, which injects the options.
    own.delete('design:paramtypes')
    own.delete('self:paramtypes')
    real.delete('design:paramtypes')

    expect(own).toEqual(real)
  })

  it('is written against the contract version of the real package', () => {
    const { contractVersion } = contributorFor({
      connection: { host: 'h' }
    }).contributeCapabilities()

    expect(contractVersion).toBe(BYMAX_CAPABILITY_CONTRACT_VERSION)
  })

  it('has the types of the real package', () => {
    expect(SAME_SHAPES).toEqual([true, true, true])
  })
})

describe('the contribution', () => {
  it('lists exactly the closed list of names, never public', () => {
    const contribution = contributorFor({ connection: { host: 'h' } }).contributeCapabilities()

    expect(BYMAX_CACHE_CAPABILITIES).toEqual([
      'cache',
      'cache.cluster',
      'cache.sentinel',
      'cache.events'
    ])
    expect(contribution).toEqual({
      contractVersion: 1,
      package: '@bymax-one/nest-cache',
      version,
      capabilities: [
        { name: 'cache', isEnabled: true, isPublic: false },
        { name: 'cache.cluster', isEnabled: false, isPublic: false },
        { name: 'cache.sentinel', isEnabled: false, isPublic: false },
        { name: 'cache.events', isEnabled: false, isPublic: false }
      ]
    })
  })

  it.each([
    [
      'standalone without events',
      { connection: { host: 'h' } },
      { cache: true, 'cache.cluster': false, 'cache.sentinel': false, 'cache.events': false }
    ],
    [
      'sentinel',
      { mode: 'sentinel', sentinel: { sentinels: [{ host: 's', port: 1 }], name: 'm' } },
      { cache: true, 'cache.cluster': false, 'cache.sentinel': true, 'cache.events': false }
    ],
    [
      'cluster',
      { mode: 'cluster', cluster: { nodes: [{ host: 'c', port: 1 }] } },
      { cache: true, 'cache.cluster': true, 'cache.sentinel': false, 'cache.events': false }
    ],
    [
      'events set',
      { connection: { host: 'h' }, events: {} },
      { cache: true, 'cache.cluster': false, 'cache.sentinel': false, 'cache.events': true }
    ]
  ] as [string, BymaxCacheModuleOptions, Record<string, boolean>][])(
    'reports every name, enabled per the options: %s',
    (_name, options, expected) => {
      expect(flagsOf(options)).toEqual(expected)
    }
  )

  it('is frozen at every level, as the tuple is', () => {
    const contribution = contributorFor({ connection: { host: 'h' } }).contributeCapabilities()

    expect(
      [
        BYMAX_CACHE_CAPABILITIES,
        contribution,
        contribution.capabilities,
        ...contribution.capabilities
      ].map((part) => Object.isFrozen(part))
    ).toEqual([true, true, true, true, true, true, true])
  })

  it('carries no connection detail, credential, namespace or key of the options', () => {
    const text = JSON.stringify(
      contributorFor({
        connection: { host: 'sentinel-host-7f3a', password: 'sentinel-secret-7f3a' },
        namespace: 'sentinel-ns-7f3a',
        events: {}
      }).contributeCapabilities()
    )

    expect(text).toContain('"cache.events"')
    expect(text).not.toMatch(/sentinel-/)
  })
})

describe('the registration', () => {
  it('is a provider of the module, through forRoot and forRootAsync', () => {
    const sync = BymaxCacheModule.forRoot({ connection: { host: 'h' } })
    const async = BymaxCacheModule.forRootAsync({
      useFactory: () => ({ connection: { host: 'h' } })
    })

    expect(sync.providers).toContain(CacheCapabilitiesContributor)
    expect(async.providers).toContain(CacheCapabilitiesContributor)
  })

  /** A module that provides the contributor beside the resolved options it injects. */
  function hostOf(options: BymaxCacheModuleOptions): Type {
    @Module({
      providers: [
        { provide: BYMAX_CACHE_OPTIONS, useValue: resolveOptions(options) },
        CacheCapabilitiesContributor
      ]
    })
    class Host {}
    return Host
  }

  const core = (): DynamicModule => BymaxCoreModule.forRoot({ capabilities: { enabled: true } })

  /** Boot an application from the given imports, run the check, and close it. */
  async function withApp(
    imports: (DynamicModule | Type)[],
    check: (app: INestApplicationContext) => void = () => {}
  ): Promise<void> {
    const root: Type = class Root {}
    const app = await NestFactory.createApplicationContext(
      { module: root, imports },
      { logger: false, abortOnError: false }
    )
    try {
      await app.init()
      check(app)
    } finally {
      await app.close()
    }
  }

  it('is collected by the real core, which refuses a second claim of its name', async () => {
    @BymaxCapabilityContributor(['cache'])
    @Injectable()
    class Rival implements ICapabilityContributor {
      public contributeCapabilities(): CapabilityContribution {
        return {
          contractVersion: BYMAX_CAPABILITY_CONTRACT_VERSION,
          package: 'rival',
          version: '1.0.0',
          capabilities: [{ name: 'cache', isEnabled: true }]
        }
      }
    }
    @Module({ providers: [Rival] })
    class RivalModule {}

    await withApp([hostOf({ connection: { host: 'h' } }), core()], (app) => {
      const providers = [...app.get(ModulesContainer).values()].flatMap((module) => [
        ...module.providers.values()
      ])
      expect(
        providers.some(({ instance }) => instance instanceof CacheCapabilitiesContributor)
      ).toBe(true)
    })
    await expect(
      withApp([hostOf({ connection: { host: 'h' } }), RivalModule, core()])
    ).rejects.toThrow('two capability contributors claim')
  })
})
