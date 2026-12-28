/**
 * Which tick of a game the tools look at, and whether they stopped the game for it. A game has one cursor, so whoever
 * moves it, everyone sees the same tick.
 */
import { hostOf, type Source, tickOf } from "./source.js"
import type { Tracked } from "./tracking.js"

export type Cursor = ReturnType<typeof cursorOf>

/** Who moved it last: a person in the panel, or an agent. Each lets go only of what it holds itself. */
export type Hand = "panel" | "agent"

export function cursorOf(source: Source, tracked: Tracked) {
  const clock = hostOf(source)?.clock
  let held: number | undefined
  /** Whether the page draws an earlier tick because of this cursor. */
  let rewound = false
  /** Whether the game stands still because of this cursor. */
  let stopped = false
  let undrawn = false
  let hand: Hand | undefined
  let moves = 0

  /** The held tick. A bare session runs on, and when the window has left the tick behind, the oldest one takes over. */
  function where() {
    if (held !== undefined) held = Math.max(held, tracked.oldest ?? held)
    return held
  }
  const newest = () => tracked.latest < 0 ? tickOf(source) : tracked.latest
  const entryAt = (tick: number) => tracked.entries().find(entry => entry.tick === tick)

  /** Stop the page and draw its sessions as the held tick left them. */
  function draw() {
    moves++
    undrawn = false
    if (clock === undefined) return
    const past = held !== undefined && held < newest() ? entryAt(held)?.commits : undefined
    rewound = past !== undefined
    stopped = true
    try {
      clock.pause(past)
    } catch {
      clock.pause()
      undrawn = true
    }
  }

  function follow() {
    moves++
    held = undefined
    rewound = false
    stopped = false
    undrawn = false
    hand = undefined
  }

  /** Stop at a tick of the window, or where it is now. It stays where it is for a tick that the window does not hold. */
  function hold(by: Hand, tick = where() ?? newest()) {
    hand = by
    const found = entryAt(tick) !== undefined
    held = found ? tick : where() ?? newest()
    draw()
    return found
  }

  /** Run this many ticks after the newest one, and stand still again. They run with the next frames of the page. */
  function run(by: Hand, ticks: number) {
    hand = by
    held = undefined
    draw()
    for (let i = 0; i < ticks; i++) clock?.step()
  }

  /** Go on, also when another tool stopped the game. */
  function resume() {
    follow()
    clock?.resume()
  }

  return {
    /** The tick it is held on, or `undefined` while it follows the newest one. */
    get held() { return where() },
    /** Whether the game stands still, or for a bare session, whether its window does. */
    get paused() { return held !== undefined || (clock?.paused ?? false) },
    /** Whether the page could not draw the held tick, and shows the newest one. */
    get undrawn() { return undrawn },
    /** Counts how often it moved, for a tool that shows it. */
    get moves() { return moves },
    hold,
    run,
    resume,
    /** One tick back or forward. After the newest one, a page runs one more. A bare session has no clock to ask. */
    step(by: Hand, way: 1 | -1) {
      const tick = (where() ?? newest()) + way
      if (way === 1 && clock !== undefined && entryAt(tick) === undefined) run(by, 1)
      else hold(by, tick)
    },
    /** Follow the newest tick after the window was cleared. A game that stands still goes on standing still. */
    clear() {
      held = undefined
      if (rewound) draw()
      else moves++
    },
    /** Let go of the game, or only when this hand holds it. One that another tool stopped stays as it is. */
    release(by?: Hand) {
      if (by !== undefined && hand !== undefined && hand !== by) return
      if (stopped) resume()
      else follow()
    }
  }
}
