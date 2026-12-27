import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Input, Node, Node2D, Player } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Component, Prefab, Query, World } from "arcadekit/ecs"
import { Level, Partition, Region } from "arcadekit/level"
import { Bounds2, Bounds3, Mat4, Vec2, Vec3 } from "arcadekit/math"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { AlpineGame, Controls, Ready, Stops, length } from "./fixtures/level/level.ts"
import { present } from "../src/internal/kernel/players.js"
import { many, shared } from "./hosting.ts"

const things = Level.define({ Gem: Schema.Struct({ points: Schema.FiniteFromString }), Start: Schema.Struct({}) }, { tiles: ["Room/Wall", "Solid"] })
const markers = [
  { id: 1, type: "Start", x: 1, y: 2 },
  { id: 2, class: "Gem", x: 9, y: 10, rotation: 90, properties: [{ name: "points", value: "7" }] }
]
const tiled = (objects: readonly unknown[] = markers) => ({
  type: "map", orientation: "orthogonal", tilewidth: 16, tileheight: 8,
  layers: [{ type: "group", name: "Room", offsetx: 10, offsety: -4, layers: [
    { type: "objectgroup", name: "Items", offsetx: 2, objects },
    { type: "tilelayer", name: "Wall", chunks: [
      { x: -2, y: -1, width: 2, height: 1, data: [0x8000_0009, 3] },
      { x: 0, y: 0, width: 1, height: 1, data: [8] }
    ] }
  ] }]
})
const plan = Effect.runSync(Level.decode(things, "tiled", tiled()))
const invalid = (format: Level.Format, source: unknown) => {
  const error = Effect.runSync(Effect.flip(Level.decode(things, format, source)))
  assert.ok(error instanceof Level.InvalidLevel)
  assert.equal(error.format, format)
  return error.message
}

it("Tiled imports nested groups, rotations, properties and negative chunks with raw flags", () => {
  assert.deepEqual(plan.spawns.map(item => item.id), ["1", "2"])
  const gem = plan.spawns[1]!
  assert.equal(gem._tag, "Gem")
  assert.equal(gem.props.points, 7)
  assert.equal(gem.layer, "Room/Items")
  assert.deepEqual(Level.position(gem), Vec3.make(21, 6, 0))
  const axis = Mat4.transformDirection(gem.transform, Vec3.unitX)
  assert.ok(Vec3.distance(Vec3.unitY, axis) < 1e-10)
  assert.equal(plan.grids[0]!.data[0], 0x8000_0009)
  for (const [x, y, id] of [[-22, -12, 9], [-7, -5, 9], [-6, -5, 3], [10, -5, 0], [10, -4, 8], [26, -4, 0]] as const) {
    assert.equal(Level.tileAt(plan, "Room/Wall", Vec2.make(x, y)), id)
  }
  assert.ok(Object.isFrozen(gem.props) && Object.isFrozen(plan.grids[0]!.data))
  assert.ok(Schema.is(things.schema)(plan))
  assert.equal(Schema.is(things.schema)({ ...plan }), false)
  const encoded = Schema.encodeSync(things.schema)(plan)
  const wire = encoded.spawns[1]!
  assert.equal(wire._tag, "Gem")
  assert.equal(wire.props.points, "7")
  assert.deepEqual(Schema.decodeUnknownSync(things.schema)(JSON.parse(JSON.stringify(encoded))), plan)
  assert.throws(() => Schema.decodeUnknownSync(things.schema)({ ...encoded, spawns: [wire, wire] }))
})

