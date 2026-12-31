/** A match of a game with secrets on a server, and pages that are told of it, without a room or a link. */
import type { Context } from "effect"
import type { Input } from "arcadekit"
import { type Game, stepOf } from "../dist/internal/kernel/game.js"
import { present } from "../dist/internal/kernel/players.js"
import { program } from "../dist/internal/kernel/program.js"
import type { Fact, State } from "../dist/internal/kernel/records.js"
import { Part } from "../dist/internal/node/part.js"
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
      const telling = new Telling(run.compiled.emits, dt, 12), showing = new Showing(program(game, { services }), dt), part = new Part(() => ids)
      /** How many bytes each packet had, and how many of geometry went out ahead of it. */
      const sizes: number[] = [], ahead: number[] = []
      return {
        ids, telling, showing, part, sizes, parts: ahead,
        take() {
          telling.hear(news, ids, state)
          const parts = telling.parts(state)
          for (const part of parts) telling.got(showing.take(part))
          ahead.push(parts.reduce((sum, { length }) => sum + length, 0))
          const packet = telling.packet(state)
          sizes.push(packet?.length ?? 0)
          if (!packet) return undefined
          showing.read(packet)
          return packet
        },
        /** Run ahead by this many ticks, after what was taken. */
        ahead(ticks: number) {
          showing.correct()
          while (showing.head < showing.tick + ticks) {
            const tick = showing.head + 1
            showing.run(new Map(ids.map(id => [id, framed(play(tick, id))])))
          }
        },
        /** The first thing in which the page differs from what the server says that these players may know. */
        differs: () => difference(look(part.of(state.game)), look(showing.eye(ids)!.sure))
      }
    }
  }
}
