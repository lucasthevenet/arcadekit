/**
 * Bodies below a time scale, on the real solver, in the plane and in space. One solver steps all bodies, so one that is
 * slower than another is given less of each step. What it does then has to be what it does in a step that is as short.
 */
import { Effect, type Layer } from "effect"
import { describe, expect, it } from "vitest"
import { Node } from "arcadekit"
import { Query, World } from "arcadekit/ecs"
import * as Plane from "arcadekit/physics/2d"
import * as Space from "arcadekit/physics/3d"
import { Inspect } from "arcadekit/inspect"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Rapier3D } from "@arcadekit/rapier/3d"

type Making<A> = Effect.Effect<A, never, any>
interface Motion {
  readonly x: number
  readonly y: number
  readonly turn: number
}
/** A body of either dimension, seen in the plane. */
interface Body {
  readonly pose: Effect.Effect<Motion>
  readonly put: (x: number, y: number) => Effect.Effect<void>
  readonly velocity: Effect.Effect<Motion>
  readonly push: (x: number, y: number) => Effect.Effect<void>
  readonly slide: (x: number, y: number) => Effect.Effect<number>
  readonly entered: Node.Heard<Node.Ref>
  readonly exited: Node.Heard<Node.Ref>
  readonly touching: Effect.Effect<number>
}
interface Looks {
  readonly kind?: "dynamic" | "fixed" | "kinematic"
  readonly size?: readonly [width: number, height: number]
  readonly x?: number
  readonly y?: number
  readonly vx?: number
  readonly vy?: number
  readonly spin?: number
  readonly gravityScale?: number
  readonly damping?: number
  readonly bounce?: number
  /** It hangs on this node, which is where the other end of a stick of this length turns. */
  readonly on?: { readonly node: Node.Ref; readonly x: number; readonly y: number }
}
interface Kit {
  readonly layer: Layer.Layer<any, unknown>
  readonly setup: (gravity: number) => Making<void>
  readonly body: (looks: Looks) => Making<Body>
}
const material = ({ gravityScale = 1, damping = 0, bounce = 0 }: Looks) =>
  ({ gravityScale, linearDamping: damping, angularDamping: damping, restitution: bounce })

const plane: Kit = {
  layer: Rapier2D.layer,
  setup: gravity => Plane.Body2D.setup({ gravity: { x: 0, y: -gravity } }),
  body: looks => Effect.gen(function*() {
    const { kind = "dynamic", size: [w, h] = [1, 1], x = 0, y = 0, vx = 0, vy = 0, spin = 0, on } = looks
    const body = yield* Plane.Body2D.make(Plane.Body[kind]({
      ...material(looks), shape: Plane.Shape.box(w, h),
      ...on && { joints: [Plane.Joint.revolute({ parent: Plane.Body2D.entity(on.node), anchor: { x: on.x, y: on.y } })] }
    }), { x, y, vx, vy, angular: spin })
    return {
      pose: Effect.map(body.pose.get, ({ x, y, angle }) => ({ x, y, turn: angle })), put: (x, y) => body.pose.set({ x, y, angle: 0 }),
      velocity: Effect.map(body.velocity.get, ({ x, y, angular }) => ({ x, y, turn: angular })),
      push: (x, y) => body.push({ x, y }), slide: (x, y) => Effect.map(body.slide({ x, y }), ({ velocity }) => velocity.x),
      entered: body.entered, exited: body.exited, touching: Effect.map(body.touching, all => all.length)
    }
  })
}
const space: Kit = {
  layer: Rapier3D.layer,
  setup: gravity => Space.Body3D.setup({ gravity: { x: 0, y: -gravity, z: 0 } }),
  body: looks => Effect.gen(function*() {
    const { kind = "dynamic", size: [w, h] = [1, 1], x = 0, y = 0, vx = 0, vy = 0, spin = 0, on } = looks
    const body = yield* Space.Body3D.make(Space.Body[kind]({
      ...material(looks), shape: Space.Shape.box(w, h, w),
      ...on && { joints: [Space.Joint.revolute({ parent: Space.Body3D.entity(on.node), axis: { x: 0, y: 0, z: 1 }, anchor: { x: on.x, y: on.y, z: 0 } })] }
    }), { x, y, z: 0, vx, vy, angular: { x: 0, y: 0, z: spin } })
    return {
      pose: Effect.map(body.pose.get, ({ x, y, rotation: { z, w } }) => ({ x, y, turn: 2 * Math.atan2(z, w) })),
      put: (x, y) => body.pose.set({ x, y, z: 0, rotation: { x: 0, y: 0, z: 0, w: 1 } }),
      velocity: Effect.map(body.velocity.get, ({ x, y, angularZ }) => ({ x, y, turn: angularZ })),
      push: (x, y) => body.push({ x, y }), slide: (x, y) => Effect.map(body.slide({ x, y, z: 0 }), ({ velocity }) => velocity.x),
      entered: body.entered, exited: body.exited, touching: Effect.map(body.touching, all => all.length)
    }
  })
}

