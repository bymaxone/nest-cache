/**
 * Range checks of the timer options: the connect, command and maintenance-relaxed timeouts.
 *
 * Layer: server. Node's `setTimeout` stores `NaN`, an infinity or a delay above 2^31-1 ms as 1 ms,
 * so a timer option outside that range would fire at once instead of waiting.
 */
import {
  MAX_TIMER_DELAY_MS,
  MIN_COMMAND_TIMEOUT_MS,
  MIN_CONNECT_TIMEOUT_MS
} from '../constants/default-timeouts'
import { isUnset } from './is-unset'
import { refuseOption } from './refuse-option'

/** The timers of one option group that {@link requireTimers} checks. */
export interface TimerOptions {
  readonly connectTimeout?: number | null | undefined
  readonly commandTimeout?: number | null | undefined
  readonly maintRelaxedCommandTimeout?: unknown
  readonly maintRelaxedSocketTimeout?: unknown
}

/**
 * Validates the connect, command and maintenance-relaxed timers of one option group.
 *
 * @param group - The group's path, prefixed to each option name in the error.
 * @param source - The group's options; `undefined` or `null` means the group is absent.
 * @throws {CacheException} `INVALID_OPTIONS` when a timer is out of range.
 */
export function requireTimers(group: string, source: TimerOptions | null | undefined): void {
  requireTimerDelay(`${group}.connectTimeout`, source?.connectTimeout, MIN_CONNECT_TIMEOUT_MS)
  requireTimerDelay(`${group}.commandTimeout`, source?.commandTimeout, MIN_COMMAND_TIMEOUT_MS)
  requireRelaxedTimeout(`${group}.maintRelaxedCommandTimeout`, source?.maintRelaxedCommandTimeout)
  requireRelaxedTimeout(`${group}.maintRelaxedSocketTimeout`, source?.maintRelaxedSocketTimeout)
}

/**
 * Refuses a maintenance-relaxed timeout that the timer would not honour. During a maintenance window
 * ioredis arms a timer with the larger of this value and the ordinary timeout, and `setTimeout` stores
 * `NaN`, an infinity or a delay above 2^31-1 ms as 1 ms: the option meant to lengthen the timeout
 * would make every command and the socket time out at once. A value that is not a number is refused
 * as well. A negative value, which the larger of the two discards, and a fraction are accepted.
 *
 * @param option - The option's full name, group prefix included, echoed in the error details.
 * @param value - The configured delay in milliseconds; `undefined` or `null` means the option is unset.
 * @throws {CacheException} `INVALID_OPTIONS` when the value is not a finite number up to 2^31-1.
 */
function requireRelaxedTimeout(option: string, value: unknown): void {
  if (!isUnset(value) && !(Number.isFinite(value) && (value as number) <= MAX_TIMER_DELAY_MS)) {
    refuseOption(option, 'not a valid timer delay', value, { max: MAX_TIMER_DELAY_MS })
  }
}

/**
 * Rejects a timeout that is not an integer, that `setTimeout` would not honour or that is below its
 * minimum: `NaN`, an infinity, a delay above 2^31-1 ms or a delay below 1 ms is stored as 1 ms, so the
 * timer fires at once.
 *
 * @param option - The option's full name, group prefix included, echoed in the error details.
 * @param value - The configured delay in milliseconds; `undefined` or `null` means the option is unset.
 * @param min - The smallest accepted delay.
 * @throws {CacheException} `INVALID_OPTIONS` when the value is not a finite integer within range or is below `min`.
 */
export function requireTimerDelay(
  option: string,
  value: number | null | undefined,
  min: number
): void {
  if (isUnset(value)) {
    return
  }
  if (!Number.isInteger(value) || value > MAX_TIMER_DELAY_MS) {
    refuseOption(option, 'not a valid timer delay', value, { max: MAX_TIMER_DELAY_MS })
  }
  if (value < min) {
    refuseOption(option, 'too low', value, { min })
  }
}
