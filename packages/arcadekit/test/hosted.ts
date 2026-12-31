/** A match of a game with secrets on a server, and pages that are told of it, without a room or a link. */
import type { Context } from "effect"
import type { Input } from "arcadekit"
import { type Game, stepOf } from "../dist/internal/kernel/game.js"
import { present } from "../dist/internal/kernel/players.js"
import { program } from "../dist/internal/kernel/program.js"
import type { Fact, State } from "../dist/internal/kernel/records.js"
import type { Geometry } from "../dist/internal/geometry.js"
import { Part } from "../dist/internal/node/part.js"
import { isParts } from "../dist/server/parts.js"
import { Showing } from "../dist/server/showing.js"
import { type Confirmed, Telling } from "../dist/server/telling.js"
import { difference, look } from "../dist/testing/twins.js"

export type Play = (tick: number, player: string) => Readonly<Record<string, number | boolean | { readonly held: boolean; readonly pressed: boolean }>>
/** A frame in which each button that is true is pressed. All buttons that go down in one tick are on one key. */
const framed = (values: ReturnType<Play>): Input.Frame => {
  const down = Object.entries(values).flatMap(([action, value]) => typeof value === "object" && value.pressed ? [action] : [])
  return {
    actions: Object.fromEntries(Object.entries(values).map(([action, value]) =>
      [action, typeof value === "boolean" ? { held: value, pressed: value } : value])),
    groups: down.length > 1 ? [down] : []
  }
}

/** A link that brings so many bytes in a second, and takes so many seconds there and back. */
export interface Line {
  readonly rate: number
  readonly trip: number
}
/** What is on its way, and when it gets there. */
interface Sent<A> {
  readonly at: number
  readonly what: A
}

/** A match on a server, and pages that are told of it. */
export function hosted(game: Game<any, any>, services: Context.Context<never>, players: readonly string[], props: unknown, play: Play, seed = "ab".repeat(32)) {
  const run = program(game, { services, props }), dt = stepOf(game)
  let state: State = run.start([], seed)
  let news: Confirmed[] = []
  return {
    get state() { return state },
    get news() { return news },
    tick() {
      const facts: Fact[] = [], before = state, tick = state.tick + 1
      state = run.tick(state, { players: present(players), frames: Object.fromEntries(players.map(id => [id, framed(play(tick, id))])) } as never,
        { emitted: fact => void facts.push(fact) })
      news = [{ before, now: state, facts }]
    },
    /** A page of these players. Without a line all that is said is heard at once, and an answer with the next tick. */
    page(ids: readonly string[], { rate, trip }: Line = { rate: Infinity, trip: 0 }, had: readonly Geometry[] = [], most?: number) {
      const now = () => state.tick * dt, telling = new Telling(run.compiled.emits, dt, 12, 1, now, most)
      const showing = new Showing(program(game, { services }), dt, had), part = new Part(() => ids)
      telling.holds(had.map(({ name }) => name))
      /** How many bytes each packet had, how many of geometry went out ahead of it, and for how many seconds it waited for others. */
      const sizes: number[] = [], ahead: number[] = [], late: number[] = []
      const down: Sent<Uint8Array>[] = [], up: Sent<() => void>[] = [], past = new Map<number, State>()
      let free = 0
      const answer = (what: () => void) => up.push({ at: now() + trip / 2, what })
      return {
        ids, telling, showing, part, sizes, parts: ahead, late,
        /** The packet of a tick. The page takes all that has got there by now. */
        take() {
          while (up[0] && up[0].at <= now()) up.shift()!.what()
          telling.hear(news, ids, state)
          const parts = telling.parts(state), packet = telling.packet(state)
          for (const what of packet ? [...parts, packet] : parts) {
            const before = Math.max(free, now())
            if (what === packet) late.push(before - now())
            free = before + what.length / rate
            down.push({ at: free + trip / 2, what })
          }
          ahead.push(parts.reduce((sum, { length }) => sum + length, 0))
          sizes.push(packet?.length ?? 0)
          past.set(state.tick, state)
          // The page keeps the ground that it saw last, and so does this.
          part.at(state.game).root()
          while (down[0] && down[0].at <= now()) {
            const { what } = down.shift()!
            if (isParts(what)) {
              const got = showing.take(what)
              answer(() => telling.got(got))
            } else showing.read(what)
          }
          for (const tick of past.keys()) if (tick < showing.tick) past.delete(tick)
          return packet
        },
        /** Run ahead by this many ticks, after what was taken. */
        ahead(ticks: number) {
          showing.correct()
          while (showing.head < showing.tick + ticks) {
            const tick = showing.head + 1
            showing.run(new Map(ids.map(id => [id, framed(play(tick, id))])))
            const made = showing.guessed()
            if (made.length > 0) answer(() => telling.made(made, tick))
          }
        },
        /** What the server says that these players may know in the tick that the page was told last. */
        get may() { return part.of(past.get(showing.tick)!.game) },
        /** The first thing in which the page differs from that. */
        differs() { return difference(look(this.may), look(showing.eye(ids)!.sure)) }
      }
    }
  }
}