const only = <A>(name: string, make: Making<A>) =>
  Node.implement(Node.Contract<{ readonly [name]: true }, A>()(name), { make: () => make as Effect.Effect<A, never, Node.Making> })
interface Scene<A, L> {
  readonly gravity?: number
  /** The scale of the actor in each tick. */
  readonly scale: (tick: number) => number
  /** Something that has the usual time, so that the solver cannot take a smaller step for all. */
  readonly beside?: boolean
  /** What stands around, which has the usual time too. */
  readonly level?: Making<L>
  readonly actor: Making<A> | ((level: L) => Making<A>)
  /** What somebody else does with the actor in a tick, whose own processes wait while it stands still. */
  readonly act?: (actor: A, tick: number) => Effect.Effect<unknown>
}
const game = <A, L>(kit: Kit, { gravity = 0, scale, beside = true, level = Effect.void as never, actor, act = () => Effect.void }: Scene<A, L>) =>
  Node.simulation(only("Root", Effect.gen(function*() {
    yield* kit.setup(gravity)
    const around = yield* only("Level", level).add("Level")
    if (beside) yield* only("Beside", kit.body({ x: 90, gravityScale: 0 })).add("Beside")
    const { time, made } = yield* only("Actor", Effect.gen(function*() {
      const time = yield* Node.timeScale(scale(1))
      return { time, made: yield* typeof actor === "function" ? actor(around) : actor }
    })).add("Actor")
    // A change counts from the next tick on.
    yield* Node.process(Effect.flatMap(Node.tick, tick => Effect.andThen(time.set(scale(tick + 1)), act(made, tick))))
    return { made, around }
  })))
/** What the actor of a scene looks like after each tick. */
const play = <A, L, B>(kit: Kit, scene: Scene<A, L>, count: number, see: (actor: A, level: L) => Effect.Effect<B>) => Effect.runPromise(Effect.gen(function*() {
  const story = yield* Story.simulate(game(kit, scene))
  return Array.from({ length: count }, () => {
    story.tick()
    return story.read(({ made, around }) => see(made, around))
  })
}).pipe(Effect.provide(kit.layer), Effect.orDie) as Effect.Effect<readonly B[]>)
/** Go on from a checkpoint at every tick, and compare the bytes at the end. */
const replays = <A, L>(kit: Kit, scene: Scene<A, L>, count: number) => Effect.runPromise(Effect.gen(function*() {
  const Game = game(kit, scene), story = yield* Story.simulate(Game), other = yield* Story.simulate(Game), saves: string[] = []
  for (let tick = 0; tick < count; tick++) {
    saves.push(story.checkpoint())
    story.tick()
  }
  const end = story.checkpoint()
  saves.forEach((save, tick) => {
    other.restore(save)
    other.tick(count - tick)
    expect(other.checkpoint() === end, `from tick ${tick}`).toBe(true)
  })
}).pipe(Effect.provide(kit.layer)) as Effect.Effect<void>)

