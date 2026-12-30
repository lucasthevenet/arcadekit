/**
 * What is out of view on a page, and far away in a game: 1000 units that a page draws, and 1000 enemies of a game.
 *
 * Each unit has an animated sprite and a bar, and in some cases an emitter. One in ten is in view, or all of them. In a cut
 * the camera comes back from where it saw none, and the times are those of the pictures in which all units return.
 *
 * Run with `node bench/offscreen.ts`, or `node bench/offscreen.ts page` for the part that runs on earlier versions too.
 */
import { performance } from "node:perf_hooks"
import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Spatial2D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"

const Count = 1000, Rounds = 160, Warm = 60
/** One look of the camera in so many ticks, and for how many it stays. */
const Look = 40, Stay = 3
const quantile = (times: readonly number[], at: number) => +times.toSorted((a, b) => a - b)[Math.floor(times.length * at)]!.toFixed(2)
const timed = <A>(run: () => A): readonly [number, A] => {
  const before = performance.now(), made = run()
  return [performance.now() - before, made]
}

// ---------------------------------------------------------------------------------------------------------------------
// The page

type Seen = "one in ten" | "all" | "cut"
interface Scene { readonly seen: Seen; readonly smoke: boolean }

class Unit extends Node.Service<Unit>()("Unit", {
  make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
    const place = yield* Node2D.place({ x, y: 0 })
    yield* Node.process(place.update(at => ({ ...at, y: at.y + 0.001 })))
  })
}) {}
class Field extends Node.Service<Field>()("Field", {
  make: Effect.fnUntraced(function*({ seen }: { readonly seen: Seen }) {
    const all = yield* Node.group("Units", Unit)
    for (let i = 0; i < Count; i++) yield* all.spawn({ x: seen !== "one in ten" || i % 10 === 0 ? i % 600 - 300 : 1e4 + i })
  })
}) {}
const Walk = Animation.sprites({
  sheet: Animation.sheet({ width: 16, height: 16, columns: 4, rows: 1 }), initial: "Go", clips: { Go: { frames: [0, 1, 2, 3], ticks: 6 } }
})
const image = {} as CanvasImageSource
const viewOf = (smoke: boolean) => class extends Node.Service<UnitView>()("UnitView", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof Unit>) {
    const { pose } = yield* Animation.add("Walk", Walk)
    yield* Draw2D.AnimatedSprite.add("Body", { image, pose, x: -8, y: -8, width: 16, height: 16 })
    yield* Draw2D.Rect.add("Bar", { x: -8, y: -12, width: 16, height: 2, fill: "lime" })
    if (smoke) {
      yield* Draw2D.Particles.add("Smoke", { capacity: 40, rate: 0.5, lifetime: [20, 40], speed: [0.2, 1], size: [1, 2], colors: [0x888888] })
    }
  })
}) {}
interface UnitView { readonly _: unique symbol }
const Plain = viewOf(false), Smoking = viewOf(true)
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*({ seen, smoke }: Scene) {
    const place = Node2D.bind(Effect.map(Node.tick, tick => ({ x: seen === "cut" && tick % Look >= Stay ? 1e6 : 0, y: 0 })))
    yield* Node.box("Eye", place, Draw2D.Camera.add("Camera", {}))
    const match = yield* Session.add("Match", Node.simulation(Field), { props: { seen } })
    yield* Node.follow(Unit, smoke ? Smoking : Plain, { in: match })
  })
}) {}
const View = Browser.surface(Page, { size: [640, 360] })

const pages = Effect.gen(function*() {
  const scenes = (["one in ten", "all", "cut"] as const).flatMap(seen => [false, true].map((smoke): Scene => ({ seen, smoke })))
  const rows: object[] = []
  for (const scene of scenes) rows.push(yield* Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(View, { props: scene }), ticks: number[] = [], frames: number[] = []
    for (let round = 1; round <= Rounds; round++) {
      const before = performance.now()
      yield* story.tick()
      const tick = performance.now() - before, [frame] = timed(() => story.paint(View, { alpha: 0.3 }))
      // In a cut only the first picture of each look counts.
      if (round <= Warm || scene.seen === "cut" && round % Look !== 0) continue
      ticks.push(tick)
      frames.push(frame)
    }
    return {
      "in view": scene.seen, smoke: scene.smoke, "tick p50 ms": quantile(ticks, 0.5), "tick p95 ms": quantile(ticks, 0.95),
      "frame p50 ms": quantile(frames, 0.5), "frame p95 ms": quantile(frames, 0.95)
    }
  })))
  return rows
}).pipe(Effect.provide(Canvas.layer))
console.table(await Effect.runPromise(pages))

// ---------------------------------------------------------------------------------------------------------------------
// The game

type Tiers = number | readonly Spatial2D.Tier[]
class Hero extends Node.Service<Hero>()("Hero", { make: Effect.andThen(Node2D.place({ x: 0, y: 0 }), Spatial2D.member()) }) {}
class Enemy extends Node.Service<Enemy>()("Enemy", {
  make: Effect.fnUntraced(function*({ x, near }: { readonly x: number; readonly near: Tiers | null }) {
    const place = yield* Node2D.place({ x, y: 0 }), beats = yield* Node.state(0)
    if (near !== null) yield* Spatial2D.awakeNear(Hero, near)
    yield* Node.every("100 millis", beats.update(n => n + 1))
    yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, y: at.y + 60 * dt }))))
  })
}) {}
class World extends Node.Service<World>()("World", {
  make: Effect.fnUntraced(function*({ near }: { readonly near: Tiers | null }) {
    yield* Hero.add("Hero")
    const all = yield* Node.group("Enemies", Enemy)
    for (let i = 0; i < Count; i++) yield* all.spawn({ x: 10 + i % 600, near })
  })
}) {}
const tiers: Record<string, Tiers | null> = {
  "no awakeNear": null, "each tick": 1e9, "each 4th tick": [{ within: 1e9, every: 4 }], "each 8th tick": [{ within: 1e9, every: 8 }], "nobody near": 1
}
if (process.argv[2] !== "page") {
  const worlds = await Effect.runPromise(Effect.scoped(Effect.all(Object.entries(tiers).map(([turn, near]) =>
    Effect.map(Story.simulate(Node.simulation(World), { props: { near } }), story => ({ turn, story, times: [] as number[] }))))))
  // They take turns, so that a slower moment of the computer reaches them all.
  for (let round = 0; round < 360; round++) for (const { story, times } of worlds) {
    const [time] = timed(() => story.tick())
    if (round >= Warm) times.push(time)
  }
  console.table(worlds.map(({ turn, times }) => ({ turn, "tick p50 ms": quantile(times, 0.5), "tick p95 ms": quantile(times, 0.95) })))
}
