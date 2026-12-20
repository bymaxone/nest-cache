/**
 * The audit hook of the administration surface.
 *
 * Layer: admin. A reveal returns a stored value to whoever calls it, and the service does not know
 * who asked. With a sink configured, a reveal that cannot be recorded is refused, so "every reveal
 * is recorded" is a property of the wiring and not a convention each application must remember.
 */

/** The operator behind a call, as the application identifies them. */
export interface CacheAdminActor {
  /**
   * The application's identifier of the operator. Opaque: never an e-mail address or a display
   * name, which would copy personal data into every audit record.
   */
  readonly id: string
  /** The tenant the operator acts for, when the application is multi-tenant. */
  readonly tenantId?: string
}

/** What a recorded reveal says. It never carries the value, a fragment of it, its size or its type. */
export interface CacheAdminAuditEvent {
  /** The operation recorded. */
  readonly action: 'reveal'
  /** The scope the caller named. */
  readonly scopeId: string
  /** The key the caller named. */
  readonly key: string
  /** Who asked. */
  readonly actor: CacheAdminActor
  /** ISO 8601, by the reading host's clock. */
  readonly at: string
  /** What the reveal returned: the value, a refusal, or nothing because the key is absent. */
  readonly outcome: 'revealed' | 'withheld' | 'missing'
}

/** Where reveals are recorded. */
export interface ICacheAdminAuditSink {
  /**
   * Records one event, within `auditTimeoutMs`. For a `revealed` outcome a throw, a rejection or no
   * answer in time discards the value and ends
   * the call with `AUDIT_FAILED`; for `withheld` and `missing`, where no value left the store, it
   * is swallowed.
   *
   * @param event - What happened.
   */
  record(event: CacheAdminAuditEvent): void | Promise<void>
}

/** The caller context of a reveal. */
export interface CacheAdminRevealContext {
  /** Who asked; required when a sink is configured. */
  readonly actor: CacheAdminActor
}