const both = (body: Body) => Effect.all([body.pose, body.velocity])
const close = (one: readonly (readonly [Motion, Motion])[], two: readonly (readonly [Motion, Motion])[], digits = 3) =>
  one.forEach(([pose, velocity], at) => {
    for (const key of ["x", "y", "turn"] as const) {
      expect(pose[key], `${key} after tick ${at + 1}`).toBeCloseTo(two[at]![0][key], digits)
      expect(velocity[key], `velocity ${key} after tick ${at + 1}`).toBeCloseTo(two[at]![1][key], digits)
    }
  })
const stops = (from: number, to: number) => (tick: number) => tick >= from && tick < to ? 0 : 1

describe.each([["in the plane", plane], ["in space", space]] as const)("a body %s", (_, kit) => {
  const thrown = kit.body({ vx: 1, vy: 4, spin: 2, damping: 0.4, gravityScale: 0.8 })
  const paces: Record<string, (tick: number) => number> = {
    "1 / 10": () => 1 / 10, "1 / 2": () => 1 / 2, "1 / 3": () => 1 / 3, "1": () => 1, "3": () => 3,
    "1, then 1 / 2, then 1": tick => tick > 20 && tick <= 60 ? 1 / 2 : 1, "3, then 0, then 1 / 3": tick => tick <= 10 ? 3 : tick <= 30 ? 0 : 1 / 3
  }
  it.each(Object.entries(paces))("beside a faster one moves as in a step that is as short, at %s", async (_, scale) => {
    const scene = { gravity: 10, scale, actor: thrown }
    const [scaled, alone] = await Promise.all([play(kit, scene, 100, both), play(kit, { ...scene, beside: false }, 100, both)])
    close(scaled, alone)
    // A pull of 8 and then a drag of 0.4, worked out for steps of that length.
    const at = { x: 0, y: 0, turn: 0 }, now = { x: 1, y: 4, turn: 2 }
    for (let tick = 1; tick <= 100; tick++) {
      const dt = scale(tick) / 60, drag = 1 / (1 + 0.4 * dt)
      now.y -= 8 * dt
      for (const key of ["x", "y", "turn"] as const) {
        at[key] += now[key] * dt
        now[key] *= drag
      }
    }
    const [pose, velocity] = scaled.at(-1)!
    expect(velocity).toEqual({ x: expect.closeTo(now.x, 2), y: expect.closeTo(now.y, 1), turn: expect.closeTo(now.turn, 2) })
    expect(pose.x).toBeCloseTo(at.x, 1)
    expect(Math.abs(pose.y - at.y)).toBeLessThan(1.5)
    expect(Math.cos(pose.turn)).toBeCloseTo(Math.cos(at.turn), 1)
  })

  it("goes on from any tick of a change of pace", () =>
    replays(kit, { gravity: 10, scale: tick => tick <= 10 ? 3 : tick <= 20 ? 0 : 1 / 3, actor: thrown }, 40))

  it("moves as usual beside a faster one, and once that has left", async () => {
    // The pull and the drag that the solver has for it are others while the fast one is there.
    const leaves = Effect.andThen(kit.body({ x: 50 }), Node.process(Effect.flatMap(Node.tick, tick => tick === 15 ? Node.free : Effect.void)))
    const scene = { gravity: 10, scale: () => 3, actor: leaves, level: thrown, beside: false }
    const seen = await play(kit, scene, 60, (_, body) => both(body))
    close(seen, await play(kit, { ...scene, scale: () => 1, actor: kit.body({ x: 50 }) }, 60, (_, body) => both(body)))
    await replays(kit, scene, 30)
  })

  it("has the usual pace beside a faster one", async () => {
    const seen = await play(kit, { scale: tick => tick <= 30 ? 3 : 1, actor: kit.body({ x: 50 }), level: kit.body({ vx: 6 }) }, 60, (_, body) => both(body))
    seen.forEach(([{ x }, { x: vx }], at) => {
      expect(x).toBeCloseTo((at + 1) / 10, 4)
      expect(vx).toBeCloseTo(6, 5)
    })
  })

  it("stops in mid-air, and then goes on as if nothing had been", async () => {
    const scene = { gravity: 10, actor: kit.body({ vx: 1, vy: 4, spin: 2 }) }
    const usual = await play(kit, { ...scene, scale: () => 1 }, 60, both)
    const stopped = await play(kit, { ...scene, scale: stops(21, 51) }, 90, both)
    expect(stopped).toEqual([...usual.slice(0, 20), ...Array.from({ length: 30 }, () => usual[19]), ...usual.slice(20)])
    // When everything stands still, so does the solver's part in it.
    const alone = await play(kit, { ...scene, scale: stops(21, 51), beside: false }, 90, both)
    expect(alone).toEqual(stopped)
    await replays(kit, { ...scene, scale: stops(21, 51) }, 70)
  })

  /** Counts what a body hears. */
  const counted = (looks: Looks) => Effect.gen(function*() {
    const body = yield* kit.body(looks), entered = yield* Node.state(0), exited = yield* Node.state(0)
    yield* Node.connect(body.entered, () => entered.update(n => n + 1))
    yield* Node.connect(body.exited, () => exited.update(n => n + 1))
    return { body, heard: Effect.all([entered.get, exited.get, body.touching]) }
  })
  const floor = kit.body({ kind: "fixed", size: [40, 1], y: -0.5 })

  it("stops while it touches the floor, and does not touch it anew", async () => {
    // It comes down and rests, long enough to fall asleep in one of them.
    for (const [from, to] of [[25, 60], [90, 120]] as const) {
      const scene = { gravity: 10, scale: stops(from, to), level: floor, actor: counted({ y: 0.7 }) }
      const seen = await play(kit, scene, 160, ({ heard }) => heard)
      expect(seen.findIndex(([entered]) => entered > 0)).toBeLessThan(from - 2)
      expect(seen.slice(from - 2).every(it => it.join() === "1,0,1"), `${from} to ${to}: ${seen.join(" ")}`).toBe(true)
    }
    await replays(kit, { gravity: 10, scale: stops(25, 40), level: floor, actor: counted({ y: 0.7 }) }, 60)
  })

  it("stops while another lies on it that stops too", async () => {
    const pile = Effect.gen(function*() {
      const low = yield* only("Low", counted({ y: 0.55 })).add("Low")
      return { low, high: yield* counted({ y: 1.6 }) }
    })
    const seen = await play(kit, { gravity: 10, scale: stops(25, 60), level: floor, actor: pile }, 120, ({ low, high }) => Effect.all([low.heard, high.heard]))
    // The low one touches the floor and the high one.
    expect(seen.slice(23).every(it => it.join() === "2,0,2,1,0,1"), seen.join(" ")).toBe(true)
  })

  it("stands in the way of others while it is stopped, and they do not move it", async () => {
    const scene = {
      scale: stops(5, 100), actor: counted({}),
      level: kit.body({ x: -3, vx: 6, bounce: 1 })
    }
    const seen = await play(kit, scene, 160, ({ body, heard }) => Effect.all([body.pose, heard]))
    expect(seen.map(([{ x }]) => x)).toEqual(seen.map(() => 0))
    expect(seen.at(-1)![1]).toEqual([1, 1, 0])
  })

  it("keeps what it is pushed with while it is stopped, and is pushed the same when it is slow", async () => {
    // It weighs one kilogram.
    const scene = (scale: (tick: number) => number) => ({
      scale, actor: kit.body({}), act: (body: Body, tick: number) => tick === 10 || tick === 12 ? body.push(1, 2) : Effect.void
    })
    const stopped = await play(kit, scene(stops(10, 30)), 60, both)
    expect(stopped.slice(0, 29).map(([{ x }, { x: vx }]) => [x, vx])).toEqual(Array.from({ length: 29 }, () => [0, 0]))
    expect(stopped[29]![1]).toMatchObject({ x: 2, y: 4 })
    expect(stopped[59]![0].x).toBeCloseTo(31 * 2 / 60, 4)
    const slow = await play(kit, scene(() => 1 / 3), 60, both)
    expect(slow[59]![1].x).toBeCloseTo(2, 5)
    expect(slow[59]![1].y).toBeCloseTo(4, 5)
    expect(slow[59]![0].x).toBeCloseTo((51 + 49) / 60 / 3, 4)
    await replays(kit, scene(stops(10, 30)), 40)
  })

  it("does not fall asleep because it is slow", async () => {
    const seen = await play(kit, { scale: () => 1 / 10, actor: kit.body({ vx: 0.5, spin: 0.5 }) }, 600, both)
    const [{ x, turn }, { x: vx }] = seen.at(-1)!
    expect([x, turn, vx]).toEqual([expect.closeTo(0.5, 3), expect.closeTo(0.5, 3), expect.closeTo(0.5, 5)])
  })

  it("slides by its own time, stops on the way, and neither moves nor breaks when it slides while it stands still", async () => {
    const wall = kit.body({ kind: "fixed", size: [1, 40], x: 3 })
    // Its velocity stays that of the last time it slid, so it goes on by itself.
    const slides = (scale: (tick: number) => number, when: (tick: number) => boolean) => play(kit, {
      scale, level: wall, actor: Effect.gen(function*() {
        return { body: yield* kit.body({ kind: "kinematic" }), left: yield* Node.state<number>(0) }
      }), act: ({ body, left }, tick) => when(tick) ? Effect.flatMap(body.slide(3, 0), left.set) : Effect.void
    }, 120, ({ body, left }) => Effect.all([Effect.map(body.pose, ({ x }) => x), left.get]))
    const half = await slides(() => 1 / 2, () => true)
    expect(half[39]).toEqual([expect.closeTo(1, 2), expect.closeTo(3, 2)])
    // The face of the wall is at 2.5.
    expect(half.at(-1)![0]).toBeGreaterThan(1.9)
    expect(half.at(-1)![0]).toBeLessThan(2.01)
    // It comes as fast as 0.15 in a tick, and does not run into the wall.
    const fast = await slides(() => 3, () => true)
    expect(fast[9]![0]).toBeCloseTo(1.5, 2)
    expect(Math.max(...fast.map(([x]) => x))).toBeLessThan(2.01)
    expect(fast.at(-1)![0]).toBeGreaterThan(1.95)
    const stopped = await slides(stops(11, 41), tick => tick === 1 || tick === 20)
    expect(stopped[9]![0]).toBeCloseTo(0.5, 4)
    expect(stopped.slice(9, 40).every(([x]) => x === stopped[9]![0])).toBe(true)
    expect(stopped[30]![1]).toBeCloseTo(3, 3)
    expect(stopped[59]![0]).toBeCloseTo(1.5, 2)
  })

  it("hangs on what it hung on before it was stopped, from one stick", async () => {
    const pin = Effect.andThen(kit.body({ kind: "fixed", size: [0.1, 0.1] }), Node.self) as Making<Node.Ref>
    const scene = (scale: (tick: number) => number) => ({
      gravity: 10, scale, level: pin, actor: (node: Node.Ref) => kit.body({ x: 2, size: [0.2, 0.2], on: { node, x: -2, y: 0 } })
    })
    const usual = await play(kit, scene(() => 1), 60, both), stopped = await play(kit, scene(stops(21, 51)), 90, both)
    close(stopped, [...usual.slice(0, 20), ...Array.from({ length: 30 }, () => usual[19]!), ...usual.slice(20)], 2)
    for (const [{ x, y }] of stopped) expect(Math.hypot(x, y)).toBeCloseTo(2, 2)
    await replays(kit, scene(stops(21, 31)), 40)
    // It has as many bytes in the solver as one that was never stopped, so nothing was made twice.
    const bytes = (scale: (tick: number) => number, count: number) => Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.simulate(game(kit, scene(scale)))
      story.tick(count)
      return Inspect.metrics(story.state.game).physics[0]!.bytes
    }).pipe(Effect.provide(kit.layer)) as Effect.Effect<number>)
    expect(await bytes(stops(21, 31), 40)).toBe(await bytes(() => 1, 40))
  })

  it("lands on a level that has the usual time as when all of it is slow", async () => {
    const actor = kit.body({ x: 1, y: 2, vx: 1, bounce: 0.6 }), scene = { gravity: 10, scale: () => 1 / 2, beside: false }
    const land = await play(kit, { ...scene, level: floor, actor }, 300, both)
    // The solver goes through them in the order in which they joined.
    const all = Effect.andThen(only("Floor", floor).add("Floor"), only("Ball", actor).add("Ball"))
    const slow = await play(kit, { ...scene, actor: all }, 300, both)
    expect(land).toEqual(slow)
    expect(land.at(-1)![0].y).toBeCloseTo(0.5, 1)
    // A level that stands still is as good a level as any.
    const held = await play(kit, { gravity: 10, scale: () => 0, beside: false, level: actor, actor: floor }, 150, (_, body) => both(body))
    const usual = await play(kit, { gravity: 10, scale: () => 1, beside: false, level: actor, actor: floor }, 150, (_, body) => both(body))
    expect(held).toEqual(usual)
  })

  it("is put elsewhere while it is stopped, and one that joins then waits too", async () => {
    const scene = {
      gravity: 10, scale: stops(1, 20), actor: kit.body({ x: 0.1, y: 5.3, vx: 1 }),
      act: (body: Body, tick: number) => tick === 10 ? body.put(-3.3, 7.1) : Effect.void
    }
    const seen = await play(kit, scene, 30, body => body.pose)
    expect(seen.slice(0, 9).map(({ x, y }) => [x, y])).toEqual(Array.from({ length: 9 }, () => [0.1, 5.3]))
    expect(seen.slice(10, 19).map(({ x, y }) => [x, y])).toEqual(Array.from({ length: 9 }, () => [-3.3, 7.1]))
    expect(seen.at(-1)!.x).toBeCloseTo(-3.3 + 11 / 60, 4)
    expect(seen.at(-1)!.y).toBeLessThan(7.1)
    await replays(kit, scene, 25)
  })
})

