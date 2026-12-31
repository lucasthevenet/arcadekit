/** A match only names its meshes. So a save, a recording and whoever joins it bring along what no `make` gives. */
import { strict as assert } from "node:assert"
import { Effect, Layer, Random, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { Known, Node, Player, Session } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Vec3 } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Replay, Snapshot } from "arcadekit/replay"
import { Transport } from "arcadekit/transport"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { native } from "../dist/internal/native.js"
import { Hands, rollsBackAlike } from "../../arcadekit/test/fixtures/shared/rollback.ts"
import { hosted } from "../../arcadekit/test/hosted.ts"
import { type Client, joinHost, many, openHost } from "../../arcadekit/test/hosting.ts"
import { hills } from "./scene.ts"
import { earth } from "./solids.ts"

const run = <A>(effect: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(Jolt3D.layer)) as Effect.Effect<A>)
const key = "~arcadekit/Geometry"
/** The meshes that a save brings along, by name. */
const brought = (save: string): readonly string[] => Object.keys(JSON.parse(save).geometry ?? {})

/** Hills that nobody has seen before. */
const drawn = Effect.map(Random.nextBetween(0.2, 0.6), height => hills(6, 1, height))
class Stone extends Node.Service<Stone>()("Stone", {
  make: ({ shape, at }: { readonly shape: Shape.Shape; readonly at: Vec3.Vec3 }) => Effect.asVoid(Body3D.make(Body.fixed({ shape }), at))
}) {}
class Cliff extends Node.Service<Cliff>()("Cliff", {
  make: () => Effect.gen(function*() {
    const shape = yield* drawn, { definition } = yield* Body3D.make(Body.fixed({ shape }), { x: 10, y: 0, z: 0 })
    return { definition, name: shape[key] }
  })
}) {}
class Ball extends Node.Service<Ball>()("Ball", {
  make: () => Body3D.make(Body.dynamic({ shape: Shape.sphere(0.4) }), { x: 0.3, y: 6, z: 0.2 })
}) {}
/** Each way in which a match can hold a mesh, one after the other. */
class Quarry extends Node.Service<Quarry>()("Quarry", {
  make: Effect.fnUntraced(function*({ ground }: { readonly ground: Body.Definition }) {
    yield* Body3D.make(ground, { x: 0, y: -4, z: 0 })
    const cliff = yield* Cliff.add("Cliff"), stones = yield* Node.group("Stones", Stone), ball = yield* Ball.add("Ball")
    const kept = yield* Node.state<readonly Shape.Shape[]>([], { schema: Schema.Array(Shape.schema) }), last = yield* Node.state<Shape.Mesh | null>(null)
    const met = yield* Node.state(0)
    // The solver tells of a contact when its step is over. So the stone is gone, and the solver still has its link.
    yield* Node.connect(ball.entered, () => Effect.gen(function*() {
      if ((yield* met.get) > 0) return
      yield* met.set(yield* Node.tick)
      yield* stones.free()
    }))
    yield* Node.process(Effect.gen(function*() {
      const tick = yield* Node.tick
      if (tick === 5) yield* stones.spawn({ shape: yield* drawn, at: Vec3.zero })
      if (tick === 10) yield* kept.set([yield* drawn, yield* drawn])
      if (tick === 15) yield* last.set(yield* drawn)
      if (tick === 20) yield* cliff.definition.set(Body.fixed({ shape: yield* drawn }))
      if (tick === 90) yield* stones.spawn({ shape: (yield* kept.get)[0]!, at: { x: 0, y: -2, z: 0 } })
    }))
    return { met: met.get, cliff: cliff.name, pose: ball.pose.get }
  })
}) {}
const Game = Node.simulation(Quarry), props = { ground: Body.fixed({ shape: hills(8, 1, 0.3) }) }

