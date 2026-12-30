/** Nodes with a turn in only some of the ticks: what begins between two turns, and what a page sees of it. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Node3D, Player, Session } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Vec3 } from "arcadekit/math"
import { Room } from "arcadekit/server"
import { Spatial2D, Spatial3D } from "arcadekit/spatial"
import { Story, TestNetwork } from "arcadekit/testing"
import { Timeline, Tween } from "arcadekit/timeline"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"

const Pad = Input.actions("Pad", { Hit: Input.button(), Go: Input.button() })
/** How long each thing takes that begins with a hit. */
const Due = { timer: 10, tween: 7, timeline: 9, cast: 6 } as const
type Thing = keyof typeof Due

/** What takes time in a node, all of it begun by the same press. It notes when each thing was over. */
const hurt = Effect.gen(function*() {
  const at = yield* Node.state<Partial<Record<Thing, number>>>({})
  const note = (what: Thing) => Effect.flatMap(Node.tick, tick => at.update(all => ({ ...all, [what]: tick })))
  const timer = yield* Node.timer(ticks(Due.timer), note("timer")), red = yield* Tween.make(0)
  yield* Node.connect(red.arrived, () => note("tween"))
  const film = yield* Timeline.make({ play: Timeline.sequence(Timeline.wait(ticks(Due.timeline)), Timeline.call(note("timeline"))) })
  const spells = yield* Ability.make<{ Dash: void }>()("Spells", {}, () => ({
    Dash: { cooldown: ticks(15), cast: Timeline.sequence(Timeline.wait(ticks(Due.cast)), Timeline.call(note("cast"))) }
  }))
  const hit = Effect.gen(function*() {
    yield* at.set({})
    yield* timer.start()
    yield* red.set(0)
    yield* red.to(1, ticks(Due.tween))
    yield* film.play
    yield* Effect.ignore(spells.cast("Dash"))
  })
  yield* Node.connect(Player.anyone.pressed(Pad.Hit), () => hit)
  const ready = Effect.map(spells.refusal("Dash"), why => why === undefined)
  return { at: at.get, left: Effect.map(timer.left, left => Math.round(left * 60)), red: red.get, ready }
})

class Post extends Node.Service<Post>()("Post", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 0, y: 0 })
    yield* Spatial2D.member()
    yield* Node.connect(Player.anyone.pressed(Pad.Go), () => place.update(({ x, ...at }) => ({ ...at, x: x === 0 ? 1000 : 0 })))
  })
}) {}
const tiers = [{ within: 50 }, { within: 5000, every: 4 }] as const
class Foe extends Node.Service<Foe>()("Foe", {
  make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
    yield* Node2D.place({ x, y: 0 })
    yield* Spatial2D.awakeNear(Post, tiers)
    return yield* hurt
  })
}) {}
class Field extends Node.Service<Field>()("Field", {
  make: Effect.gen(function*() {
    yield* Post.add("Post")
    const foes = yield* Node.group("Foes", Foe)
    // The first is near. The others have their turns in different ticks.
    for (const x of [0, 1000, 1010, 1020, 1030, 1040, 1045, 960]) yield* foes.spawn({ x })
    return { all: Effect.flatMap(foes.all, all => Effect.all(all.map(it => Effect.all(it)))) }
  })
}) {}
const Fields = Node.simulation(Field, { input: [Pad], players: 1 })

