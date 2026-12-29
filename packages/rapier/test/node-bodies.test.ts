/** Bodies and areas as nodes, on the real solver, in the plane and in space. */
import { type Duration, Effect, Option } from "effect"
import { expect, it } from "vitest"
import { Node, Node2D } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import * as Space from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Rapier3D } from "@arcadekit/rapier/3d"

const only = <A, R>(name: string, make: () => Effect.Effect<A, never, R>) =>
  Node.implement(Node.Contract<{ readonly [name]: true }, A>()(name), { make })
const Wall = Node.Service<{ readonly Wall: true }>()("Wall", {
  make: ({ x, y, w, h }: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }) =>
    Effect.asVoid(Body2D.make(Body.fixed({ shape: Shape.box(w, h) }), { x, y }))
})

it("notices what enters an area that another node carries", () => Effect.runPromise(Effect.gen(function*() {
  const Reach = only("Reach", Effect.fnUntraced(function*() {
    const area = yield* Body2D.area({ shape: Shape.circle(1) }, { x: 3, y: 0 })
    const log = yield* Node.state<readonly string[]>([])
    yield* Node.connect(area.entered, () => log.update(all => [...all, "in"]))
    yield* Node.connect(area.exited, () => log.update(all => [...all, "out"]))
    return { log: log.get, touching: Effect.map(area.touching, all => all.length) }
  }))
  const Guard = only("Guard", Effect.fnUntraced(function*() {
    const place = yield* Node2D.place({ x: 0, y: 0 })
    yield* Node.process(place.update(pose => ({ ...pose, x: pose.x + 0.25 })))
    return yield* Reach.add("Reach")
  }))
  const Game = Node.simulation(only("Room", Effect.fnUntraced(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    yield* Target.add("Target")
    return yield* Guard.add("Guard")
  })))
  const story = yield* Story.simulate(Game)
  const read = () => story.read(reach => Effect.all(reach))
  story.tick(10)
  expect(read()).toEqual({ log: [], touching: 0 })
  // The area reaches as far as 10.5 now, which is where the target is.
  story.tick(20)
  expect(read()).toEqual({ log: ["in"], touching: 1 })
  // A checkpoint in the middle of a touch goes on from there.
  story.restore(story.checkpoint())
  story.tick(20)
  expect(read()).toEqual({ log: ["in", "out"], touching: 0 })
}).pipe(Effect.provide(Rapier2D.layer))))
const Target = only("Target", () => Effect.asVoid(Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 10, y: 0 })))

it("slides along a wall and sees it with a ray", () => Effect.runPromise(Effect.gen(function*() {
  const Hero = only("Hero", Effect.fnUntraced(function*() {
    const body = yield* Body2D.make(Body.kinematic({ shape: Shape.box(1, 1) }), { x: 0, y: 0 })
    const seen = yield* Node.state<number | null>(null)
    yield* Node.process(Effect.gen(function*() {
      yield* body.slide({ x: 6, y: 3 })
      const { x, y } = yield* body.pose.get
      const hit = yield* Body2D.raycast({ x, y }, { x: 1, y: 0 }, 50, { exclude: yield* Node.self })
      yield* seen.set(Option.isSome(hit) ? hit.value.distance : null)
    }))
    return Effect.all({ pose: body.pose.get, seen: seen.get })
  }))
  const Game = Node.simulation(only("Hall", Effect.fnUntraced(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    yield* Wall.add("Wall", { x: 3, y: 0, w: 1, h: 40 })
    return yield* Hero.add("Hero")
  })))
  const story = yield* Story.simulate(Game)
  story.tick(60)
  const { pose, seen } = story.read(hero => hero)
  // The wall's face is at 2.5, so the hero stops at 2 and goes on upwards.
  expect(pose.x).toBeGreaterThan(1.9)
  expect(pose.x).toBeLessThan(2.01)
  expect(pose.y).toBeGreaterThan(2.5)
  expect(seen).toBeCloseTo(2.5 - pose.x, 1)
}).pipe(Effect.provide(Rapier2D.layer))))

it("runs bodies in space, and goes on from a checkpoint the same way", () => Effect.runPromise(Effect.gen(function*() {
  const Floor = only("Floor", () => Effect.asVoid(
    Space.Body3D.make(Space.Body.fixed({ shape: Space.Shape.box(20, 1, 20) }), { x: 0, y: -0.5, z: 0 })))
  const Ball = only("Ball", Effect.fnUntraced(function*() {
    const body = yield* Space.Body3D.make(Space.Body.dynamic({ shape: Space.Shape.sphere(0.5) }), { x: 0, y: 3, z: 0, vx: 1 })
    const bumps = yield* Node.state(0)
    yield* Node.connect(body.entered, () => bumps.update(n => n + 1))
    return Effect.all({ pose: body.pose.get, bumps: bumps.get })
  }))
  const Game = Node.simulation(only("Yard", Effect.fnUntraced(function*() {
    yield* Floor.add("Floor")
    return yield* Ball.add("Ball")
  })))
  const story = yield* Story.simulate(Game), other = yield* Story.simulate(Game)
  story.tick(50)
  other.restore(story.checkpoint())
  story.tick(70)
  other.tick(70)
  const { pose, bumps } = story.read(ball => ball)
  expect(pose.y).toBeCloseTo(0.5, 1)
  expect(pose.x).toBeGreaterThan(0.5)
  expect(Math.abs(pose.rotation.z)).toBeGreaterThan(0.1)
  expect(bumps).toBeGreaterThan(0)
  expect(other.checkpoint()).toBe(story.checkpoint())
}).pipe(Effect.provide(Rapier3D.layer))))

