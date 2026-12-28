/**
 * Every running game, with what the tools keep of each: its window of ticks, the tick they look at, and what it logged.
 *
 * It is made once and has no user interface, so everything that shows or reads the games agrees on them.
 */
import type { Inspect } from "arcadekit/inspect"
import { type Cursor, cursorOf } from "./cursor.js"
import { type Log, logs } from "./logs.js"
import { nameOf, type Source } from "./source.js"
import { sizeOf, track, type Tracked, type TrackOptions } from "./tracking.js"

/** What is kept of a game that the tools can read. */
export interface Kept {
  readonly tracked: Tracked
  readonly cursor: Cursor
  readonly logs: () => readonly Log[]
  /** Forget all of it and follow the newest tick. */
  readonly clear: () => void
}

/** A running game. It is tracked from the moment it registers, whether a tool shows it or not. */
export interface Game {
  readonly source: Source
  /** What the tools call it. No other game has this name, and it stays the same when others come and go. */
  readonly name: string
  /** What is kept of it, or why the tools failed on it. */
  kept: Kept | { readonly broken: string }
}

/** Hears which games there are. */
export interface Listener {
  readonly came: (game: Game) => void
  /** A game is over. The rest are those that came after it, then those before. What is kept of it goes after this. */
  readonly left: (game: Game, rest: readonly Game[]) => void
}

/** The name, or when another game has it, the name with the first number that is free. */
function distinct(name: string, games: ReadonlySet<Game>): string {
  const taken = new Set([...games].map(game => game.name))
  let found = name
  for (let n = 2; taken.has(found); n++) found = name + " " + n
  return found
}

export function games(options: TrackOptions, { came, left }: Listener) {
  sizeOf(options)
  /** In the order in which they came. */
  const all = new Set<Game>()
  const heard = logs()
  let stopped = false

  function keep(game: Game): Kept {
    const tracked = track(game.source, {
      ...options, log: true, logs: { claim: (home, at, tick) => heard.claim(home, { game, at, tick }), rewind: heard.rewind }
    })
    const cursor = cursorOf(game.source, tracked)
    return {
      tracked, cursor,
      logs: () => heard.read(game),
      clear() {
        tracked.clear()
        heard.clear(game)
        cursor.clear()
      }
    }
  }

  function close({ kept }: Game) {
    if ("broken" in kept) return
    kept.cursor.release()
    kept.tracked.close()
  }

  /** Give up on a game, which runs on without the tools. */
  function fail(game: Game, cause: unknown) {
    try {
      close(game)
    } catch {
      // It has let go of the game by now. What it could not read is why it failed.
    }
    game.kept = { broken: cause instanceof Error ? cause.message : String(cause) }
  }

  const sources: Inspect.Sources = {
    logger: heard.logger,
    register(source, name) {
      if (stopped) return () => {}
      const game: Game = { source, name: distinct(name ?? nameOf(source), all), kept: { broken: "" } }
      try {
        game.kept = keep(game)
      } catch (cause) {
        fail(game, cause)
      }
      all.add(game)
      came(game)
      return () => {
        if (!all.has(game)) return
        const order = [...all], index = order.indexOf(game)
        all.delete(game)
        left(game, [...order.slice(index + 1), ...order.slice(0, index)])
        close(game)
      }
    }
  }

  return {
    all: all as ReadonlySet<Game>,
    sources,
    fail,
    /** What every game logged, the ones that are over too. */
    logs: () => heard.read(),
    stop() {
      stopped = true
      for (const game of all) close(game)
      all.clear()
    }
  }
}