it("finite Tiled arrays support tile-only maps and reject missing cells, compressed and malformed objects", () => {
  const layer = { type: "tilelayer", name: "Solid", width: 1, height: 2, data: [0, 7] }
  const source = { ...tiled(), layers: [layer] }
  const onlyTiles = Effect.runSync(Level.decode(Level.define({}, { tiles: ["Solid"] }), "tiled", JSON.stringify(source)))
  assert.equal(Level.tileAt(onlyTiles, "Solid", Vec2.make(4, 10)), 7)
  assert.deepEqual(onlyTiles.spawns, [])
  for (const bad of [{ width: 2 }, { data: [0, -1] }, { encoding: "base64" }, { data: [0, 0x1_0000_0000] }]) {
    assert.match(invalid("tiled", { ...source, layers: [{ ...layer, ...bad }] }), /layers\[0\]/)
  }
  assert.match(invalid("tiled", { ...source, orientation: "isometric" }), /orthogonal/)
  const gem = markers[1]!
  assert.match(invalid("tiled", tiled([gem, gem])), /Duplicate spawn/)
  assert.match(invalid("tiled", tiled([{ ...gem, class: "Missing" }])), /spawns/)
  assert.match(invalid("tiled", tiled([{ ...gem, class: false }])), /class/)
  assert.match(invalid("tiled", tiled([{ ...gem, properties: [{ name: "points", value: 7 }] }])), /points/)
  assert.match(invalid("tiled", tiled([{ ...gem, properties: [...gem.properties!, ...gem.properties!] }])), /Duplicate property/)
  assert.match(invalid("tiled", tiled([{ template: "external.tx" }])), /templates/)
  assert.match(invalid("tiled", "{"), /JSON/)
})

it("LDtk combines world, layer and entity coordinates once, preserving pivot and IntGrid values", () => {
  const level = { worldX: -40, worldY: 30, pxWid: 256, layerInstances: [
    { __identifier: "Solid", __type: "IntGrid", __cWid: 2, __cHei: 1, __gridSize: 16, intGridCsv: [2, 1] },
    { __identifier: "Items", __type: "Entities", __pxTotalOffsetX: 4, __pxTotalOffsetY: -2, entityInstances: [
      { __identifier: "Gem", iid: "uuid", width: 8, height: 6, px: [16, 32], __pivot: [0.5, 1],
        fieldInstances: [{ __identifier: "points", __value: "4" }] }
    ] }
  ] }
  const room = Effect.runSync(Level.decode(things, "ldtk", { levels: [level] }))
  const gem = room.spawns[0]!
  assert.deepEqual(Level.position(gem), Vec3.make(-20, 60, 0))
  assert.equal(gem.id, "uuid")
  assert.deepEqual(gem.pivot, Vec2.make(0.5, 1))
  assert.deepEqual(gem.size, Vec2.make(8, 6))
  assert.deepEqual(gem.props, { points: 4 })
  assert.equal(Level.tileAt(room, "Solid", Vec2.make(-24, 30)), 1)
  assert.deepEqual(Effect.runSync(Level.decode(things, "ldtk", level)), room)
  const side = Effect.runSync(Level.decode(things, "ldtk", {
    worldLayout: "LinearHorizontal", levels: [{ pxWid: 80, layerInstances: [] }, level]
  }))
  assert.deepEqual(Level.position(side.spawns[0]!), Vec3.make(100, 30, 0))
  assert.match(invalid("ldtk", { levels: [{ layerInstances: null }] }), /separate/)
})