it("leaves a list of nodes out of its questions and out of its way", () => Effect.runPromise(Effect.gen(function*() {
  const east = { x: 1, y: 0 }, foeX = 7, width = 1
  const Fighter = Node.Service<{ readonly team: string; readonly ref: Node.Ref }>()("Fighter", {
    make: Effect.fnUntraced(function*({ team, x, until }: { readonly team: string; readonly x: number; readonly until?: Duration.Input }) {
      yield* Body2D.make(Body.fixed({ shape: Shape.box(width, width) }), { x, y: 0 })
      if (until !== undefined) yield* Node.after(until, Node.free)
      return { team, ref: yield* Node.self }
    })
  })
  const Scout = only("Scout", Effect.fnUntraced(function*() {
    const body = yield* Body2D.make(Body.kinematic({ shape: Shape.box(width, width) }), { x: 0, y: 0 })
    const ref = yield* Node.self
    const team = Effect.map(Node.all(Fighter), all => [ref, ...all.filter(it => it.team === "red").map(it => it.ref)])
    yield* Node.process(Effect.gen(function*() {
      yield* body.slide({ x: 6, y: 0 }, { exclude: yield* team })
    }))
    const onTheRay = Effect.gen(function*() {
      const passed = [ref]
      while (passed.length < 9) {
        const hit = yield* Body2D.raycast({ x: 0, y: 0 }, east, 50, { exclude: passed })
        if (Option.isNone(hit)) break
        passed.push(hit.value.node)
      }
      return passed.slice(1)
    })
    const enemy = Effect.gen(function*() {
      const hit = yield* Body2D.raycast({ x: 0, y: 0 }, east, 50, { exclude: yield* team })
      return Option.getOrThrow(hit).node
    })
    return { pose: body.pose.get, onTheRay, enemy }
  }))
  const Game = Node.simulation(only("Field", Effect.fnUntraced(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    const one = yield* Fighter.add("One", { team: "red", x: 2, until: "0.5 seconds" })
    const two = yield* Fighter.add("Two", { team: "red", x: 4 })
    const foe = yield* Fighter.add("Foe", { team: "blue", x: foeX })
    return { scout: yield* Scout.add("Scout"), one: one.ref, two: two.ref, foe: foe.ref }
  })))
  const story = yield* Story.simulate(Game)
  story.tick()
  const { one, two, foe } = story.read(({ one, two, foe }) => ({ one, two, foe }))
  expect(story.read(({ scout }) => scout.onTheRay)).toEqual([one, two, foe])
  expect(story.read(({ scout }) => scout.enemy)).toEqual(foe)
  story.tick(89)
  expect(story.read(({ scout }) => scout.pose).x).toBeCloseTo(foeX - width, 1)
  expect(story.read(({ scout }) => scout.onTheRay)).toEqual([two, foe])
  const at = { x: 4, y: 0 }
  expect(story.read(() => Body2D.point(at, { exclude: [one] }))).toEqual([two])
  expect(story.read(() => Body2D.point(at, { exclude: [one, two] }))).toEqual([])
  expect(story.read(() => Body2D.point(at, { exclude: [] }))).toEqual([two])
}).pipe(Effect.provide(Rapier2D.layer))))

it("is on its way between two ticks for a body of the page", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const seen: (readonly [y: number, speed: number])[] = []
  const Stone = only("Stone", Effect.fnUntraced(function*() {
    const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 })
    const all = Effect.all([Node.between(Effect.map(body.pose.get, ({ y }) => y)), Node.between(Effect.map(body.velocity.get, ({ y }) => y))])
    yield* Canvas.paint(() => Effect.map(all, now => (seen.push(now), null)))
  }))
  const view = Browser.surface(Stone, { size: [10, 10] }), story = yield* Story.run(view)
  const drawn = () => {
    seen.length = 0
    for (const alpha of [0, 0.5, 1]) story.paint(view, { alpha })
    return [...seen]
  }
  yield* story.tick(4)
  const last = drawn()[2]!
  yield* story.tick()
  const [from, half, to] = drawn()
  expect(from).toEqual(last)
  for (const i of [0, 1] as const) {
    expect(to![i]).toBeLessThan(from![i])
    expect(half![i]).toBeCloseTo((from![i] + to![i]) / 2, 9)
  }
})).pipe(Effect.provide([Rapier2D.layer, Canvas.layer]))))
