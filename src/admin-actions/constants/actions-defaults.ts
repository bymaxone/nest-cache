/**
 * Defaults and bounds of the removal surface.
 *
 * Layer: admin-actions.
 */

/** Keys one `UNLINK` carries. Bounds the command the server runs, and what a request holds at once. */
export const DEFAULT_UNLINK_BATCH_LIMIT = 100

/** Largest `unlinkBatchLimit` accepted. */
export const MAX_UNLINK_BATCH_LIMIT = 10_000

/** `SCAN` round trips one `invalidatePrefix` request may spend before it answers with a cursor. */
export const DEFAULT_INVALIDATE_ROUNDS_LIMIT = 100

/** Largest `invalidateRoundsLimit` accepted. */
export const MAX_INVALIDATE_ROUNDS_LIMIT = 10_000

/** Longest `subPrefix`, in UTF-16 code units. */
export const MAX_SUB_PREFIX_LENGTH = 256