describe("what begins between two turns", () => {
  it("is never over too early, and is over with the first turn after its time", () => {
    for (let begin = 8; begin < 12; begin++) {
      const seen = through(Fields, Field, [...quiet(begin), does(Pad.Hit), ...quiet(30)], root => root.all), [near, ...far] = seen.at(-1)!
      const wanted = Object.entries(near!.at) as [Thing, number][]
      expect(wanted.length).toBe(4)
      for (const [what, tick] of wanted) {
        // What an own process counts begins with the turn after the hit, for all alike.
        expect(tick - begin).toBeGreaterThanOrEqual(Due[what])
        const late = far.map(({ at }) => at[what]! - tick)
        expect(Math.min(...late), what).toBeGreaterThanOrEqual(0)
        expect(Math.max(...late), what).toBeLessThan(4)
      }
    }
  })

  it("goes on for whoever looks between the turns", () => {
    const seen = through(Fields, Field, [...quiet(9), does(Pad.Hit), ...quiet(30)], root => root.all)
    for (const [near, ...far] of seen.slice(4)) for (const one of far) {
      expect(one.left).toBe(near!.left)
      expect(one.red).toBeCloseTo(near!.red, 9)
      expect(one.ready).toBe(near!.ready)
    }
  })

  it("is the same after a rollback and a checkpoint at every tick, also while tiers change", () => {
    everywhere(Fields, [...quiet(6), does(Pad.Hit), ...quiet(2), does(Pad.Go), ...quiet(5), does(Pad.Hit), ...quiet(3), does(Pad.Go), ...quiet(12)])
  })

  it("holds in space, with bytes that are the same from any tick", () => {
    class Lamp extends Node.Service<Lamp>()("Lamp", {
      make: Effect.gen(function*() {
        const place = yield* Node3D.place(Vec3.make(0, 0, 0))
        yield* Spatial3D.member()
        yield* Node.connect(Player.anyone.pressed(Pad.Go), () => place.update(at => ({ ...at, z: at.z + 60 })))
      })
    }) {}
    class Bat extends Node.Service<Bat>()("Bat", {
      make: Effect.fnUntraced(function*({ z }: { readonly z: number }) {
        const place = yield* Node3D.place({ x: 0, y: 5, z }), turns = yield* Node.state(0)
        yield* Spatial3D.awakeNear(Lamp, [{ within: 20 }, { within: 100, every: 4 }])
        yield* Node.process(Effect.flatMap(Node.delta, dt => Effect.andThen(turns.update(n => n + 1), place.update(at => ({ ...at, x: at.x + 24 * dt })))))
        return { ...yield* hurt, turns: turns.get, x: Effect.map(place.get, ({ x }) => Math.round(x * 2.5)) }
      })
    }) {}
    class Cave extends Node.Service<Cave>()("Cave", {
      make: Effect.gen(function*() {
        yield* Lamp.add("Lamp")
        const bats = yield* Node.group("Bats", Bat)
        for (const z of [0, 60, 61, 62, 300]) yield* bats.spawn({ z })
        return { all: Effect.flatMap(bats.all, all => Effect.all(all.map(it => Effect.all(it)))) }
      })
    }) {}
    const Caves = Node.simulation(Cave, { input: [Pad], players: 1 })
    const script = [...quiet(9), does(Pad.Hit), ...quiet(29), does(Pad.Go), ...quiet(8)]
    const seen = through(Caves, Cave, script, root => root.all), [near, ...far] = seen[38]!, away = far.pop()!
    expect(near!.turns).toBe(39)
    for (const one of far) {
      expect(one.turns).toBeLessThan(13)
      expect(near!.x - one.x).toBeLessThan(4)
      for (const what of Object.keys(Due) as Thing[]) {
        expect(one.at[what]! - near!.at[what]!).toBeGreaterThanOrEqual(0)
        expect(one.at[what]! - near!.at[what]!).toBeLessThan(4)
      }
    }
    // Nobody is near this one, so nothing of it went on.
    expect(away.x).toBeLessThanOrEqual(1)
    expect(away.at).toEqual({})
    // The lamp is with the others now, and they go on in each tick with nothing left to make up.
    expect(new Set(seen.at(-1)!.slice(1, 4).map(({ x }) => x)).size).toBe(1)
    everywhere(Caves, script)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// What a page sees
// ---------------------------------------------------------------------------------------------------------------------

interface Seen { foe?: Node2D.Pose; blade?: Node2D.Pose; other?: Node2D.Pose; red?: number }
/** A foe that goes along a line, and what it carries. */
const Marching = (speed: number) => {
  class Blade extends Node.Service<Blade>()("Blade", { make: Effect.asVoid(Node2D.place({ x: 10, y: 0 })) }) {}
  class March extends Node.Service<March>()("March", {
    make: Effect.gen(function*() {
      const place = yield* Node2D.place({ x: 300, y: 0, angle: 0 }), red = yield* Tween.make(0)
      yield* Spatial2D.awakeNear(Post, tiers)
      yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x + speed * 60 * dt, angle: at.angle + 0.05 * 60 * dt }))))
      yield* Node.connect(Player.anyone.pressed(Pad.Hit), () => Effect.andThen(place.update(at => ({ ...at, y: at.y + 8 })), red.to(1, ticks(20))))
      yield* Blade.add("Blade")
      return { red: red.get, self: yield* Node.self }
    })
  }) {}
  class Road extends Node.Service<Road>()("Road", {
    make: Effect.gen(function*() {
      yield* Post.add("Post")
      yield* Player.each("Players", Idle)
      yield* March.add("March")
    })
  }) {}
  const now: { -readonly [K in keyof Seen]: Seen[K] } = {}
  const dot = (saw: Effect.Effect<unknown, never, any>) => Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: Effect.as(saw, "red") as never })
  const views = Effect.fnUntraced(function*(foe: Node.Observed<typeof March>) {
    yield* dot(Effect.all([Effect.map(Node2D.pose, pose => { now.foe = pose }), Effect.map(Node.between(foe.red), red => { now.red = red })]))
    yield* Node.follow(Blade, class BladeView extends Node.Service<BladeView>()("BladeView", {
      make: Effect.fnUntraced(function*(_: Node.Observed<typeof Blade>) {
        yield* dot(Effect.all([Effect.map(Node2D.pose, pose => { now.blade = pose }), Effect.map(Node2D.poseOf(foe.self), pose => { now.other = pose! })]))
      })
    }) {})
  })
  class MarchView extends Node.Service<MarchView>()("MarchView", { make: views }) {}
  return { Game: Node.simulation(Road, { input: [Pad] }), March, MarchView, now }
}
class Idle extends Node.Service<Idle>()("Idle", { make: Effect.void }) {}
const run = (test: Effect.Effect<void, any, any>) =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provide([Canvas.layer, Input.layer()])) as Effect.Effect<void>)

