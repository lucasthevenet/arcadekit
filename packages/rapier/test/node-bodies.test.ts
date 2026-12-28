/** Bodies and areas as nodes, on the real solver, in the plane and in space. */
import { Effect, Option } from "effect"
import { expect, it } from "vitest"
import { Node, Node2D } from "arcadekit"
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

it("moves a kinematic body in the time of its node, which keeps its velocity", () => Effect.runPromise(Effect.gen(function*() {
  // One that goes on by itself, one that slides, and one that only the solver moves.
  const Lift = only("Lift", () => Effect.map(Body2D.make(Body.kinematic({ shape: Shape.box(1, 1) }), { x: 0, y: 0, vx: 6 }),
    ({ pose, velocity }) => ({ x: Effect.map(pose.get, ({ x }) => x), speed: Effect.map(velocity.get, ({ x }) => x) })))
  const Hero = only("Hero", Effect.fnUntraced(function*() {
    const { slide, pose } = yield* Body2D.make(Body.kinematic({ shape: Shape.box(1, 1) }), { x: 0, y: 10 })
    const speed = yield* Node.state(0)
    const go = Effect.flatMap(slide({ x: 6, y: 0 }), ({ velocity }) => speed.set(velocity.x))
    yield* Node.process(go)
    return { x: Effect.map(pose.get, ({ x }) => x), speed: speed.get, go }
  }))
  const Rock = only("Rock", () => Effect.map(Body2D.make(Body.dynamic({ shape: Shape.box(1, 1) }), { x: 0, y: 20, vx: 6 }),
    ({ pose, velocity }) => ({ x: Effect.map(pose.get, ({ x }) => x), speed: Effect.map(velocity.get, ({ x }) => x) })))
  const Game = Node.simulation(only("Shaft", Effect.fnUntraced(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    // The hero stops at 1.53. A slow step to 1.5 is still free, and one at full speed from there would not be.
    yield* Wall.add("Wall", { x: 2.53, y: 10, w: 1, h: 4 })
    const scale = yield* Node.state(1)
    const all = yield* Node.box("Slow", Node.timeScale(scale.get), Effect.all([Lift.add("Lift"), Hero.add("Hero"), Rock.add("Rock")]))
    yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 10 ? scale.set(0.5) : tick === 20 ? scale.set(0)
      // Somebody else can ask it to slide while its time stands still.
      : tick === 25 ? all[1].go : tick === 30 ? scale.set(1) : Effect.void))
    return Effect.all(all.map(({ x, speed }) => Effect.all([x, speed])))
  })))
  const story = yield* Story.simulate(Game)
  const near = (...rows: readonly (readonly [x: number, speed: number])[]) => rows.map(row => row.map(n => expect.closeTo(n, 3)))
  const read = () => story.read(all => all)
  story.tick(10)
  expect(read()).toEqual(near([1, 6], [1, 6], [1, 6]))
  story.tick(10)
  expect(read()).toEqual(near([1.5, 6], [1.5, 6], [2, 6]))
  story.tick(10)
  expect(read()).toEqual(near([1.5, 6], [1.5, 6], [3, 6]))
  const saved = story.checkpoint()
  story.tick(10)
  expect(read()).toEqual([...near([2.5, 6]), [expect.closeTo(1.53, 1), expect.closeTo(0, 1)], ...near([4, 6])])
  const end = story.checkpoint()
  story.restore(saved)
  story.tick(10)
  expect(story.checkpoint()).toBe(end)
}).pipe(Effect.provide(Rapier2D.layer))))
