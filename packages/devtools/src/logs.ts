/**
 * What the games logged: one bounded list for all of them, so what a game said last is still there when it is over.
 *
 * A node logs while its game is still being made, before a tool knows that game. So an entry keeps the page or the
 * session it is from, and finds the name and the timeline of its game once there is one.
 */
import * as Logger from "effect/Logger"
import type * as LogLevel from "effect/LogLevel"
import { Inspect } from "arcadekit/inspect"

/** One entry that a game, or what runs it, logged. */
export interface Log {
  /** Counts up over all the games, in the order in which they logged. */
  readonly id: number
  /** When it was logged, in milliseconds since 1970. The clock of a match is not the one on the wall. */
  readonly time: number
  readonly level: LogLevel.LogLevel
  /** What was logged, or a list when it was more than one thing. */
  readonly message: unknown
  /** The failure that was logged with it, as text. */
  readonly cause: string | undefined
  readonly annotations: Readonly<Record<string, unknown>>
  /** The game, by its name in the tools. What no node logged is of no game, and neither is a game that never started. */
  readonly game: string | undefined
  /** The session it happened in, by the path of the node that holds it. The page and a bare session are at the empty path. */
  readonly at: string
  /** The node that logged it. */
  readonly node: { readonly id: number; readonly path: string; readonly type: string } | undefined
  /** The tick in the timeline of its game. */
  readonly tick: number | undefined
}

/** Where a page or a session is among the games. */
export interface Place {
  readonly game: { readonly name: string }
  readonly at: string
  /** The tick in the timeline of the game that a tick of this session, by its own count, is part of. */
  readonly tick: (own: number) => number
}

interface Row {
  readonly entry: Omit<Log, "game" | "at" | "tick">
  readonly from: Inspect.Origin | undefined
  /** Not known until its game is. */
  tick: number | undefined
}

const limit = 1000

export function logs() {
  let rows: Row[] = []
  let next = 0
  /** Counts the changes, for who sends the rows elsewhere. */
  let changes = 0
  const places = new WeakMap<object, Place>()
  const placeOf = ({ from }: Row) => from && places.get(from.home)

  const logger = Logger.make<unknown, void>(options => {
    const from = Inspect.originOf(options.fiber.context)
    if (from?.again) return
    const { annotations, cause, message } = Logger.formatStructured.log(options)
    add({
      level: options.logLevel, message, cause, annotations,
      node: from && { id: from.id, path: from.path, type: from.type }
    }, from)
  })

  function add(entry: Omit<Row["entry"], "id" | "time">, from?: Inspect.Origin) {
    changes++
    rows.push({
      entry: { ...entry, id: next++, time: Date.now() }, from, tick: from && places.get(from.home)?.tick(from.tick)
    })
    if (rows.length > limit) rows.shift()
  }

  return {
    logger,
    get changes() { return changes },
    /** Add an error that nobody caught, which no logger hears. */
    uncaught(message: string, cause: string | undefined) {
      add({ level: "Error", message, cause, annotations: {}, node: undefined })
    },
    /** Say which game a page or a session is of. What it logged until now is of that game too. */
    claim(home: object, place: Place) {
      changes++
      places.set(home, place)
      for (const row of rows) if (row.from?.home === home) row.tick ??= place.tick(row.from.tick)
    },
    /** A rollback runs a session again from this tick on, by its own count, so it logs all of that anew. */
    rewind(home: object, tick: number) {
      changes++
      rows = rows.filter(({ from }) => from?.home !== home || from.tick < tick)
    },
    /** Forget what one game logged. */
    clear(game: Place["game"]) {
      changes++
      rows = rows.filter(row => placeOf(row)?.game !== game)
    },
    /** The entries of every game, or of one, oldest first. */
    read(game?: Place["game"]): readonly Log[] {
      return rows.flatMap(row => {
        const place = placeOf(row)
        if (game !== undefined && place?.game !== game) return []
        return [Object.freeze({
          ...row.entry, game: place?.game.name, at: place?.at ?? "", tick: row.tick ?? row.from?.tick
        })]
      })
    }
  }
}
