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

it("moves bodies by the time of their node, and holds them still without a new touch", () => Effect.runPromise(Effect.gen(function*() {
  const Hero = only("Hero", Effect.fnUntraced(function*() {
    const body = yield* Body2D.make(Body.kinematic({ shape: Shape.box(1, 1) }), { x: 0, y: 5 })
    yield* Node.process(body.slide({ x: 6, y: 0 }))
    return Effect.map(body.pose.get, ({ x }) => x)
  }))
  const Crate = only("Crate", Effect.fnUntraced(function*() {
    const body = yield* Body2D.make(Body.dynamic({ shape: Shape.box(1, 1), friction: 0 }), { x: 0, y: 0.5 })
    const log = yield* Node.state<readonly string[]>([])
    yield* Node.connect(body.entered, () => log.update(all => [...all, "in"]))
    yield* Node.connect(body.exited, () => log.update(all => [...all, "out"]))
    return { x: Effect.map(body.pose.get, ({ x }) => x), log: log.get, kick: body.push({ x: 2 }) }
  }))
  const Game = Node.simulation(only("Stage", Effect.fnUntraced(function*() {
    const speed = yield* Node.state(1)
    yield* Wall.add("Floor", { x: 0, y: -0.5, w: 100, h: 1 })
    const [hero, crate] = yield* Node.box("World", Node.timeScale(speed.get),
      Effect.all([Hero.add("Hero"), Crate.add("Crate")]))
    // Half speed from tick 61, a stop from 121 to 180 with a kick in it, then full speed.
    yield* Node.after("1 second", speed.set(0.5))
    yield* Node.after("2 seconds", speed.set(0))
    yield* Node.after("2500 millis", crate.kick)
    yield* Node.after("3 seconds", speed.set(1))
    return { hero, x: crate.x, log: crate.log }
  })))
  const story = yield* Story.simulate(Game), other = yield* Story.simulate(Game)
  const read = () => story.read(stage => Effect.all(stage))
  story.tick(60)
  const { hero: full } = read()
  expect(full).toBeCloseTo(6, 1)
  story.tick(60)
  const slowed = read()
  expect(slowed.hero - full).toBeCloseTo(3, 1)
  story.tick(60)
  // The kick waits, and the hero does not go on with the speed it had.
  expect(read()).toEqual(slowed)
  story.tick(60)
  expect(read().hero - slowed.hero).toBeCloseTo(6, 1)
  // It leaves at 2 a second, and a friction of 0.25 with the floor stops it.
  expect(read().x).toBeCloseTo(2 ** 2 / (2 * 0.25 * 9.81), 1)
  expect(read().log).toEqual(["in"])

  other.tick(150)
  other.restore(other.checkpoint())
  other.tick(90)
  expect(JSON.stringify(other.checkpoint())).toBe(JSON.stringify(story.checkpoint()))
}).pipe(Effect.provide(Rapier2D.layer))))

it("moves a body by its own time from the tick in which it joins", () => Effect.runPromise(Effect.gen(function*() {
  const Drone = Node.Service<{ readonly Drone: true }>()("Drone", {
    make: Effect.fnUntraced(function*({ scale }: { readonly scale: number }) {
      const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 4 * scale, vx: 6 })
      yield* Node.timeScale(Effect.succeed(scale))
      return Effect.map(body.pose.get, ({ x }) => x)
    })
  })
  const Game = Node.simulation(only("Sky", Effect.fnUntraced(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    const drones = yield* Node.group("Drones", Drone)
    yield* Node.after("1 second", Effect.forEach([0, 0.5, 1, 2], scale => drones.spawn({ scale })))
    return { at: Effect.flatMap(drones.all, all => Effect.all(all)) }
  })))
  const story = yield* Story.simulate(Game)
  // They join in this tick, and go 6 a second.
  for (const count of [60, 1]) {
    story.tick(count)
    const ticks = count === 60 ? 1 : 2
    story.read(sky => sky.at).forEach((x, i) => expect(x).toBeCloseTo([0, 0.05, 0.1, 0.2][i]! * ticks, 5))
  }
  expect(story.read(sky => sky.at)).toHaveLength(4)
}).pipe(Effect.provide(Rapier2D.layer))))

it("says what is in the way of a body whose time stands still, and does not move it", () => Effect.runPromise(Effect.gen(function*() {
  const Hero = only("Hero", Effect.fnUntraced(function*() {
    const body = yield* Body2D.make(Body.kinematic({ shape: Shape.box(1, 1) }), { x: 0, y: 0.52 })
    const seen = yield* Node.state({ grounded: false, touches: 0, x: 6 })
    return {
      pose: body.pose.get, velocity: body.velocity.get, seen: seen.get,
      // Whoever does this need not stand still.
      run: Effect.flatMap(body.slide({ x: 6, y: -1 }), ({ grounded, collisions, velocity }) =>
        seen.set({ grounded, touches: collisions.length, x: velocity.x }))
    }
  }))
  const Game = Node.simulation(only("Hall", Effect.fnUntraced(function*() {
    const speed = yield* Node.state(1)
    yield* Wall.add("Floor", { x: 0, y: -0.5, w: 40, h: 1 })
    yield* Wall.add("Wall", { x: 3, y: 0, w: 1, h: 40 })
    const hero = yield* Node.box("World", Node.timeScale(speed.get), Hero.add("Hero"))
    yield* Node.process(hero.run)
    yield* Node.after("1 second", speed.set(0))
    yield* Node.after("2 seconds", speed.set(1))
    return hero
  })))
  const story = yield* Story.simulate(Game)
  const read = () => story.read(({ pose, velocity, seen }) => Effect.all({ pose, velocity, seen }))
  story.tick(60)
  const there = read()
  // The face of the wall is at 2.5, and the hero reaches half a meter to each side.
  expect(there.pose.x).toBeCloseTo(2, 1)
  expect(there.seen).toMatchObject({ grounded: true })
  expect(there.seen.touches).toBeGreaterThan(0)
  story.tick(30)
  const stopped = read()
  expect(stopped.pose).toEqual(there.pose)
  expect(stopped.seen.grounded).toBe(true)
  expect(stopped.seen.touches).toBeGreaterThan(0)
  expect(stopped.seen.x).toBeCloseTo(0, 1)
  expect(stopped.velocity.x).toBeCloseTo(0, 1)
  story.tick(60)
  expect(read().pose.x).toBeCloseTo(there.pose.x, 2)
}).pipe(Effect.provide(Rapier2D.layer))))
