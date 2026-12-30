/** A match of a game with secrets on a server, and pages that are told of it, without a room or a link. */
import type { Context } from "effect"
import type { Input } from "arcadekit"
import { type Game, stepOf } from "../src/internal/kernel/game.js"
import { present } from "../src/internal/kernel/players.js"
import { program } from "../src/internal/kernel/program.js"
import type { Fact, State } from "../src/internal/kernel/records.js"
import { Part } from "../src/internal/node/part.js"
import { Showing } from "../src/server/showing.js"
import { type Confirmed, Telling } from "../src/server/telling.js"
import { difference, look } from "../src/testing/twins.js"

export type Play = (tick: number, player: string) => Readonly<Record<string, number | boolean>>
/** A frame in which each button that is true is pressed. */
const framed = (values: ReturnType<Play>): Input.Frame => ({
  actions: Object.fromEntries(Object.entries(values).map(([action, value]) =>
    [action, typeof value === "number" ? value : { held: value, pressed: value }])),
  groups: []
})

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
    page(ids: readonly string[]) {
      const telling = new Telling(run.compiled.emits, dt), showing = new Showing(program(game, { services }), dt), part = new Part(() => ids)
      const sizes: number[] = []
      return {
        ids, telling, showing, part, sizes,
        take() {
          telling.hear(news)
          const packet = telling.packet(ids, state)
          if (!packet) return undefined
          sizes.push(packet.length)
          showing.read(packet)
          return packet
        },
        /** The first thing in which the page differs from what the server says that these players may know. */
        differs: () => difference(look(part.of(state.game)), look(showing.eye(ids)!.view))
      }
    }
  }
}