it("the bodies of an ECS world fall by the time of the node that has the world", () => Effect.runPromise(Effect.gen(function*() {
  const Fall = World.define(Plane.Physics2D.define({ gravity: { x: 0, y: -10 } })), Bodies = Query.make({ read: { pose: Plane.Body.Pose } })
  const falling = (scale: number) => Story.simulate(Node.simulation(only("Root", Effect.gen(function*() {
    yield* Node.timeScale(scale)
    const held = yield* World.add("World", Fall, world => {
      world.spawn(Plane.Body.prefab, Plane.Body.at(Plane.Body.dynamic({ shape: Plane.Shape.circle(0.5) }), { x: 0, y: 0, vx: 3 }))
    })
    return Effect.map(held.view, view => view.rows(Bodies)[0]!.pose)
  }))))
  const usual = yield* falling(1), slow = yield* falling(1 / 2), still = yield* falling(0)
  usual.tick(60)
  slow.tick(120)
  still.tick(60)
  expect(slow.read(pose => pose).x).toBeCloseTo(3, 4)
  // A finer step is a finer fall, so they differ a little.
  expect(slow.read(pose => pose).y).toBeCloseTo(-5, 1)
  expect(usual.read(pose => pose).y).toBeCloseTo(-5, 1)
  expect(still.read(pose => pose)).toMatchObject({ x: 0, y: 0 })
}).pipe(Effect.provide(Rapier2D.layer))))