it("goes on the same way from every save, which has what no `make` gives", () => run(Effect.gen(function*() {
  const live = yield* Session.run(Game, { props, seed: 3 }), saves = [live.checkpoint()]
  for (let tick = 1; tick <= 140; tick++) {
    yield* live.tick()
    saves.push(live.checkpoint())
  }
  const met = live.read(({ met }) => met), last = saves.at(-1)
  expect(met).toBeGreaterThan(20)
  expect(met).toBeLessThan(80)
  // The ground is in the props. After that come the stone, two that nobody uses, one more, and the other cliff.
  expect([1, 5, 10, 15, 20, met, met + 1, 90].map(tick => brought(saves[tick]!).length)).toEqual([1, 2, 4, 5, 6, 6, 5, 5])
  expect(brought(saves[15]!)).toEqual(brought(saves[15]!).toSorted())
  for (const tick of [1, 20]) expect(brought(saves[tick]!)).not.toContain(live.read(({ cliff }) => cliff))
  for (const at of [0, 1, 5, 6, 10, 15, 20, 21, met - 1, met, met + 1, 89, 90, 91]) {
    const again = yield* Session.run(Game, { props, resume: saves[at]! })
    expect(again.checkpoint() === saves[at], `the save of tick ${at}`).toBe(true)
    for (let tick = at; tick < 140; tick++) yield* again.tick()
    expect(again.checkpoint() === last, `on from tick ${at}`).toBe(true)
  }
})))

it.each([true, false])("goes on from a save of a world of entities with meshes, when a node has them too: %s", node => run(Effect.gen(function*() {
  const Island = Node.simulation(Node.Service<{ readonly Island: true }>()("Island", {
    make: () => Effect.gen(function*() {
      const shape = hills(6, 1, 0.3)
      yield* World.add("World", World.define(earth), world => {
        for (const x of [0, 6]) world.spawn(Body.prefab, Body.at(Body.fixed({ shape }), { x, y: 0, z: 0 }))
        world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.sphere(0.4) }), { x: 0.3, y: 2, z: 0 }))
      })
      // It joins behind the world, so its mesh is there after that of the world was read.
      if (node) yield* Body3D.make(Body.fixed({ shape }), Vec3.zero)
    })
  })), live = yield* Session.run(Island)
  for (let tick = 0; tick < 60; tick++) yield* live.tick()
  const save = live.checkpoint(), again = yield* Session.run(Island, { resume: save })
  expect(brought(save)).toHaveLength(node ? 0 : 1)
  expect(again.checkpoint()).toBe(save)
  for (const session of [live, again]) for (let tick = 0; tick < 60; tick++) yield* session.tick()
  expect(again.checkpoint() === live.checkpoint()).toBe(true)
})))

it("brings along a mesh whose `make` read a state that can change, and no other", () => run(Effect.gen(function*() {
  class Storm extends Node.Service<Storm>()("Storm", {
    make: () => Effect.gen(function*() { return { height: yield* Node.state(0.3) } })
  }) {}
  class Dune extends Node.Service<Dune>()("Dune", {
    make: ({ looks }: { readonly looks: boolean }) => Effect.gen(function*() {
      const { height } = yield* Storm, own = yield* Node.state(0.4)
      yield* Body3D.make(Body.fixed({ shape: hills(6, 1, yield* looks ? height.get : own.get) }), { x: looks ? 0 : 10, y: 0, z: 0 })
    })
  }) {}
  const Desert = Node.simulation(Node.Service<{ readonly Desert: true }>()("Desert", {
    make: () => Effect.gen(function*() {
      const storm = yield* Storm.add("Storm"), dunes = yield* Node.group("Dunes", Dune).pipe(Effect.provideService(Storm, storm))
      yield* Ball.add("Ball")
      yield* Node.process(Effect.gen(function*() {
        const tick = yield* Node.tick
        if (tick === 5) for (const looks of [false, true]) yield* dunes.spawn({ looks })
        if (tick === 10) yield* storm.height.set(0.9)
      }))
    })
  })), live = yield* Session.run(Desert), saves = [live.checkpoint()]
  for (let tick = 1; tick <= 60; tick++) {
    yield* live.tick()
    saves.push(live.checkpoint())
  }
  for (const at of [7, 15]) {
    expect(brought(saves[at]!)).toHaveLength(1)
    const again = yield* Session.run(Desert, { resume: saves[at]! })
    // It saves the same, also when its own `make` gave another mesh than the match has.
    expect(again.checkpoint() === saves[at], `the save of tick ${at}`).toBe(true)
    for (let tick = at; tick < 60; tick++) yield* again.tick()
    expect(again.checkpoint() === saves[60], `on from tick ${at}`).toBe(true)
  }
})))