/** What it carries is where the drawn foe has it, whoever asks. */
const together = ({ foe, blade, other }: Seen) => {
  const at = Node2D.compose(foe!, { x: 10, y: 0 })
  for (const key of ["x", "y", "angle"] as const) {
    expect(blade![key]).toBeCloseTo(at[key], 6)
    expect(other![key]).toBeCloseTo(foe![key], 6)
  }
}

describe("a page between two turns", () => {
  it("has a node, what it carries and whoever asks for it at the same spot, without a jump", () => run(Effect.gen(function*() {
    const { Game, March, MarchView, now } = Marching(2)
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Match", Game)
        yield* Node.follow(March, MarchView, { in: match })
      })
    }) {}
    const view = Browser.surface(Page, { size: [200, 200] }), story = yield* Story.run(view).pipe(
      Effect.provide(Input.layer(Input.bind(Pad, { Hit: [Input.key("Space")], Go: [Input.key("KeyG")] }))))
    let last: Node2D.Pose | undefined, before = 0
    for (let tick = 0; tick < 90; tick++) {
      yield* story.hold(0, Pad.Hit, tick === 21)
      // Its turns come in each tick after this, and in each fourth again.
      yield* story.hold(0, Pad.Go, tick === 45 || tick === 65)
      yield* story.tick(1)
      for (const alpha of [0.25, 0.5, 0.75, 1]) {
        story.paint(view, { alpha, size: [0, 0] })
        together(now)
        const { foe, red = 0 } = now
        if (tick > 6) {
          const step = foe!.x - last!.x
          // It goes 0.5 for each of these. When its turns change it catches up, or falls back, by less than a turn.
          expect(step, `tick ${tick}`).toBeGreaterThan(0)
          expect(step, `tick ${tick}`).toBeLessThan(1.4)
          expect(foe!.y - last!.y).toBeLessThan(2.1)
          expect(red - before).toBeLessThan(0.0126)
          // The hit bends its way, and it is there by its next turn.
          if (tick === 21 && alpha === 1) expect(foe!.y).toBeGreaterThan(1)
          if (tick > 25) expect(foe!.y).toBeCloseTo(8, 9)
          if (tick > 23 && tick < 40) expect(red - before).toBeCloseTo(1 / 80, 6)
        }
        last = foe
        before = red
      }
    }
  })), 30_000)

  it("follows the corrections of a room with late packets, and all machines agree", () => run(Effect.gen(function*() {
    const pages = { here: Marching(2), there: Marching(2) }
    const { Game } = pages.here, room = yield* Room.open(Game, { name: "road" }), links: TestNetwork.Link[] = []
    const connect = () => Effect.gen(function*() {
      const link = yield* TestNetwork.pair({ latency: 5 })
      links.push(link)
      yield* Effect.forkScoped(Effect.flatMap(Room.greet(link.server), caller => room.admit(caller)))
      return link.client
    })
    const open = ({ March, MarchView, now }: (typeof pages)["here"]) => Effect.gen(function*() {
      class Page extends Node.Service<Page>()("Page", {
        make: Effect.gen(function*() {
          const match = yield* Session.add("Match", Game, { at: Session.room("road") })
          yield* Node.follow(March, MarchView, { in: match })
          return { progress: match.progress, link: match.link, tick: match.tick, checkpoint: match.checkpoint }
        })
      }) {}
      const view = Browser.surface(Page, { size: [200, 200] })
      return { story: yield* Story.run(view), view, now }
    }).pipe(
      Effect.provide(Input.layer(Input.bind(Pad, { Hit: [Input.key("Space")], Go: [Input.key("KeyG")] }))), Effect.provideService(Session.Transport, { connect })
    )
    // Both have to be the same game, so both pages follow the classes of one.
    const here = yield* open(pages.here), there = yield* open({ ...pages.here, now: pages.there.now })
    const known = new Map<number, string>()
    let compared = 0, last: Node2D.Pose | undefined, moved = 0
    for (let tick = 0; tick < 300; tick++) {
      yield* there.story.hold(0, Pad.Hit, tick % 31 === 30)
      yield* there.story.hold(0, Pad.Go, tick % 47 === 46)
      for (const { story } of [here, there]) yield* story.tick()
      for (const link of links) link.advance()
      yield* Effect.yieldNow
      yield* room.advance
      yield* Effect.yieldNow
      for (const { story } of [here, there]) {
        const at = yield* story.read(page => page.tick), saved = yield* story.read(page => page.checkpoint)
        if (at === 0 || saved._tag === "None") continue
        const same = known.get(at)
        if (same !== undefined) {
          expect(saved.value, `tick ${at}`).toBe(same)
          compared++
        } else known.set(at, saved.value)
      }
      for (const alpha of [0.5, 1]) {
        here.story.paint(here.view, { alpha, size: [0, 0] })
        const { foe } = here.now
        if (foe === undefined) continue
        together(here.now)
        if (last && tick > 30) {
          // A correction moves it by a hit and by what a change of its turns makes up, and never back along its way.
          expect(foe.x - last.x, `tick ${tick}`).toBeGreaterThan(-0.01)
          expect(foe.x - last.x, `tick ${tick}`).toBeLessThan(5)
          if (foe.y !== last.y) moved++
        }
        last = foe
      }
    }
    const progress = yield* here.story.read(page => page.progress)
    expect(progress._tag === "Some" && progress.value.rollbacks).toBeGreaterThan(5)
    expect(compared).toBeGreaterThan(100)
    expect(moved).toBeGreaterThan(5)
  })), 60_000)
})
