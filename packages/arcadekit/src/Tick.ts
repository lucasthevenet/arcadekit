export interface Fixed {
  readonly hz: number
  readonly dt: number
}

/**
 * Choose a fixed number of simulation steps per second. A node reads the `1 / hz` seconds of a tick from
 * `Node.delta`.
 *
 * @throws RangeError if the rate is not an integer between 1 and 1,000,000.
 *
 * @example
 * ```ts
 * import { Tick } from "arcadekit"
 *
 * const clock = Tick.fixed(60)
 * console.log(clock.dt === 1 / 60) // true
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function fixed(hz: number): Fixed {
  if (!Number.isSafeInteger(hz) || hz < 1 || hz > 1_000_000) {
    throw new RangeError("Tick rate must be an integer between 1 and 1,000,000 Hz")
  }
  return Object.freeze({ hz, dt: 1 / hz })
}

export interface Options {
  readonly maxSteps?: number
  readonly backlog?: "retain" | "discard"
}

const unit = 1_000_000

/**
 * Convert absolute, monotonic timestamps in milliseconds to fixed steps. The first timestamp sets the origin. Call `reset` after a suspension so the hidden interval does not advance play.
 *
 * By default each call returns at most five steps and discards any excess. Choose `backlog: "retain"` to catch up later.
 *
 * `due` is the timestamp at which the first of the steps was due, or the next one when there is none.
 *
 * @example
 * ```ts
 * import { Tick } from "arcadekit"
 *
 * const driver = Tick.driver(Tick.fixed(50))
 * driver.advance(1000)
 * const frame = driver.advance(1050)
 * console.log(frame.steps, frame.alpha) // 2, 0.5
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function driver(clock: Fixed, options: Options = {}) {
  const limit = options.maxSteps ?? 5
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Expected a positive step limit")
  let previous: number | undefined
  let remainder = 0

  return {
    reset() {
      previous = undefined
      remainder = 0
    },
    advance(milliseconds: number) {
      // Rounding a delta on every frame introduces drift. Round the absolute endpoints once.
      const now = Math.round(milliseconds * 1000)
      if (!Number.isSafeInteger(now) || now < (previous ?? 0)) {
        throw new RangeError("Expected a monotonic, nonnegative timestamp")
      }
      // A step that is dropped comes after those that run, so it does not change when the first one was due.
      const due = ((previous ?? now) + (unit - remainder) / clock.hz) / 1000
      const total = remainder + (now - (previous ?? now)) * clock.hz
      if (!Number.isSafeInteger(total)) throw new RangeError("Clock accumulator overflow")
      previous = now
      const passed = Math.floor(total / unit)
      const steps = Math.min(limit, passed)
      const pending = passed - steps
      const dropped = options.backlog === "retain" ? 0 : pending
      remainder = total - (steps + dropped) * unit
      return { due, steps, dropped, backlog: pending - dropped, alpha: Math.min(1, remainder / unit) }
    }
  }
}