it("glTF walks only the selected scene in source order and composes column-major transforms", () => {
  const marker = { extras: { arcadekit: { type: "Start" } } }
  const source = {
    asset: { version: "2.0" }, scene: 1, scenes: [{ nodes: [3] }, { name: "Hall", nodes: [0] }],
    buffers: [{ uri: "external.bin" }],
    nodes: [
      { translation: [10, 3, -4], scale: [2, 3, 1], rotation: [0, 0, 1, 0], children: [2, 1] },
      { ...marker, matrix: Mat4.translation(Vec3.unitZ) },
      { name: "Jewel", translation: [2, 1, -3], extras: { arcadekit: { id: "stone", type: "Gem", props: { points: "5" } } } },
      marker
    ]
  }
  const scene = Effect.runSync(Level.decode(things, "gltf", source))
  assert.deepEqual(scene.spawns.map(n => [n.layer, n.id, Level.position(n)]),
    [["Hall", "stone", Vec3.make(6, 0, -7)], ["Hall", "1", Vec3.make(10, 3, -3)]])
  assert.deepEqual(scene.spawns[0]!.props, { points: 5 })
  for (const bad of [{ children: [0] }, { children: [1, 1] }, { children: [9] }, { rotation: [0, 0, 0, 0] },
    { translation: [2, 3] }, { matrix: Mat4.identity, scale: [1, 1, 1] }]) {
    assert.match(invalid("gltf", { ...source, nodes: [bad, marker] }), /nodes\[/)
  }
})

it("a tile layer that the definition does not name is an error of the import, and of a restore", () => {
  const layers = (...names: readonly string[]) => ({
    ...tiled(), layers: names.map(name => ({ type: "tilelayer", name, width: 1, height: 1, data: [1] }))
  })
  assert.match(invalid("tiled", layers("Solid", "Sold")), /no tile layer "Sold"\. Its tiles are \["Room\/Wall","Solid"\]/)
  const instance = { __identifier: "Sold", __type: "IntGrid", __cWid: 1, __cHei: 1, __gridSize: 16, intGridCsv: [1] }
  assert.match(invalid("ldtk", { layerInstances: [instance] }), /no tile layer "Sold"/)
  const bare = Effect.runSync(Effect.flip(Level.decode(Level.define({}), "tiled", layers("Solid"))))
  assert.match(bare.message, /no tile layer "Solid"\. Its tiles are \[\]/)

  const encoded = Schema.encodeSync(things.schema)(plan)
  const grids = encoded.grids.map(grid => ({ ...grid, layer: "Sold" }))
  assert.throws(() => Schema.decodeUnknownSync(things.schema)({ ...encoded, grids }), /no tile layer "Sold"/)
  // A section may have no wall at all.
  const empty = Effect.runSync(Level.decode(things, "tiled", layers("Solid")))
  assert.equal(Level.tileAt(empty, "Room/Wall", Vec2.zero), 0)
  assert.throws(() => Level.define({}, { tiles: [" "] }), /nonempty/)
})

it("an id that cannot name a node is an error of the import, with its path", () => {
  const marked = (id: string) => ({
    asset: { version: "2.0" }, scenes: [{ nodes: [0, 1] }],
    nodes: [{}, { extras: { arcadekit: { type: "Start", id } } }]
  })
  for (const id of ["room/gold", "#gold", " "]) {
    assert.match(invalid("gltf", marked(id)), /^Invalid gltf level at nodes\[1\]: id/)
    const entity = { __identifier: "Start", iid: id, width: 1, height: 1, px: [0, 0] }
    const items = { __identifier: "Items", __type: "Entities", entityInstances: [entity] }
    assert.match(invalid("ldtk", { layerInstances: [items] }), /levels\[0\]\.Items\.entityInstances\[0\]: iid/)
    const encoded = Schema.encodeSync(things.schema)(plan)
    assert.throws(() => Schema.decodeUnknownSync(things.schema)({ ...encoded, spawns: [{ ...encoded.spawns[0]!, id }] }), /id of an object/)
  }
  assert.equal(Effect.runSync(Level.decode(things, "gltf", marked("room gold #1"))).spawns[0]!.id, "room gold #1")
})

class Gem extends Node.Service<Gem>()("Gem", {
  make: Effect.fnUntraced(function*({ at, points }: { readonly at: Node2D.At; readonly points: number }) {
    yield* Node2D.place(at)
    return { points, self: yield* Node.self }
  })
}) {}
class Cellar extends Node.Service<Cellar>()("Cellar", {
  props: Schema.Struct({ map: things.schema, picked: Schema.Array(Schema.String) }),
  make: Effect.fnUntraced(function*({ map, picked }) {
    yield* Node2D.place({ x: 100, y: 0 })
    yield* Level.add(map, {
      Gem: (item, at) => picked.includes(item.id) ? Effect.void : Gem.add(item.id, { at, points: item.props.points }),
      Start: "marker"
    })
    return {
      poses: Effect.flatMap(Node.all(Gem), Effect.forEach(({ self }) => Effect.map(Node2D.poseOf(self), pose => pose!))),
      points: Effect.map(Node.all(Gem), gems => gems.map(({ points }) => points))
    }
  })
}) {}
const Digging = Node.simulation(Cellar)

it.effect("a map adds a node for each object, in the order of the file and where it is, with its rotation", () => Effect.gen(function*() {
  const gem = markers[1]!, more = [...markers, { ...gem, id: 9, x: 0, rotation: -45 }, { ...gem, id: 3, x: 1, rotation: undefined }]
  const map = Effect.runSync(Level.decode(things, "tiled", tiled(more)))
  const first = yield* Story.simulate(Digging, { props: { map, picked: [] } })
  const all = first.read(cellar => cellar.poses)
  assert.deepEqual(first.read(cellar => cellar.points), [7, 7, 7])
  assert.deepEqual(all.map(({ x, y }) => [x, y]), [[121, 6], [112, 6], [113, 6]])
  for (const [i, angle] of [Math.PI / 2, -Math.PI / 4, 0].entries()) assert.ok(Math.abs(all[i]!.angle - angle) < 1e-12)
  // The nodes are made again from the map, so another machine has the same ones.
  const second = yield* Story.simulate(Digging, { props: { map: plan, picked: [] } })
  second.restore(first.checkpoint())
  assert.deepEqual(second.read(cellar => cellar.poses), all)
  assert.equal(second.checkpoint(), first.checkpoint())

  const picked = yield* Story.simulate(Digging, { props: { map, picked: ["2", "3"] } })
  assert.deepEqual(picked.read(cellar => cellar.poses).map(({ x }) => x), [112])
}))

it.effect("a turned and scaled object of a scene keeps its angle, and a type without a handler ends the match", () => Effect.gen(function*() {
  const half = Math.SQRT1_2, extras = { arcadekit: { type: "Gem", props: { points: "5" } } }
  const map = Effect.runSync(Level.decode(things, "gltf", {
    asset: { version: "2.0" }, scenes: [{ nodes: [0] }],
    nodes: [{ rotation: [0, 0, half, half], scale: [3, 3, 3], children: [1] }, { translation: [2, 0, 0], extras }]
  }))
  const [stone] = (yield* Story.simulate(Digging, { props: { map, picked: [] } })).read(cellar => cellar.poses)
  assert.ok(Math.abs(stone!.angle - Math.PI / 2) < 1e-7 && Math.abs(stone!.x - 100) < 1e-7 && Math.abs(stone!.y - 6) < 1e-7)

  class Careless extends Node.Service<Careless>()("Careless", {
    // JavaScript can leave a handler out.
    make: () => Level.add(map, { Start: "marker" } as unknown as { readonly Gem: "marker"; readonly Start: "marker" })
  }) {}
  const exit = yield* Effect.exit(Effect.suspend(() => Story.simulate(Node.simulation(Careless))))
  assert.match(String(exit), /Missing handler for Gem/)
}))

it.effect("spawn bindings survive ECS restore and unloading never removes a recycled slot", () => Effect.gen(function*() {
  const points = Component.value("Points", Schema.Int)
  const gem = Prefab.make("Gem", { points })
  const query = Query.make({ read: { points } })
  const Shelf = World.define({ components: [points] })
  class Vault extends Node.Service<Vault>()("Vault", {
    props: things.schema,
    make: Effect.fnUntraced(function*(room: typeof things.schema.Type) {
      let links: Level.Links = []
      const shelf = yield* World.add("Shelf", Shelf, world => {
        links = Level.spawn(room, { Gem: s => world.spawn(gem, s.props), Start: () => undefined })
      })
      const placed = yield* Node.state(links)
      const ticks = yield* Node.state(0)
      yield* Node.process(Effect.gen(function*() {
        yield* ticks.update(n => n + 1)
        const tick = yield* ticks.get, links = yield* placed.get
        yield* shelf.change(world => {
          if (tick === 1 || tick === 3) Level.despawn(world, links)
          if (tick === 2) world.spawn(gem, { points: 100 })
        })
      }))
      return { shelf: shelf.view, links: placed.get }
    })
  }) {}
  const Game = Node.simulation(Vault)
  const first = yield* Story.simulate(Game, { props: plan })
  assert.equal(first.read(vault => vault.shelf).rows(query)[0]!.points, 7)
  const links = first.read(vault => vault.links)
  const story = yield* Story.simulate(Game, { props: plan })
  story.restore(first.checkpoint())
  story.tick()
  assert.equal(story.read(vault => vault.shelf).size, 0)
  story.tick(2)
  const second = story.read(vault => vault.shelf).rows(query)[0]!
  assert.equal(second.points, 100)
  assert.equal(second.entity.index, links[0]!.entity.index)
  assert.notEqual(second.entity.generation, links[0]!.entity.generation)
}))

const box = (x: number) => Bounds2.make(Vec2.make(x, -5), Vec2.make(x + 10, 5))

const section = (id: string) => {
  const source = readFileSync(new URL(`./fixtures/level/levels/${id}.tmj`, import.meta.url), "utf8")
  return { id, value: Effect.runSync(Level.decode(Stops, "tiled", source)) }
}

it.effect("Alpine Post waits at inactive boundaries, ignores stale loads and clears a scheduled change on reset", () => Effect.gen(function*() {
  const ready = (id: string) => new Ready({ chunks: [section(id)] })
  const { East: east, West: west } = Controls
  const driver = Player.Id.make("0")
  const story = yield* Story.simulate(AlpineGame, { roster: [driver] })
  const model = () => story.read(route =>
    Effect.all({ x: route.train.x, regions: route.regions, collected: route.collected, wanted: route.wanted }))
  const advance = (n: number, ...inputs: (Input.Pressable | Ready)[]) => {
    for (const input of inputs) story.raise(driver, input)
    story.tick(n)
  }
  advance(60, east)
  assert.equal(model().x, 190)
  advance(24, ready("1"))
  assert.deepEqual(model().regions.active, [])
  assert.equal(model().regions.pending.length, 1)
  advance(1)
  assert.deepEqual(model().regions.active.map(c => c.id), ["1"])
  advance(160)
  assert.deepEqual(model().wanted.enter, ["2"])
  assert.ok(model().x < length && model().x >= length - 4)
  advance(125, west)
  advance(1, ready("2"))
  assert.deepEqual(model().regions.pending, [])
  advance(20, east)
  advance(1, ready("2"))
  assert.equal(model().regions.pending.length, 1)
  advance(25, Controls.Restart)
  assert.deepEqual(model().wanted, { enter: ["1"], leave: [] })
  assert.deepEqual(model().regions.active, [])
  assert.equal(model().collected.length, 0)
}))

it.effect("a late announcement rolls a predicted section back and replays to the same state", () =>
  Effect.gen(function*() {
    // The dispatcher's machine is the authority and the driver's frames reach it; the window is wider than the
    // stretch below, so the authority waits for the driver instead of confirming its own prediction.
    const dispatch = Player.Id.make("0"), driver = Player.Id.make("1")
    const game = yield* shared(many(AlpineGame, { room: "alpine", seats: 2 }), { role: "authority", record: true, checkpointInterval: 1, maxPrediction: 48, confirmationDelay: 36 })
    game.line.enroll(1, present([dispatch, driver]))
    const both = { [dispatch]: Input.neutral, [driver]: Input.neutral }
    for (let tick = 1; tick <= 104; tick++) {
      yield* game.tick(both)
      yield* game.confirm(tick)
    }
    assert.deepEqual(game.read(route => route.wanted), { enter: ["1"], leave: [] })

    // Thirty ticks neither machine has acknowledged, so the empty route below is a prediction.
    for (let i = 0; i < 30; i++) yield* game.tick()
    assert.deepEqual(game.read(route => route.regions).active, [])
    assert.deepEqual(game.progress().missing, [dispatch, driver])

    // The section the dispatcher announced on the first of them arrives late, and it activates inside the re-run.
    game.tell(dispatch, new Ready({ chunks: [section("1")] }))
    game.line.submit(105, dispatch, game.outgoing(dispatch, Input.neutral))
    for (let tick = 106; tick <= 134; tick++) game.line.submit(tick, dispatch, Input.neutral)
    for (let tick = 105; tick <= 134; tick++) game.line.submit(tick, driver, Input.neutral)
    yield* game.confirm(134)
    assert.deepEqual(game.progress(), {
      confirmed: 134, predicted: 134, rollbacks: 1, mispredicted: 1, corrected: { tick: 105, depth: 30 }, missing: []
    })
    assert.deepEqual(game.read(route => route.regions).active.map(c => c.id), ["1"])

    // The recording carries the announced plans, so a replay never needs the editor files.
    const tape = yield* Replay.decode(Replay.encode(game.recording()!))
    const end = yield* Replay.run(AlpineGame, tape)
    assert.deepEqual(end.diverged, [])
    assert.equal(end.checkpoint, game.checkpoint())
  }))

it.effect("the authority drops a peer's unreadable announcement and keeps the match running", () => Effect.gen(function*() {
  // A message crosses the network as data, and a peer can send one that does not fit the schema it claims.
  const dispatch = Player.Id.make("0"), driver = Player.Id.make("1")
  const game = yield* shared(many(AlpineGame, { room: "alpine", seats: 2 }), { role: "authority", checkpointInterval: 1, maxPrediction: 48, confirmationDelay: 2 })
  game.line.enroll(1, present([dispatch, driver]))
  const broken = { actions: { [Ready.tag]: [{ chunks: [{ id: "1" }] }] }, groups: [] }
  const both = { [dispatch]: Input.neutral, [driver]: broken }
  for (let tick = 1; tick <= 4; tick++) {
    yield* game.tick(both)
    yield* game.confirm(tick)
  }
  assert.equal(game.progress().confirmed, 4)
  assert.deepEqual(game.read(route => route.regions).pending, [])
  assert.deepEqual(game.read(route => route.wanted), { enter: ["1"], leave: [] })

  // An announcement the game can read is still heard, in the frame right after the one it dropped.
  game.tell(dispatch, new Ready({ chunks: [section("1")] }))
  yield* game.tick(both)
  assert.equal(game.read(route => route.regions).pending.length, 1)
}))

it("2D and 3D interest includes shared boundaries and is independent of player and region order", () => {
  const entries = [{ id: "z", value: 4, bounds: box(-10) }, { id: "a", value: 2, bounds: box(0) },
    { id: "b", value: 0, bounds: box(10) }]
  const map = Partition.make(entries)
  const shared = Bounds2.point(Vec2.zero), edge = Bounds2.point(Vec2.make(20, 0))
  assert.deepEqual(Partition.interest(map, [shared, shared]), ["a", "z"])
  assert.deepEqual(Partition.interest(map, [edge, shared]), ["a", "b", "z"])
  assert.deepEqual(Partition.interest(Partition.make(entries.reverse()), [shared, edge]), ["a", "b", "z"])
  assert.deepEqual(Partition.interest(map, []), [])
  assert.equal(map.get("b"), 0)
  assert.throws(() => map.get("missing"))
  assert.throws(() => Partition.make([...entries, ...entries]))
  const stacked = Partition.make3D([0, 1].map(z => ({
    id: String(z), bounds: Bounds3.point(Vec3.make(0, 0, z)), value: z
  })))
  assert.deepEqual(Partition.interest(stacked, [Bounds3.point(Vec3.unitZ)]), ["1"])
})

it("interest queries agree with a scan over a sparse region catalog", () => {
  const entries = Array.from({ length: 500 }, (_, i) => ({
    id: String(i), bounds: Bounds2.fromCenter(Vec2.make((i * 37) % 239, (i * 479) % 181), Vec2.make(i % 13, i % 12)), value: i
  }))
  const map = Partition.make(entries)
  for (let i = 0; i < 100; i++) {
    const areas = [box(i), Bounds2.fromCenter(Vec2.make(i + 40, i * 2), Vec2.make(15, 10))]
    const expected = entries.filter(e => areas.some(a => Bounds2.intersects(a, e.bounds))).map(e => e.id).sort()
    assert.deepEqual(Partition.interest(map, areas), expected)
  }
})

it("future region batches are immutable, checkpointable and applied only on the announced tick", () => {
  const codec = Region.schema(things.schema)
  const first = Region.initial([{ id: "a", value: plan }])
  const second = Region.schedule(first, { tick: 4, enter: ["z", "b"].map(id => ({ id, value: plan })), leave: ["a"] })
  const diff = Region.diff(second, ["b", "a", "b"])
  assert.deepEqual(diff, { enter: ["a"], leave: ["z"] })
  const third = Region.schedule(second, { tick: 6, enter: [{ id: "a", value: plan }], leave: diff.leave })
  const before = Region.activate(third, 3)
  assert.equal(before.state.active, first.active)
  assert.deepEqual(before.entered, [])
  const data = Schema.encodeSync(codec)(before.state)
  const restore = Schema.decodeUnknownSync(codec)
  const restored = restore(JSON.parse(JSON.stringify(data)))
  const four = Region.activate(restored, 4)
  assert.deepEqual(four, Region.activate(before.state, 4))
  assert.deepEqual(four.entered.map(c => c.id), ["b", "z"])
  assert.deepEqual(four.exited.map(c => c.id), ["a"])
  const six = Region.activate(four.state, 6)
  assert.deepEqual(six.state.active.map(c => c.id), ["a", "b"])
  assert.ok(Object.isFrozen(six.state.active[0]!.value))
  assert.equal(first.pending.length, 0)
  assert.equal(second.pending.length, 1)
  assert.throws(() => Region.activate(third, 5))
  assert.throws(() => Region.activate(third, 0))
  assert.throws(() => Region.schedule(second, { tick: 4, enter: [], leave: [] }))
  assert.throws(() => Region.schedule(second, { tick: 5, enter: [], leave: ["a"] }))
  assert.throws(() => Region.schedule(second, { tick: 5, enter: [{ id: "z", value: plan }], leave: ["z"] }))
  assert.throws(() => Region.initial([...first.active, ...first.active]))
  assert.throws(() => restore({ ...data, tick: 4 }))
  assert.throws(() => restore({ ...data, active: [] }))
  assert.throws(() => restore({ ...data, pending: [...data.pending].reverse() }))
})

it.live("assets load independently of activation, share cache entries and release on failure or scope exit", () => Effect.gen(function*() {
  const requests: string[] = []
  const ref = Level.asset(things, "tiled", "cave.tmj")
  const bad = Level.asset(things, "tiled", "bad.tmj")
  const map = Partition.make([
    { id: "a", value: ref, bounds: box(0) }, { id: "b", value: ref, bounds: box(10) },
    { id: "bad", value: bad, bounds: box(20) }
  ])
  yield* Effect.gen(function*() {
    const missing = yield* Effect.flip(Region.load(map, ["a", "missing"]))
    assert.ok(missing instanceof Region.UnknownRegion)
    assert.deepEqual(requests, [])
    const chunks = yield* Effect.scoped(Region.load(map, ["b", "a", "a"]))
    assert.deepEqual(chunks.map(c => c.id), ["a", "b"])
    assert.equal(chunks[0]!.value, chunks[1]!.value)
    assert.deepEqual(chunks[0]!.value, plan)
    assert.deepEqual(requests, ["cave.tmj"])
    assert.equal((yield* Asset.stats).leases, 0)
    const failure = yield* Effect.flip(Region.load(map, ["a", "bad"]))
    assert.ok(failure instanceof Asset.LoadError)
    assert.equal(failure.stage, "decode")
    assert.ok(failure.cause instanceof Level.InvalidLevel)
    assert.equal((yield* Asset.stats).leases, 0)
  }).pipe(Effect.scoped, Effect.provide(Asset.layer({
    fetch: async url => {
      requests.push(url)
      return Response.json(url === "bad.tmj" ? {} : tiled())
    }
  })))
}))