it("is as large as with a box, however many triangles its ground has", () => run(Effect.gen(function*() {
  class Field extends Node.Service<Field>()("Field", {
    make: Effect.fnUntraced(function*({ flat }: { readonly flat: boolean }) {
      yield* Body3D.make(Body.fixed({ shape: flat ? Shape.box(40, 1, 40) : hills(158, 0.25, 0.4) }), Vec3.zero)
      yield* Ball.add("Ball")
    })
  }) {}
  const [box, mesh] = yield* Effect.forEach([true, false], Effect.fnUntraced(function*(flat) {
    const session = yield* Session.run(Node.simulation(Field), { props: { flat }, record: true, checkpointInterval: 10 })
    for (let i = 0; i < 40; i++) yield* session.tick()
    return { save: session.checkpoint(), tape: Replay.encode(session.recording()!) }
  }))
  expect(brought(mesh!.save)).toEqual([])
  expect(mesh!.save.length - box!.save.length).toBeLessThan(500)
  // The start and four anchors.
  expect(mesh!.tape.length - box!.tape.length).toBeLessThan(5 * 600)
})))

it("records each mesh once, whichever ticks hold it", () => run(Effect.gen(function*() {
  const live = yield* Session.run(Game, { props, seed: 3, record: true, checkpointInterval: 10 }), saves = new Map<number, string>()
  for (let tick = 1; tick <= 120; tick++) {
    yield* live.tick()
    saves.set(tick, live.checkpoint())
  }
  const text = Replay.encode(live.recording()!), tape = yield* Replay.decode(text)
  expect(Object.keys(tape.geometry!)).toHaveLength(6)
  for (const name of Object.keys(tape.geometry!)) expect(text.split(tape.geometry![name]!)).toHaveLength(2)
  expect((yield* Replay.verify(Game, tape)).tick).toBe(120)
  for (const at of [1, 12, 20, 57, 95, 120]) for (const seek of [false, true]) {
    const there = yield* Replay.run(Game, tape, { at, seek })
    expect(there.diverged).toEqual([])
    expect(there.checkpoint === saves.get(at), `tick ${at}`).toBe(true)
    expect(there.hash).toBe(Snapshot.hash(saves.get(at)!))
  }
  // A mesh is no part of a tick, so another table is no other tick.
  const { geometry: _, ...bare } = JSON.parse(saves.get(50)!)
  expect(Snapshot.diff(saves.get(50)!, JSON.stringify(bare))).toBeUndefined()
})))

it("records the meshes of its props, also when it goes on from a save with others", () => run(Effect.gen(function*() {
  const first = yield* Session.run(Game, { props }), other = { ground: Body.fixed({ shape: hills(8, 1, 0.1) }) }
  const live = yield* Session.run(Game, { props: other, resume: first.checkpoint(), record: true })
  yield* live.tick()
  const end = yield* Replay.run(Game, yield* Replay.decode(Replay.encode(live.recording()!)))
  expect(end.checkpoint).toBe(live.checkpoint())
})))

it("rolls back over a mesh that a handler makes", () => run(rollsBackAlike(Node.simulation(Node.Service<{ readonly Pit: true }>()("Pit", {
  make: () => Effect.gen(function*() {
    const stones = yield* Node.group("Stones", Stone), kept = yield* Node.state<readonly Shape.Mesh[]>([])
    yield* Ball.add("Ball")
    yield* Node.connect(Player.anyone.pressed(Hands.Toss), () => Effect.gen(function*() {
      const shape = yield* drawn
      yield* kept.update(all => [...all, shape].slice(-3))
      yield* stones.free()
      yield* stones.spawn({ shape, at: { x: 0, y: 3, z: 0 } })
    }))
  })
}), { input: [Hands] }))))

