/** Bodies in a branch with a time of its own, on the real solver. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Input, Node, Node2D } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Story } from "arcadekit/testing"
import { Spatial2D } from "arcadekit/spatial"
import { Jolt2D } from "@arcadekit/jolt/2d"

class Ball extends Node.Service<Ball>()("Ball", {
  make: Effect.fnUntraced(function*({ x, damping = 0 }: { readonly x: number; readonly damping?: number }) {
    const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5), linearDamping: damping, angularDamping: damping }), { x, y: 0, vx: 2, vy: 5, angular: 1 })
    return { y: Effect.map(body.pose.get, pose => pose.y), at: body.pose.get, speed: body.velocity.get, push: body.push }
  })
}) {}
it("falls the same way in a slow branch, over more ticks", () => Effect.runPromise(Effect.gen(function*() {
  class Sky extends Node.Service<Sky>()("Sky", {
    make: Effect.fnUntraced(function*({ scale }: { readonly scale: number }) {
      const balls = yield* Node.box("World", Node.timeScale(Effect.map(Node.tick, tick => tick === 1 ? 1 : scale)), Effect.all({ free: Ball.add("Free", { x: 0 }), damped: Ball.add("Damped", { x: 50, damping: 0.8 }) }))
      return { free: balls.free.at, damped: balls.damped.at, speed: balls.free.speed }
    })
  }) {}
  const fall = (scale: number, ticks: number) => Effect.map(Story.simulate(Node.simulation(Sky), { props: { scale } }), story => {
    story.tick(1 + ticks)
    return story.read(sky => Effect.all(sky))
  })
  const one = yield* fall(1, 60), other = yield* fall(0.25, 240)
  // A quarter of a step makes the sum of a fall more precise, so they differ by that: g·t·dt/2 is 0.08 m here.
  for (const name of ["free", "damped"] as const) {
    expect(other[name].x).toBeCloseTo(one[name].x, 1)
    expect(Math.abs(other[name].y - one[name].y)).toBeLessThan(0.08)
    expect(other[name].angle).toBeCloseTo(one[name].angle, 1)
  }
  expect(other.speed.y).toBeCloseTo(one.speed.y, 3)
}).pipe(Effect.provide(Jolt2D.layer))))

it("holds a body that stands still, which stops others and keeps its own motion", () => Effect.runPromise(Effect.gen(function*() {
  class Ice extends Node.Service<Ice>()("Ice", {
    make: Effect.gen(function*() {
      yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
      const held = yield* Node.box("Held", Node.timeScale(Effect.map(Node.tick, tick => tick > 30 && tick <= 91 ? 0 : 1)), Ball.add("Ball", { x: 0 }))
      const other = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 4, y: 3.5, vx: -4 })
      yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 32 ? held.push({ x: 0, y: 3 }) : Effect.void))
      return { held: held.at, speed: held.speed, other: other.pose.get }
    })
  }) {}
  const story = yield* Story.simulate(Node.simulation(Ice))
  const see = () => story.read(ice => Effect.all({ held: ice.held, speed: ice.speed, other: ice.other }))
  story.tick(30)
  const stopped = see()
  story.tick(61)
  expect(see().held).toEqual(stopped.held)
  expect(see().speed).toEqual(stopped.speed)
  expect(see().other).not.toEqual(stopped.other)
  // It goes on with the speed it had and what hit it meanwhile, also from a checkpoint.
  story.restore(story.checkpoint())
  story.tick(1)
  const mass = Math.PI / 4
  expect(see().speed.x).toBeCloseTo(stopped.speed.x, 4)
  expect(see().speed.y).toBeCloseTo(stopped.speed.y + 3 / mass, 4)
}).pipe(Effect.provide(Jolt2D.layer))))

it("is in the way like a wall while it stands still", () => Effect.runPromise(Effect.gen(function*() {
  const shape = Shape.circle(0.5)
  class Post extends Node.Service<Post>()("Post", { make: Effect.asVoid(Body2D.make(Body.kinematic({ shape }), { x: 0, y: 0 })) }) {}
  class Lane extends Node.Service<Lane>()("Lane", {
    make: Effect.fnUntraced(function*({ wall }: { readonly wall: boolean }) {
      yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
      if (wall) yield* Post.add("Post")
      else yield* Node.box("Stopped", Node.timeScale(0), Ball.add("Ball", { x: 0 }))
      return (yield* Body2D.make(Body.dynamic({ shape, restitution: 0.5 }), { x: 2, y: 0.2, vx: -4 })).pose.get
    })
  }) {}
  const after = (wall: boolean) => Effect.map(Story.simulate(Node.simulation(Lane), { props: { wall } }), story => {
    story.tick(60)
    return story.read(pose => pose)
  })
  const wall = yield* after(true), stopped = yield* after(false)
  expect(wall.x).toBeGreaterThan(1)
  expect(stopped).toEqual(wall)
}).pipe(Effect.provide(Jolt2D.layer))))

it("keeps its contacts while it stands still, so nothing is hit again when it goes on", () => Effect.runPromise(Effect.gen(function*() {
  class Crate extends Node.Service<Crate>()("Crate", {
    make: Effect.gen(function*() {
      const body = yield* Body2D.make(Body.dynamic({ shape: Shape.box(1, 1) }), { x: 0, y: 0.1 })
      const log = yield* Node.state<readonly string[]>([])
      yield* Node.connect(body.entered, () => log.update(all => [...all, "in"]))
      yield* Node.connect(body.exited, () => log.update(all => [...all, "out"]))
      return log.get
    })
  }) {}
  class Room extends Node.Service<Room>()("Room", {
    make: Effect.gen(function*() {
      yield* Body2D.make(Body.fixed({ shape: Shape.box(40, 1) }), { x: 0, y: -1 })
      return yield* Node.box("World", Node.timeScale(Effect.map(Node.tick, tick => tick > 60 && tick <= 80 ? 0 : 1)), Crate.add("Crate"))
    })
  }) {}
  const story = yield* Story.simulate(Node.simulation(Room))
  story.tick(100)
  expect(story.read(log => log)).toEqual(["in"])
}).pipe(Effect.provide(Jolt2D.layer))))

it("does not fall asleep because its time is slow", () => Effect.runPromise(Effect.gen(function*() {
  class Crate extends Node.Service<Crate>()("Crate", {
    make: Effect.map(Body2D.make(Body.dynamic({ shape: Shape.box(1, 1) }), { x: 0, y: 0 }), body => body.pose.get)
  }) {}
  class Sky extends Node.Service<Sky>()("Sky", { make: Node.box("World", Node.timeScale(0.1), Crate.add("Crate")) }) {}
  const story = yield* Story.simulate(Node.simulation(Sky))
  story.tick(600)
  // One second of its own. It begins so slowly that the solver would leave it in the air.
  expect(story.read(at => at).y).toBeCloseTo(-9.81 / 2, 1)
}).pipe(Effect.provide(Jolt2D.layer))))

it("slides as far in its own time, stays where it is at 0, and is told its own speed", () => Effect.runPromise(Effect.gen(function*() {
  class Hero extends Node.Service<Hero>()("Hero", {
    make: Effect.gen(function*() {
      const body = yield* Body2D.make(Body.kinematic({ shape: Shape.box(1, 1) }), { x: 0, y: 0 }), speed = yield* Node.state(0)
      yield* Node.process(Effect.flatMap(body.slide({ x: 6, y: 0 }), ({ velocity }) => speed.set(velocity.x)))
      return { x: Effect.map(body.pose.get, pose => pose.x), speed: speed.get }
    })
  }) {}
  class Hall extends Node.Service<Hall>()("Hall", {
    make: Effect.gen(function*() {
      yield* Body2D.make(Body.fixed({ shape: Shape.box(1, 10) }), { x: 2.25, y: 0 })
      const scale = Effect.map(Node.tick, tick => tick <= 2 ? 1 : tick <= 47 ? 0.25 : 0)
      return yield* Node.box("World", Node.timeScale(scale), Hero.add("Hero"))
    })
  }) {}
  const story = yield* Story.simulate(Node.simulation(Hall)), see = () => story.read(hero => Effect.all(hero))
  story.tick(2)
  const from = see().x
  story.tick(40)
  // Forty quarters of a tick are a sixth of a second.
  expect(see().x - from).toBeCloseTo(1, 3)
  expect(see().speed).toBeCloseTo(6, 3)
  // It is at the wall in the tick in which it gets there. One that looks ahead further than it goes brakes before that.
  story.tick(3)
  expect(see().x).toBeGreaterThan(1.235)
  story.tick(2)
  expect(see().speed).toBeCloseTo(0, 3)
  const stopped = see()
  story.tick(20)
  expect(see()).toEqual(stopped)
}).pipe(Effect.provide(Jolt2D.layer))))

it("carries a hit stop: both stand still, the knockback waits for the end, and more hits stop them for less", () => Effect.runPromise(Effect.gen(function*() {
  const ticks = (count: number) => `${count * 50 / 3} millis` as const
  class Fighter extends Node.Service<Fighter>()("Fighter", {
    make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
      const hits = yield* Node.state(0), knock = yield* Node.state(0)
      const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), { x, y: 0, vy: 1 })
      const release = Effect.gen(function*() {
        yield* body.push({ x: yield* knock.get, y: 0 })
        yield* knock.set(0)
      })
      const stop = yield* Node.unscaled(Node.timer("1 second", release))
      yield* Node.timeScale(Effect.map(stop.left, left => left > 0 ? 0 : 1))
      const struck = (vx: number) => Effect.gen(function*() {
        yield* stop.start(ticks(Math.max(1, 4 - (yield* hits.get))))
        yield* hits.update(n => n + 1)
        yield* knock.update(x => x + vx)
      })
      return { at: body.pose.get, struck }
    })
  }) {}
  class Ring extends Node.Service<Ring>()("Ring", {
    make: Effect.gen(function*() {
      yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
      const attacker = yield* Fighter.add("Attacker", { x: 0 }), target = yield* Fighter.add("Target", { x: 5 }), other = yield* Fighter.add("Other", { x: 20 })
      yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 3 || tick === 10 ? Effect.andThen(attacker.struck(0), target.struck(3)) : Effect.void))
      return { attacker: attacker.at, target: target.at, other: other.at }
    })
  }) {}
  const story = yield* Story.simulate(Node.simulation(Ring)), stood = { attacker: [] as number[], target: [] as number[], other: [] as number[] }
  const x: number[] = []
  let before = story.read(ring => Effect.all(ring))
  for (let tick = 1; tick <= 16; tick++) {
    story.tick(1)
    const now = story.read(ring => Effect.all(ring))
    for (const who of ["attacker", "target", "other"] as const) if (now[who].y === before[who].y) stood[who].push(tick)
    x.push(+now.target.x.toFixed(3))
    before = now
  }
  // Hit in ticks 3 and 10, which go on to their end. The first stop is four ticks and the second three.
  expect(stood).toEqual({ attacker: [4, 5, 6, 7, 11, 12, 13], target: [4, 5, 6, 7, 11, 12, 13], other: [] })
  expect(new Set(x.slice(0, 7))).toEqual(new Set([5]))
  expect(x[7]! - x[6]!).toBeCloseTo(3 / (Math.PI / 4) / 60, 2)
}).pipe(Effect.provide(Jolt2D.layer))))

it("comes out the same from any tick, with bodies that stop, go slow and go fast against each other", () => Effect.runPromise(Effect.gen(function*() {
  class Pile extends Node.Service<Pile>()("Pile", {
    make: Effect.gen(function*() {
      yield* Body2D.make(Body.fixed({ shape: Shape.box(40, 1) }), { x: 0, y: -2 })
      const scale = Effect.map(Node.tick, tick => tick < 10 ? 1 : tick < 18 ? 0 : tick < 40 ? 0.3 : tick < 50 ? 2.5 : 1)
      yield* Node.box("World", Node.timeScale(scale), Ball.add("Ball", { x: 0, damping: 0.4 }))
      yield* Ball.add("Free", { x: 0.7 })
    })
  }) {}
  const story = yield* Story.simulate(Node.simulation(Pile)), saved: string[] = []
  for (let i = 0; i < 70; i++) {
    saved.push(story.checkpoint())
    story.tick(1)
  }
  const end = story.checkpoint()
  saved.forEach((from, tick) => {
    story.restore(from)
    story.tick(70 - tick)
    expect(story.checkpoint(), `from ${tick}`).toBe(end)
  })
}).pipe(Effect.provide(Jolt2D.layer))))

it("moves a body in every tick, also when its node has a turn in each fourth only", () => Effect.runPromise(Effect.gen(function*() {
  class Post extends Node.Service<Post>()("Post", { make: Effect.andThen(Node2D.place({ x: 0, y: 0 }), Spatial2D.member()) }) {}
  class Puck extends Node.Service<Puck>()("Puck", {
    make: Effect.gen(function*() {
      const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.2) }), { x: 0, y: 0, vx: 6 })
      yield* Spatial2D.awakeNear(Post, [{ within: 100, every: 4 }])
      return { at: body.pose.get }
    })
  }) {}
  class Rink extends Node.Service<Rink>()("Rink", {
    make: Effect.gen(function*() {
      yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
      yield* Node.box("Wall", Effect.void, Body2D.make(Body.fixed({ shape: Shape.box(0.1, 20) }), { x: 5, y: 0 }))
      yield* Post.add("Post")
      return yield* Puck.add("Puck")
    })
  }) {}
  const story = yield* Story.simulate(Node.simulation(Rink)), x = () => story.read(puck => puck.at).x
  story.tick(10)
  for (let tick = 0; tick < 8; tick++) {
    const before = x()
    story.tick(1)
    expect(x() - before).toBeCloseTo(0.1, 4)
  }
  story.tick(100)
  expect(x()).toBeLessThan(5)
}).pipe(Effect.provide(Jolt2D.layer))))

it("carries what its node carries between two turns, also in the picture", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  class Post extends Node.Service<Post>()("Post", { make: Effect.andThen(Node2D.place({ x: 0, y: 0 }), Spatial2D.member()) }) {}
  class Flag extends Node.Service<Flag>()("Flag", { make: Effect.asVoid(Node2D.place({ x: 0, y: 2 })) }) {}
  class Puck extends Node.Service<Puck>()("Puck", {
    make: Effect.gen(function*() {
      yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.2) }), { x: 0, y: 0, vx: 6 })
      yield* Spatial2D.awakeNear(Post, [{ within: 100, every: 4 }])
      yield* Flag.add("Flag")
    })
  }) {}
  class Rink extends Node.Service<Rink>()("Rink", {
    make: Effect.gen(function*() {
      yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
      yield* Post.add("Post")
      yield* Puck.add("Puck")
    })
  }) {}
  const now = { puck: 0, flag: 0 }
  const saw = (name: keyof typeof now) => Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: Effect.map(Node2D.pose, ({ x }) => (now[name] = x, "red")) })
  class PuckView extends Node.Service<PuckView>()("PuckView", { make: Effect.fnUntraced(function*(_: Node.Observed<typeof Puck>) { yield* saw("puck") }) }) {}
  class FlagView extends Node.Service<FlagView>()("FlagView", { make: Effect.fnUntraced(function*(_: Node.Observed<typeof Flag>) { yield* saw("flag") }) }) {}
  class RinkView extends Node.Service<RinkView>()("RinkView", {
    make: Effect.fnUntraced(function*(_: Node.Observed<typeof Rink>) {
      yield* Node.follow(Puck, PuckView)
      yield* Node.follow(Flag, FlagView)
    })
  }) {}
  const view = Browser.game(Node.simulation(Rink, { players: 1 }), RinkView, { size: [200, 200] }), story = yield* Story.run(view)
  yield* story.tick(12)
  let last = NaN
  for (let i = 0; i < 40; i++) {
    if (i % 2 === 0) yield* story.tick(1)
    story.paint(view, { alpha: i % 2 === 0 ? 0.5 : 1, size: [0, 0] })
    expect(now.flag).toBeCloseTo(now.puck, 6)
    if (i > 0) expect(now.puck - last).toBeCloseTo(0.05, 4)
    last = now.puck
  }
}).pipe(Effect.provide([Jolt2D.layer, Canvas.layer, Input.layer()]))) as Effect.Effect<void>))
