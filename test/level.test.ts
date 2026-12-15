import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { Effect, Schema } from "effect"
import { Game, Scene, Tick } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Component, Prefab, Query, World } from "arcadekit/ecs"
import { Level, Partition, Region } from "arcadekit/level"
import { Bounds2, Bounds3, Mat4, Vec2, Vec3 } from "arcadekit/math"
import { Multiplayer } from "arcadekit/multiplayer"
import { Alpine, Drive, length, Ready, request, Reset, Stops } from "../examples/level.ts"

const things = Level.define({ Gem: Schema.Struct({ points: Schema.FiniteFromString }), Start: Schema.Struct({}) })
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

test("Tiled imports nested groups, rotations, properties and negative chunks with raw flags", () => {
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

test("finite Tiled arrays support tile-only maps and reject missing cells, compressed and malformed objects", () => {
  const layer = { type: "tilelayer", name: "Road", width: 1, height: 2, data: [0, 7] }
  const source = { ...tiled(), layers: [layer] }
  const onlyTiles = Effect.runSync(Level.decode(Level.define({}), "tiled", JSON.stringify(source)))
  assert.equal(Level.tileAt(onlyTiles, "Road", Vec2.make(4, 10)), 7)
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

test("LDtk combines world, layer and entity coordinates once, preserving pivot and IntGrid values", () => {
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

test("glTF walks only the selected scene in source order and composes column-major transforms", () => {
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

test("spawn bindings survive ECS restore and unloading never removes a recycled slot", async () => {
  const points = Component.value("Points", Schema.Int)
  const gem = Prefab.make("Gem", { points })
  const query = Query.make({ read: { points } })
  const scene = Scene.define({
    name: "Vault", clock: Tick.fixed(60), world: World.define({ components: [points] }),
    prepared: things.schema, model: Schema.Struct({ links: Level.linksSchema })
  }).logic({
    init: ({ world, prepared }) => ({
      links: Level.spawn(prepared, { Gem: s => world.spawn(gem, s.props), Start: () => undefined })
    }),
    step({ world, tick, model }) {
      if (tick === 1 || tick === 3) Level.despawn(world, model.links)
      if (tick === 2) world.spawn(gem, { points: 100 })
      return model
    }
  })
  const first = scene.initial({}, { prepared: plan })
  assert.equal(first.world.rows(query)[0]!.points, 7)
  const restored = await Effect.runPromise(scene.restore(scene.checkpoint(first)))
  const empty = scene.step(restored).state
  assert.equal(empty.world.size, 0)
  const second = scene.step(scene.step(empty).state).state.world.rows(query)[0]!
  assert.equal(second.points, 100)
  assert.equal(second.entity.index, first.model.links[0]!.entity.index)
  assert.notEqual(second.entity.generation, first.model.links[0]!.entity.generation)
})

const box = (x: number) => Bounds2.make(Vec2.make(x, -5), Vec2.make(x + 10, 5))

const section = (id: string) => {
  const source = readFileSync(new URL(`../examples/levels/${id}.tmj`, import.meta.url), "utf8")
  return { id, value: Effect.runSync(Level.decode(Stops, "tiled", source)) }
}

test("Alpine Post waits at inactive boundaries, ignores stale loads and clears a scheduled change on reset", () => {
  const ready = (id: string) => new Ready({ chunks: [section(id)] })
  const east = new Drive({ direction: 1 }), west = new Drive({ direction: -1 })
  let state = Alpine.initial({})
  const advance = (n: number, ...actions: (Drive | Ready | Reset)[]) => {
    for (let i = 0; i < n; i++) state = Alpine.step(state, i ? {} : { actions }).state
  }
  advance(60, east)
  assert.equal(state.model.x, 190)
  advance(24, ready("1"))
  assert.equal(state.world.size, 0)
  advance(1)
  assert.equal(state.world.size, 2)
  advance(160)
  assert.deepEqual(request(state.model).enter, ["2"])
  assert.ok(state.model.x < length && state.model.x >= length - 4)
  advance(125, west)
  advance(1, ready("2"))
  assert.deepEqual(state.model.regions.pending, [])
  advance(20, east)
  advance(1, ready("2"))
  assert.equal(state.model.regions.pending.length, 1)
  advance(25, new Reset())
  assert.deepEqual(request(state.model), { enter: ["1"], leave: [] })
  assert.equal(state.world.size, 0)
  assert.equal(state.model.collected.length, 0)
})

test("a late authority frame rolls back across region activation and matches a mid-load reconnect", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    // The host owns the dispatcher seat. Driver commands cannot announce map data.
    const rules = Multiplayer.define(Game.fromScene(Alpine), {
      players: ["dispatcher", "driver"], input: {}, hashInterval: 1,
      command: Schema.Struct({ id: Schema.String, value: Stops.schema }),
      batch: ({ players }) => {
        const chunks = players.dispatcher.commands
        return { actions: chunks.length ? [new Ready({ chunks })] : [] }
      }
    })
    const host = yield* Multiplayer.host(rules, {}, { match: "alpine" })
    const snapshot = yield* host.snapshot
    const dispatcher = yield* Multiplayer.client(rules, "dispatcher", snapshot)
    const driver = yield* Multiplayer.client(rules, "driver", snapshot, { maxPrediction: 32 })
    yield* host.receive("dispatcher", (yield* dispatcher.step({ commands: [section("1")] })).packet)
    const frames: string[] = []
    let joining = ""
    for (let tick = 1; tick <= 26; tick++) {
      yield* host.receive("driver", (yield* driver.step()).packet)
      yield* host.step()
      frames.push(yield* host.confirm())
      if (tick === 20) joining = yield* host.snapshot
      if (tick === 24) assert.equal(yield* host.read(s => s.predicted.world.size), 0)
      if (tick === 25) assert.equal(yield* host.read(s => s.predicted.world.size), 2)
    }
    assert.equal(yield* driver.read(s => s.predicted.world.size), 0)
    const update = yield* driver.receive(frames[0]!)
    assert.deepEqual(update.rollback, { from: 1, through: 26 })
    assert.equal(yield* driver.read(s => s.predicted.world.size), 2)
    for (const frame of frames.slice(1)) yield* driver.receive(frame)
    const resumed = yield* Multiplayer.client(rules, "driver", joining)
    assert.equal(yield* resumed.read(s => s.predicted.model.regions.pending[0]!.tick), 25)
    for (const frame of frames.slice(20)) yield* resumed.receive(frame)
    assert.equal(yield* driver.checkpoint, yield* host.checkpoint)
    assert.equal(yield* resumed.checkpoint, yield* host.checkpoint)
  }))))

test("2D and 3D interest includes shared boundaries and is independent of player and region order", () => {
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

test("interest queries agree with a scan over a sparse region catalog", () => {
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

test("future region batches are immutable, checkpointable and applied only on the announced tick", () => {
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

test("assets load independently of activation, share cache entries and release on failure or scope exit", async () => {
  const requests: string[] = []
  const ref = Level.asset(things, "tiled", "cave.tmj")
  const bad = Level.asset(things, "tiled", "bad.tmj")
  const map = Partition.make([
    { id: "a", value: ref, bounds: box(0) }, { id: "b", value: ref, bounds: box(10) },
    { id: "bad", value: bad, bounds: box(20) }
  ])
  await Effect.runPromise(Effect.gen(function*() {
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
  }))))
})