it("lets a machine join at any time, with the same hashes from then on", () => run(Effect.gen(function*() {
  const host = yield* openHost(many(Game, { room: "quarry", seats: 1, props, seed: 3 }), { checkpointInterval: 1 })
  const guests: Client[] = []
  const settled = Effect.gen(function*() { for (let i = 0; i < 12; i++) yield* Effect.yieldNow })
  for (let tick = 0; tick <= 120; tick++) {
    if ([0, 1, 5, 10, 15, 20, 45, 60, 95].includes(tick)) {
      const [here, there] = yield* Transport.pair({ capacity: 4096 })
      yield* host.serve(null, there)
      guests.push(yield* joinHost(Game, here, { match: "quarry" }))
      expect(guests.at(-1)!.session.checkpoint() === host.session.checkpoint(), `joined at ${tick}`).toBe(true)
    }
    yield* host.advance({ "0": { actions: {}, groups: [] } })
    yield* settled
    for (const { settle } of guests) yield* settle
  }
  for (const { session } of guests) {
    // It compares the hash that each commit brings, and would have ended at another one.
    expect(session.confirmed.tick).toBe(121)
    expect(session.checkpoint() === host.session.checkpoint()).toBe(true)
  }
})))

it("is one shape for the solver, whichever nodes and links have it, also after a load", async () => {
  const Row = Node.simulation(Node.Service<{ readonly Row: true }>()("Row", {
    make: () => Effect.gen(function*() {
      const stones = yield* Node.group("Stones", Stone)
      yield* Node.connect(Player.joined, () => Effect.gen(function*() {
        const shape = yield* drawn
        for (const x of [0, 8, 16]) yield* stones.spawn({ shape: { ...shape }, at: { x, y: 0, z: 0 } })
      }))
    })
  }))
  const made = vi.spyOn(await native(), "shape")
  const saved = (resume?: string) => Effect.runPromise(Effect.gen(function*() {
    const session = yield* Session.run(Row, resume === undefined ? {} : { resume })
    yield* session.tick()
    yield* session.tick()
    return session.checkpoint()
  }).pipe(Effect.scoped, Effect.provide(Layer.fresh(Jolt3D.layer))) as Effect.Effect<string>)
  const save = await saved()
  expect(made).toHaveBeenCalledTimes(1)
  await saved(save)
  expect(made).toHaveBeenCalledTimes(2)
  made.mockRestore()
})

describe("text that is wrong", () => {
  const name = props.ground.shape.kind === "mesh" ? props.ground.shape[key] : ""
  /** A save of the match, with this done to it. */
  const saved = (change: (save: any) => void) => Effect.gen(function*() {
    const session = yield* Session.run(Game, { props, seed: 3 })
    for (let tick = 0; tick < 12; tick++) yield* session.tick()
    const save = JSON.parse(session.checkpoint())
    change(save)
    return JSON.stringify(save)
  })
  const other = "A".repeat(22), bytesOf = (save: any) => Uint8Array.from(atob(save.geometry[name]), one => one.charCodeAt(0))
  it.each<[string, (save: any) => void, string]>([
    ["has no table", save => { delete save.geometry }, `Quarry: The geometry ${name} is missing. It did not come along, and no \`make\` gives it`],
    ["lacks a mesh of a state", save => {
      const [mesh] = save.tree.root.cells.find((cell: any) => cell?.[0]?.kind === "mesh")
      delete save.geometry[mesh[key]]
    }, "Quarry: The geometry "],
    ["has another number", save => { save.geometry[name] = save.geometry[name].replace("A", "B") }, `The geometry ${name} is damaged`],
    ["has a byte less", save => { save.geometry[name] = btoa(String.fromCharCode(...bytesOf(save).slice(1))) }, `The geometry ${name} is damaged`],
    ["has no Base64", save => { save.geometry[name] = "*" }, `The geometry ${name} is damaged`],
    ["has the numbers of a mesh under another name", save => { save.geometry[other] = save.geometry[name] }, `The geometry ${other} is damaged`]
  ])("fails when it %s, and breaks no other match", (_, change, message) => run(Effect.gen(function*() {
    const fine = yield* Session.run(Game, { props })
    yield* fine.tick()
    const failed = yield* Effect.flip(Session.run(Game, { props, resume: yield* saved(change) }))
    expect(failed._tag).toBe("InvalidCheckpoint")
    expect(failed.message).toContain(message)
    yield* fine.tick()
  })))
})

