/** Bodies on land, on the real solver. */
import { Effect, Layer, Option } from "effect"
import { expect, it } from "vitest"
import { Known, Node } from "arcadekit"
import { Land } from "arcadekit/land"
import { Body, Body3D, Groups, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { native } from "../dist/internal/native.js"

type Vector = { readonly x: number; readonly y: number; readonly z: number }
const down: Vector = { x: 0, y: -1, z: 0 }
const run = (test: Effect.Effect<void, unknown, any>) => Effect.runPromise(test.pipe(Effect.provide(Jolt3D.layer)) as Effect.Effect<void>)

/** A body that counts what it meets. */
class Thing extends Node.Service<Thing>()("Thing", {
  make: Effect.fnUntraced(function*({ body, at }: { readonly body: Body.Definition; readonly at: Body.Initial }) {
    const made = yield* Body3D.make(body, at), met = yield* Node.state<readonly Node.Ref[]>([]), left = yield* Node.state<readonly Node.Ref[]>([])
    yield* Node.connect(made.entered, ref => met.update(all => [...all, ref]))
    yield* Node.connect(made.exited, ref => left.update(all => [...all, ref]))
    return { ...made, met: met.get, left: left.get, node: yield* Node.self }
  })
}) {}
const ball = (options: Partial<Body.Options> = {}) => Body.dynamic({ shape: Shape.sphere(0.5), ...options })
const box = (options: Partial<Body.Options> = {}) => Body.dynamic({ shape: Shape.box(1, 1, 1), ...options })

/** A story of a game with only this root. */
const simulate = <A, R>(make: Effect.Effect<A, never, R>) =>
  Story.simulate(Node.simulation(Node.implement(Node.Contract<{ readonly Root: true }, A>()("Root"), { make: () => make })) as never) as
    Effect.Effect<Story.Story<{ root: A } & any>, never, any>

const waves = Land.make({ width: 128, depth: 128, height: (x, z) => 0.002 * x * x + 0.001 * z * z + 0.1 * x })
const level = (options: Partial<Land.Calculated> = {}) => Land.make({ width: 64, depth: 64, height: () => 0, ...options })

it("holds a body at the height that the land says, on its slope", () => run(Effect.gen(function*() {
  const story = yield* simulate(Effect.gen(function*() {
    const land = yield* Land.add("Land", level({ height: x => x / 4 }), { friction: 1 })
    const crate = yield* Thing.add("Crate", { body: box({ friction: 1 }), at: { x: 9.3, y: 4, z: -7.1 } })
    return { land, crate }
  }))
  story.tick(180)
  const { x, y, z } = story.read(({ crate }) => crate.pose.get), slope = Math.atan(1 / 4)
  // The middle of a crate that lies on a slope is half its side above it, along the way up from there.
  expect(y).toBeCloseTo(x / 4 + 0.5 / Math.cos(slope), 1)
  expect(Math.hypot(x - 9.3, z + 7.1)).toBeLessThan(0.5)
  expect(story.read(({ crate }) => crate.met)).toContainEqual(story.read(({ land }) => land.node))
  expect(story.read(({ crate }) => crate.touching)).toEqual([story.read(({ land }) => land.node)])
})))

it("answers a ray as `Land.at` does", () => run(Effect.gen(function*() {
  const story = yield* simulate(Effect.gen(function*() {
    const land = yield* Land.add("Land", waves)
    return { land: land.node }
  }))
  story.tick()
  const land = story.read(root => root.land)
  let worst = 0, turned = 0
  for (let i = 0; i < 300; i++) {
    const x = -63.11 + i * 0.42, z = -60.3 + i * 37 % 121
    const hit = Option.getOrThrow(story.read(() => Body3D.raycast({ x, y: 100, z }, down, 300))), place = story.read(() => Land.at(x, z))
    if (place._tag !== "Ground") throw new Error("Expected ground")
    expect(hit.node).toEqual(land)
    worst = Math.max(worst, Math.abs(100 - hit.distance - place.height))
    turned = Math.max(turned, Math.abs(hit.normal.x - place.normal.x), Math.abs(hit.normal.z - place.normal.z))
  }
  expect(worst).toBeLessThan(0.0005)
  expect(turned).toBeLessThan(0.0005)
  // From below there is something as well, and beside the land there is nothing.
  expect(Option.isNone(story.read(() => Body3D.raycast({ x: 90, y: 100, z: 0 }, down, 300)))).toBe(true)
  expect(story.read(() => Land.at(90, 0))).toEqual({ _tag: "Outside" })
})))

it("meets the land with a long ray that crosses many tiles", () => run(Effect.gen(function*() {
  const story = yield* simulate(Land.add("Land", Land.make({ width: 1024, depth: 1024, height: x => x > 400 ? 60 : 0 })))
  story.tick()
  const hit = Option.getOrThrow(story.read(() => Body3D.raycast({ x: -500, y: 30, z: -500 }, { x: 1, y: 0, z: 1 }, 2000)))
  expect(hit.point.x).toBeCloseTo(400.5, 1)
  expect(hit.point.z).toBeCloseTo(400.5, 1)
})))

it("lets a body fall through a hole and off the border", () => run(Effect.gen(function*() {
  const pit = level({ height: (x, z) => Math.hypot(x, z) < 5 ? undefined : 0 })
  const story = yield* simulate(Effect.gen(function*() {
    yield* Land.add("Land", pit)
    return {
      hole: yield* Thing.add("Hole", { body: ball(), at: { x: 0, y: 1, z: 0 } }),
      beside: yield* Thing.add("Beside", { body: ball(), at: { x: 40, y: 1, z: 0 } }),
      on: yield* Thing.add("On", { body: ball(), at: { x: 20, y: 1, z: 0 } })
    }
  }))
  story.tick(120)
  const height = (name: "hole" | "beside" | "on") => story.read(root => root[name].pose.get).y
  expect(height("hole")).toBeLessThan(-10)
  expect(height("beside")).toBeLessThan(-10)
  expect(height("on")).toBeCloseTo(0.5, 1)
  expect(story.read(() => Land.at(0, 0))).toEqual({ _tag: "Hole" })
})))

it("stops a body that is faster than its own size in a tick", () => run(Effect.gen(function*() {
  const story = yield* simulate(Effect.gen(function*() {
    yield* Land.add("Land", level())
    return yield* Thing.add("Shell", { body: ball({ ccd: true }), at: { x: 0, y: 50, z: 0, vy: -900 } })
  }))
  story.tick(30)
  expect(story.read(shell => shell.pose.get).y).toBeGreaterThan(0.4)
})))

/** Two lands that touch at x 0. */
const west = level({ at: { x: -32, z: 0 }, height: x => x / 20 }), east = level({ at: { x: 32, z: 0 }, height: x => x / 20 })

it("rolls over the border of two lands, and says which one it is on", () => run(Effect.gen(function*() {
  const story = yield* simulate(Effect.gen(function*() {
    const one = yield* Land.add("West", west, { friction: 0 }), two = yield* Land.add("East", east, { friction: 0 })
    const roller = yield* Thing.add("Ball", { body: ball({ friction: 0 }), at: { x: -8, y: 0.12, z: 3, vx: 12, vy: 0.6 } })
    return { roller, one: one.node, two: two.node }
  }))
  let hop = 0
  for (let tick = 0; tick < 70; tick++) {
    story.tick()
    const { x, y } = story.read(root => root.roller.velocity.get)
    if (tick > 15) hop = Math.max(hop, Math.abs(y - x / 20))
  }
  const [met, left] = [story.read(root => root.roller.met), story.read(root => root.roller.left)]
  const [one, two] = [story.read(root => root.one), story.read(root => root.two)]
  expect(hop).toBeLessThan(0.05)
  expect(met).toEqual([one, two])
  expect(left).toEqual([one])
  const under = (x: number, filter = {}) => Option.map(story.read(() => Body3D.raycast({ x, y: 50, z: -9 }, down, 90, filter)), hit => hit.node)
  expect(under(-5)).toEqual(Option.some(one))
  expect(under(5)).toEqual(Option.some(two))
  // One of them can be left out.
  expect(under(5, { exclude: two })).toEqual(Option.none())
  expect(under(-5, { exclude: two })).toEqual(Option.some(one))
  expect(story.read(() => Body3D.overlap(Shape.sphere(1), { x: 0, y: 0, z: 0 }))).toEqual([one, two])
  expect(story.read(() => Body3D.overlap(Shape.sphere(1), { x: 0, y: 0, z: 0 }, { exclude: one }))).toEqual([two])
  const cast = Option.getOrThrow(story.read(() => Body3D.castShape(Shape.sphere(1), { x: 9, y: 20, z: 0 }, down, 90)))
  expect(cast.node).toEqual(two)
})))

it("gives each land its own friction, bounce and groups", () => run(Effect.gen(function*() {
  const flat = (x: number) => level({ at: { x, z: 0 } }), left = Groups.make(1, 2)
  const story = yield* simulate(Effect.gen(function*() {
    yield* Land.add("Ice", flat(-32), { friction: 0 })
    yield* Land.add("Rubber", flat(32), { restitution: 1, friction: 1 })
    yield* Land.add("Ghost", flat(96), { groups: left })
    const slider = (z: number, x: number) => ({ body: box({ friction: 0 }), at: { x, y: 0.5, z, vx: 4 } })
    return {
      ice: yield* Thing.add("OnIce", slider(0, -40)), rubber: yield* Thing.add("OnRubber", slider(0, 10)),
      bouncer: yield* Thing.add("Bouncer", { body: ball({ restitution: 1 }), at: { x: 30, y: 3, z: 9 } }),
      stands: yield* Thing.add("Stands", { body: ball({ groups: Groups.make(2, 1) }), at: { x: 90, y: 2, z: 0 } }),
      falls: yield* Thing.add("Falls", { body: ball({ groups: Groups.make(4) }), at: { x: 96, y: 2, z: 0 } }),
      fast: yield* Thing.add("Fast", { body: ball({ groups: Groups.make(4), ccd: true }), at: { x: 99, y: 9, z: 0, vy: -500 } })
    }
  }))
  let high = 0
  for (let tick = 0; tick < 120; tick++) {
    story.tick()
    if (tick > 60) high = Math.max(high, story.read(root => root.bouncer.pose.get).y)
  }
  const at = (name: "ice" | "rubber" | "stands" | "falls" | "fast") => story.read(root => root[name].pose.get)
  expect(at("ice").x).toBeGreaterThan(-33)
  expect(at("rubber").x).toBeLessThan(13)
  expect(high).toBeGreaterThan(2.5)
  expect(at("stands").y).toBeCloseTo(0.5, 1)
  expect(at("falls").y).toBeLessThan(-5)
  expect(at("fast").y).toBeLessThan(-100)
  const under = (groups: number) => Option.isSome(story.read(() => Body3D.raycast({ x: 90, y: 50, z: 9 }, down, 90, { groups })))
  expect([under(Groups.make(2, 1)), under(Groups.make(4))]).toEqual([true, false])
})))

it("lets a body that lies across two lands touch both", () => run(Effect.gen(function*() {
  const wide = Shape.box(4, 1, 4)
  const story = yield* simulate(Effect.gen(function*() {
    const west = yield* Land.add("West", level(), { friction: 1 }), east = yield* Land.add("East", level({ at: { x: 64, z: 0 } }), { friction: 0 })
    const crate = yield* Thing.add("Crate", { body: Body.dynamic({ shape: wide }), at: { x: 33, y: 0.5, z: 0.3 } })
    const gate = yield* Thing.add("Gate", { body: Body.fixed({ shape: wide, sensor: true }), at: { x: 33, y: 0.2, z: 10 } })
    // It slides on ice until its first corner is on the other land.
    const sled = yield* Thing.add("Sled", { body: Body.dynamic({ shape: wide, friction: 0 }), at: { x: 40, y: 0.5, z: -10, vx: -5 } })
    return { west, east, crate, gate, sled }
  })), both = story.read(({ west, east }) => [west.node, east.node])
  const refs = (all: readonly Node.Ref[]) => new Set(all.map(({ node }) => node))
  for (let tick = 0; tick < 300; tick++) {
    story.tick()
    const { x } = story.read(({ sled }) => sled.pose.get), touching = refs(story.read(({ sled }) => sled.touching))
    // A contact is from the start of a tick, in which it goes on by a twelfth of a metre.
    if (tick > 5 && Math.abs(x - 30) > 0.1 && Math.abs(x - 34) > 0.1) {
      expect(touching, `at x ${x}`).toEqual(refs([...x < 34 ? [both[0]!] : [], ...x > 30 ? [both[1]!] : []]))
    }
  }
  expect(refs(story.read(({ crate }) => crate.touching))).toEqual(refs(both))
  expect(story.read(({ crate }) => crate.left)).toEqual([])
  expect(refs(story.read(({ gate }) => gate.touching))).toEqual(refs(both))
})))

it("is as solid at its edge beside land that a body does not meet, and beside a gap", () => run(Effect.gen(function*() {
  const ghosts = Groups.make(2, 2), body = ball({ groups: Groups.make(1, 0xfffd) })
  const beside: readonly Effect.Effect<unknown, never, any>[] = [
    Effect.void, Land.add("Ghost", level({ at: { x: 64, z: 0 } }), { groups: ghosts }), Land.add("Gap", level({ at: { x: 65, z: 0 } }))
  ]
  const ways = yield* Effect.forEach(beside, Effect.fnUntraced(function*(other) {
    const story = yield* simulate(Effect.gen(function*() {
      yield* Land.add("Solid", level())
      yield* other
      return yield* Thing.add("Ball", { body, at: { x: 32.05, y: 0.6, z: 0.3 } })
    })), way: number[] = []
    for (let tick = 0; tick < 48; tick++) {
      story.tick()
      way.push(story.read(ball => ball.pose.get).y)
    }
    return way
  }))
  expect(ways[1]).toEqual(ways[0])
  expect(ways[2]).toEqual(ways[0])
  // It rolls off slowly.
  expect(ways[0]![35]).toBeGreaterThan(0.4)
})))

it("gives its memory back when the solver closes", async () => {
  const solver = await native(), hills = level({ height: x => x / 4 })
  /** The first place that is free for a shape. */
  const vacant = () => {
    const id = solver.land(0, 1, 0, 0, 0, 0, 0)
    solver.unshape(id)
    return id
  }
  const open = Effect.gen(function*() {
    const story = yield* simulate(Land.add("Land", hills))
    story.tick()
    return vacant()
  }).pipe(Effect.provide(Layer.fresh(Jolt3D.layer))) as Effect.Effect<number>
  const before = vacant()
  expect(await Effect.runPromise(open)).not.toBe(before)
  expect(vacant()).toBe(before)
})

it("slides a character up a slope that it can take", () => run(Effect.gen(function*() {
  const story = yield* simulate(Effect.gen(function*() {
    yield* Land.add("Land", level({ height: x => x < 0 ? 0 : x < 8 ? x / 2 : 4 + (x - 8) * 3 }))
    const walker = yield* Thing.add("Walker", { body: Body.kinematic({ shape: Shape.capsule(1, 0.4) }), at: { x: -4, y: 0.92, z: 0 } })
    const grounded = yield* Node.state(false)
    yield* Node.process(Effect.gen(function*() {
      const slide = yield* walker.slide({ x: 4, y: -3, z: 0 }, { maxSlope: 0.8, snap: 0.3 })
      yield* grounded.set(slide.grounded)
    }))
    return { pose: walker.pose.get, grounded: grounded.get }
  }))
  story.tick(120)
  const { x, y } = story.read(root => root.pose)
  expect(story.read(root => root.grounded)).toBe(true)
  expect(x).toBeGreaterThan(3)
  expect(x).toBeLessThan(9)
  expect(y).toBeGreaterThan(2)
})))

/** The second land comes and goes with a member of a group. */
class East extends Node.Service<East>()("East", { make: () => Land.add("Land", east) }) {}
const Sections = Effect.gen(function*() {
  yield* Land.add("West", west)
  const sections = yield* Node.group("Sections", East), at = yield* Node.state(0)
  yield* sections.spawn()
  // It is asleep by the time that its land goes.
  const crate = yield* Thing.add("Crate", { body: box({ friction: 0.9 }), at: { x: 10, y: 1, z: 5 } })
  const other = yield* Thing.add("Other", { body: box({ friction: 0.9 }), at: { x: -10, y: 0, z: 5 } })
  yield* Node.process(Effect.gen(function*() {
    const tick = yield* Node.tick
    yield* at.set(tick)
    if (tick === 150) yield* sections.free()
    if (tick === 200) yield* sections.spawn()
  }))
  return { crate, other }
})

it("wakes what lay on a land that goes, and nothing else", () => run(Effect.gen(function*() {
  const story = yield* simulate(Sections)
  story.tick(149)
  const rests = story.read(root => root.other.pose.get), lay = story.read(root => root.crate.pose.get).y
  story.tick(30)
  expect(story.read(root => root.crate.pose.get).y).toBeLessThan(lay - 0.5)
  expect(story.read(root => root.crate.touching)).toEqual([])
  expect(story.read(root => root.other.pose.get)).toEqual(rests)
})))

it("lets a body fall when the same land comes with groups that it does not meet", () => run(Effect.gen(function*() {
  class Plain extends Node.Service<Plain>()("Plain", {
    make: ({ groups }: { readonly groups: number }) => Effect.asVoid(Land.add("Land", level(), { groups }))
  }) {}
  const story = yield* simulate(Effect.gen(function*() {
    const plains = yield* Node.group("Plains", Plain)
    yield* plains.spawn({ groups: Groups.all })
    // The box lies still by then and is awake yet, so the solver would go on with the contact that it has.
    yield* Node.process(Effect.gen(function*() {
      if ((yield* Node.tick) !== 20) return
      yield* plains.free()
      yield* plains.spawn({ groups: Groups.make(1, 2) })
    }))
    return yield* Thing.add("Crate", { body: box({ groups: Groups.make(4) }), at: { x: 3, y: 0.5, z: 0 } })
  }))
  story.tick(60)
  expect(story.read(crate => crate.pose.get).y).toBeLessThan(0)
})))

it("goes on the same way from every save", () => run(Effect.gen(function*() {
  const story = yield* simulate(Sections), saves: string[] = []
  for (let tick = 0; tick < 230; tick++) {
    saves.push(story.checkpoint())
    story.tick()
  }
  const last = story.checkpoint(), other = yield* simulate(Sections)
  for (const at of [1, 20, 120, 148, 149, 150, 151, 160, 198, 199, 200, 201]) {
    other.restore(saves[at]!)
    expect(other.checkpoint()).toBe(saves[at])
    other.tick(230 - at)
    expect(other.checkpoint() === last, `from tick ${at}`).toBe(true)
  }
  // A save has the name of a land and none of its heights.
  expect(last).toContain(west.name)
  expect(last.length).toBeLessThan(20_000)
})))

it("saves the land that bodies stood on, when a handler takes it away after the step", () => run(Effect.gen(function*() {
  const Trap = Effect.gen(function*() {
    const sections = yield* Node.group("Sections", East)
    yield* sections.spawn()
    const crate = yield* Thing.add("Crate", { body: box(), at: { x: 10, y: 1.3, z: 5 } })
    yield* Thing.add("Other", { body: box(), at: { x: 14, y: 1.6, z: 5 } })
    // The solver tells of a contact when its step is over.
    yield* Node.connect(crate.entered, () => sections.free())
    return crate
  })
  const story = yield* simulate(Trap), other = yield* simulate(Trap)
  while (story.read(crate => crate.met).length === 0) story.tick()
  const save = story.checkpoint()
  other.restore(save)
  expect(other.checkpoint()).toBe(save)
  story.tick(60)
  other.tick(60)
  expect(other.checkpoint()).toBe(story.checkpoint())
  expect(story.read(crate => crate.pose.get).y).toBeLessThan(-1)
})))

it("asks for the land of the save", () => run(Effect.gen(function*() {
  const one = yield* simulate(Land.add("Hills", west)), two = yield* simulate(Land.add("Hills", east))
  one.tick()
  two.tick()
  expect(() => two.restore(one.checkpoint())).toThrow(`Root/Hills was saved on the land ${west.name}, and is ${east.name} now`)
})))

it("refuses land that does not make one ground", () => run(Effect.gen(function*() {
  const services = yield* Effect.context<never>()
  const both = (a: Land.Land, b: Land.Land) => () =>
    Effect.runSync(Effect.provide(simulate(Effect.andThen(Land.add("A", a), Land.add("B", b))), services) as Effect.Effect<unknown>)
  expect(both(level(), level({ cell: 2, at: { x: 64, z: 0 } }))).toThrow("Root/B has cells of 2, and Root/A has 1")
  expect(both(level(), level({ at: { x: 64.5, z: 0 } }))).toThrow("Root/B starts at x 32.5, which is between two corners of Root/A")
  expect(both(level(), level({ at: { x: 40, z: 8 } }))).toThrow("Root/A and Root/B both have land at x 8 to 32, z -24 to 32")
  expect(both(level(), level({ at: { x: 64, z: 0 }, height: (_, z) => z === 3 ? 2 : 0 }))).toThrow("Root/A and Root/B meet at x 32, z 3, where one is 0 high and the other is 2 high")
  expect(both(level(), level({ at: { x: 64, z: 0 }, height: (_, z) => z === 3 ? undefined : 0 }))).toThrow("the other has a hole")
  expect(both(level(), level({ at: { x: 20_000, z: 0 } }))).toThrow("goes from x -32 to x 20032. At most 16000 cells")
  // Side by side with a gap, or at a corner, they are fine.
  expect(both(level(), level({ at: { x: 80, z: 0 } }))).not.toThrow()
  expect(both(level(), level({ at: { x: 64, z: 64 } }))).not.toThrow()
  expect(both(level({ at: { x: 3e6, z: 0 } }), level({ at: { x: 3e6 + 64, z: 0 } }))).toThrow("Root/A is at x 2999968. Bodies can stand on land within 1048576 cells of the origin")
})))

it("has no ground in a gap of one cell between two lands", () => run(Effect.gen(function*() {
  const story = yield* simulate(Effect.gen(function*() {
    yield* Land.add("A", level())
    yield* Land.add("B", level({ at: { x: 65, z: 0 } }))
  }))
  story.tick()
  const hits = (x: number) => Option.isSome(story.read(() => Body3D.raycast({ x, y: 9, z: 0.3 }, down, 20)))
  expect([31.5, 32.5, 33.5].map(hits)).toEqual([true, false, true])
  expect(story.read(() => Land.at(32.5, 0.3))).toEqual({ _tag: "Outside" })
})))

it("has the ground of either land on their border", () => run(Effect.gen(function*() {
  // The triangles of the first land next to the border have no ground, and the border itself has.
  const pitted = level({ height: (x, z) => x === 31 && z < 8 ? undefined : 0 })
  const story = yield* simulate(Effect.andThen(Land.add("A", pitted), Land.add("B", level({ at: { x: 64, z: 0 } }))))
  story.tick()
  expect(Land.placeAt(pitted, 32, 4.5)).toEqual({ _tag: "Hole" })
  expect(story.read(() => Land.at(32, 4.5))).toMatchObject({ _tag: "Ground", height: 0 })
  expect(Option.isSome(story.read(() => Body3D.raycast({ x: 32, y: 9, z: 4.5 }, down, 20)))).toBe(true)
})))

it("refuses a wrong surface, and a land that some players may not know", () => run(Effect.gen(function*() {
  const fails = (make: Effect.Effect<unknown, never, any>) => Effect.map(Effect.sandbox(simulate(make)).pipe(Effect.flip), cause => String(cause))
  expect(yield* fails(Land.add("Land", level(), { friction: -1 }))).toContain("friction")
  expect(yield* fails(Land.add("Land", {} as never))).toContain("Expected a land")
  class Cave extends Node.Service<Cave>()("Cave", {
    make: () => Effect.andThen(Known.only(Known.nobody as never), Land.add("Land", level()))
  }) {}
  class Dark extends Node.Service<Dark>()("Dark", {
    make: () => Effect.flatMap(Node.group("Caves", Cave as never), (caves: any) => caves.spawn())
  }) {}
  const cause = yield* Effect.flip(Effect.sandbox(Story.simulate(Node.simulation(Dark as never, { authority: "server" }) as never) as Effect.Effect<Story.Story, never, any>))
  expect(String(cause)).toContain("Dark/Caves/#/Land is land that some players may not know, because of the Known.only of Dark/Caves/#")
})))

it("asks the match only when it runs", () => run(Effect.gen(function*() {
  const cause = yield* Effect.sandbox(simulate(Effect.andThen(Land.add("Land", level()), Land.at(0, 0) as never))).pipe(Effect.flip)
  expect(String(cause)).toContain("Land.at asks the match, and Root is still being made")
})))
