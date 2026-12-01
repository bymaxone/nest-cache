/**
 * Default namespace and key-separator values.
 *
 * Layer: server. Applied by `applyDefaults` when the consumer omits the
 * corresponding option. Kept separate from timeout defaults so each concern has
 * a single, greppable home.
 */

import { literal } from '../../shared/constants/literal'

/** Default global namespace when the consumer does not override it. */
export const DEFAULT_NAMESPACE = literal('app')

/** Default separator between namespace/prefix/id segments. */
export const DEFAULT_KEY_SEPARATOR = literal(':')

/**
 * Default key composition: parts are joined as given, so a host that does nothing keeps every key
 * it wrote under an earlier release.
 */
export const DEFAULT_KEY_ESCAPING = 'legacy'

/**
 * The port Redis listens on when a connection URL does not name one.
 *
 * Shared by the URL parser that builds connect options and by the admin surface
 * that reports the effective endpoint, so the two cannot drift into disagreeing
 * about where this deployment actually connects.
 */
export const DEFAULT_REDIS_PORT = 6379