describe("a game with secrets", () => {
  /** Everybody meets a cliff that `make` draws. Each player gets a chart of so many cells that nobody else may know. */
  const charted = (cells: number) => {
    class Chart extends Node.Service<Chart>()("Chart", {
      make: () => Effect.gen(function*() {
        const { slot } = yield* Player.Me, chart = yield* Node.state([] as readonly Shape.Mesh[], { known: Known.owner })
        yield* Node.process(Known.wait(Effect.gen(function*() {
          const tick = yield* Node.tick
          if (tick === 5) yield* chart.set([hills(slot === 0 ? cells : 2, 1, 0.5)])
          if (tick === 10 && slot === 0) yield* chart.update(([one]) => [one!, one!])
          if (tick === 15) yield* chart.set([hills(2, 1, 0.2)])
        })))
        return { chart: chart.get }
      })
    }) {}
    class Expedition extends Node.Service<Expedition>()("Expedition", {
      make: () => Effect.gen(function*() {
        const { definition } = yield* Cliff.add("Cliff")
        yield* Ball.add("Ball")
        yield* Player.each("Charts", Chart)
        yield* Node.process(Effect.gen(function*() {
          if ((yield* Node.tick) === 20) yield* definition.set(Body.fixed({ shape: hills(6, 1, 0.7) }))
        }))
      })
    }) {}
    return Node.simulation(Expedition, { secrets: true })
  }
  const played = Effect.fnUntraced(function*(cells: number) {
    const match = hosted(charted(cells), yield* Effect.context<never>(), ["0", "1"], {}, () => ({}))
    const pages = [match.page(["0"]), match.page(["1"])], late = match.page(["0"])
    for (let tick = 1; tick <= 40; tick++) {
      match.tick()
      for (const page of tick < 12 ? pages : [...pages, late]) {
        if (!page.take()) continue
        // The solver of the page stands on the same cliff, which its own `make` drew otherwise.
        page.ahead(3)
        // A state keeps what it had until the mesh is there.
        if (!page.showing.loading) assert.equal(page.differs(), undefined)
      }
      assert.ok(tick < 10 || tick > 12 && tick < 16 || pages.every(({ showing }) => !showing.loading), `a mesh is still on its way in tick ${tick}`)
    }
    const all = [...pages, late]
    return { sizes: all.map(({ sizes }) => sizes), parts: all.map(({ parts }) => parts) }
  })

  it("tells each link of a mesh once, and nobody else of one that is secret", () => run(Effect.gen(function*() {
    const small = yield* played(2), large = yield* played(40), triangles = 2 * 40 * 40, bytes = 12 * 41 * 41 + 12 * triangles
    const sum = (sizes: readonly number[]) => sizes.reduce((sum, size) => sum + size, 0)
    expect(large.sizes[1]).toEqual(small.sizes[1])
    expect(large.parts[1]).toEqual(small.parts[1])
    // It goes as bytes and not as text, ahead of the packet that has its name first.
    const [mine, , late] = large.parts.map(sum), [less] = small.parts.map(sum)
    expect(mine! - less!).toBeGreaterThan(bytes * 0.99)
    expect(mine).toBeLessThan(bytes + 20_000)
    // No tick is any longer for it. One that names a mesh has its name and its box.
    for (const sizes of large.sizes) expect(Math.max(...sizes.filter(size => size > 0).slice(1))).toBeLessThan(400)
    // Somebody who comes back gets it once more, and only once, though the state has it twice.
    expect(late).toBeGreaterThan(bytes)
    expect(late).toBeLessThan(bytes + 5000)
  })))
})
