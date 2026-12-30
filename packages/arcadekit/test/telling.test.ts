/** What a room tells a page of a game with secrets, from the commits of the server to those of the page. */
import { Context, Effect, Option } from "effect"
import { describe, expect, it } from "@effect/vitest"
import type { Input, Node2D } from "arcadekit"
import { Body2D } from "arcadekit/physics/2d"
import { Jolt2D } from "@arcadekit/jolt/2d"
import type { Game } from "../src/internal/kernel/game.js"
import { present } from "../src/internal/kernel/players.js"
import { program } from "../src/internal/kernel/program.js"
import type { Fact, State } from "../src/internal/kernel/records.js"
import { Part } from "../src/internal/node/part.js"
import { Showing } from "../src/server/showing.js"
import { type Confirmed, Telling } from "../src/server/telling.js"
import { difference, look } from "../src/testing/twins.js"
import { Cards, Drive, Pad, Shooter } from "./known-games.ts"

type Play = (tick: number, player: string) => Readonly<Record<string, number | boolean>>
/** A frame in which each button that is true is pressed. */
const framed = (values: ReturnType<Play>): Input.Frame => ({
  actions: Object.fromEntries(Object.entries(values).map(([action, value]) =>
    [action, typeof value === "number" ? value : { held: value, pressed: value }])),
  groups: []
})

/** A match on a server, and pages that are told of it. */
function hosted(game: Game<any, any>, services: Context.Context<never>, players: readonly string[], props: unknown, play: Play, seed = "ab".repeat(32)) {
  const run = program(game, { services, props })
  let state: State = run.start([], seed)
  let news: Confirmed[] = []
  return {
    get state() { return state },
    tick() {
      const facts: Fact[] = [], before = state, tick = state.tick + 1
      state = run.tick(state, { players: present(players), frames: Object.fromEntries(players.map(id => [id, framed(play(tick, id))])) } as never,
        { emitted: fact => void facts.push(fact) })
      news = [{ before, now: state, facts }]
    },
    page(ids: readonly string[]) {
      const telling = new Telling(run.compiled.emits, run.dt), showing = new Showing(program(game, { services }), run.dt), part = new Part(() => ids)
      const sizes: number[] = []
      return {
        telling, showing, part, sizes,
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

const drive: Play = (tick, id) => ({
  [Drive.Steer.id]: Math.sin(tick / 40 + Number(id)), [Drive.Gas.id]: 1, [Drive.Fire.id]: tick % 15 === Number(id) % 15
})

describe("a page that is told of a game with secrets", () => {
  it.effect("knows of a card game what its player may know", () => Effect.sync(() => {
    const match = hosted(Cards, Context.empty(), ["0", "1"], {}, (tick, id) => ({ [Pad.Draw.id]: tick % 4 === Number(id), [Pad.Show.id]: tick === 14 && id === "1" }))
    const pages = [match.page(["0"]), match.page(["1"]), match.page([])]
    for (let tick = 1; tick <= 20; tick++) {
      match.tick()
      for (const page of pages) {
        page.take()
        expect(page.differs(), `tick ${tick}`).toBeUndefined()
      }
    }
  }))

  it.effect("knows of tanks in fog what its player may know, also when it is told late", () => Effect.gen(function*() {
    const services = yield* Effect.context<Jolt2D>(), players = Array.from({ length: 8 }, (_, i) => String(i))
    const match = hosted(Shooter, services as never, players, { squad: 2 }, drive)
    const pages = [match.page(["0"]), match.page(["5"]), match.page(["2"])]
    for (let tick = 1; tick <= 400; tick++) {
      match.tick()
      for (const [i, page] of pages.entries()) {
        if (i === 2 && tick % 7 !== 0) continue
        page.take()
        expect(page.differs(), `tick ${tick}, page ${i}`).toBeUndefined()
      }
    }
  }).pipe(Effect.provide(Jolt2D.layer)))

  it.effect("answers rays by the bodies that it knows, as the server would answer them for its player", () => Effect.gen(function*() {
    const services = yield* Effect.context<Jolt2D>(), players = Array.from({ length: 8 }, (_, i) => String(i))
    const match = hosted(Shooter, services as never, players, { squad: 2 }, drive), page = match.page(["0"]), met = new Map<string, number>()
    for (let tick = 1; tick <= 200; tick++) {
      match.tick()
      page.take()
      if (tick % 20 !== 0) continue
      const views = [page.part.of(match.state.game), page.showing.eye(["0"])!.view], known = views.map(view => look(view))
      for (let i = 0; i < 64; i++) {
        const angle = i / 32 * Math.PI
        const answers = views.map((view, side) => view.read(() => Effect.gen(function*() {
          const { tree } = view, own = tree.lease(view).nodes().find(({ kind, owner }) => kind.key === "Tank" && owner!.id === "0")!
          const from = own.cells[own.place!.cell!] as Node2D.Pose
          const hit = yield* Body2D.raycast(from, { x: Math.cos(angle), y: Math.sin(angle) }, 200, { exclude: { node: own.id } })
          return Option.map(hit, ({ node, distance }) => ({ place: known[side]!.places.get(node.node), distance: Math.round(distance * 100) }))
        }) as never)) as Option.Option<{ readonly place: string }>[]
        expect(answers[1]).toEqual(answers[0])
        const place = Option.getOrThrow(answers[0]!).place.split("/")[1]!
        met.set(place, (met.get(place) ?? 0) + 1)
      }
    }
    // Walls and tanks were hit.
    expect(met.size).toBeGreaterThan(1)
  }).pipe(Effect.provide(Jolt2D.layer)))
})
