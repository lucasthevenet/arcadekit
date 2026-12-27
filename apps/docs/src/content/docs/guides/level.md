---
title: "Authored worlds and region streaming"
topics: [level]
---

Give each object type in your editor an Effect Schema for its properties, and list the tile layers in `tiles`. An object type or a tile layer that the file has and the definition does not is an error of the import. `Level.decode` accepts JSON text or a parsed object and returns an Effect that produces an immutable spawn plan or fails with `Level.InvalidLevel`. The error includes the format, path and reason. Use `Level.asset` for files managed by the asset store.

```ts
import { Effect, Schema } from "effect"
import { Asset } from "arcadekit/assets"
import { Level, Partition, Region } from "arcadekit/level"
import { Bounds2, Vec2 } from "arcadekit/math"

const Cave = Level.define({
  Coin: Schema.Struct({ points: Schema.Int }),
  Start: Schema.Struct({})
}, { tiles: ["Room/Walls"] })
type MapData = typeof Cave.schema.Type
const catalog = Partition.make([{
  id: "mine",
  bounds: Bounds2.make(Vec2.zero, Vec2.make(640, 480)),
  value: Level.asset(Cave, "tiled", "/levels/mine.tmj")
}])
const regions = Region.initial<MapData>()
const player = Bounds2.fromCenter(Vec2.make(120, 60), Vec2.make(320, 240))
const wanted = Partition.interest(catalog, [player])
const { enter, leave } = Region.diff(regions, wanted)
const load = Effect.scoped(Region.load(catalog, enter)).pipe(Effect.provide(Asset.layer()))
```

For this first batch, `yield* load` prepares the map outside simulation time. A running game can share one asset layer across batches. A server can choose tick 30 after peers have the data. It tells the game with a message, so every peer applies the same change on the same tick.

A loaded section is a node, and so is each thing in it. `Level.add` adds a node for each object of the map. When the section leaves, everything it added goes with it.

```ts
import { Message, Node, Node2D } from "arcadekit"

class Announced extends Message.authority("Announced", { change: Region.changeSchema(Cave.schema) }) {}

class Coin extends Node.Service<Coin>()("Coin", {
  make: Effect.fn(function*({ at, points }: { readonly at: Node2D.At; readonly points: number }) {
    yield* Node2D.place(at)
    return { points }
  })
}) {}

class Section extends Node.Service<Section>()("Section", {
  props: Schema.Struct({ id: Schema.String, plan: Cave.schema }),
  make: Effect.fn(function*({ plan }) {
    yield* Level.add(plan, {
      Coin: (item, at) => Coin.add(item.id, { at, points: item.props.points }),
      Start: "marker"
    })
  })
}) {}

class Caves extends Node.Service<Caves>()("Caves", {
  make: Effect.gen(function*() {
    const state = yield* Node.state(regions, { schema: Region.schema(Cave.schema) })
    const sections = yield* Node.group("Sections", Section)

    yield* Node.connect(Node.told(Announced), ({ change }) =>
      state.update(now => Region.schedule(now, change)))
    yield* Node.process(Effect.gen(function*() {
      const next = Region.activate(yield* state.get, yield* Node.tick)
      yield* state.set(next.state)
      yield* sections.free(({ id }) => next.exited.some(chunk => chunk.id === id))
      for (const { id, value } of next.entered) yield* sections.spawn({ id, plan: value })
    }))
    return { coins: Node.all(Coin) }
  })
}) {}

const Game = Node.simulation(Caves, { accepts: [Announced] })
```

The authority sends the change with `session.submit(new Announced({ change: { tick: 30, enter: loaded, leave } }))`, where `loaded` is what `load` returned. The names of the nodes come from the IDs of the spawns, so they stay the same when you add a coin to the map.

`Level.add` goes into `make` and needs a handler for each object type, or the code does not compile. Write `"marker"` for a type that stands for no node. A handler gets the object and its place, with the rotation from the editor. Return `Effect.void` to leave one object out, such as a coin that is already collected. In a map from glTF the place is `x`, `y` and the turn around `z`. Use `item.transform` for the rest.

## Choose an editor format

| Format | What the plan contains |
| --- | --- |
| `"tiled"` | Orthogonal JSON maps, nested groups, layer offsets, typed objects and finite or chunked tile layers. Use uncompressed JSON arrays and embed templates. The object class or legacy type selects the schema. Untyped objects are skipped. |
| `"ldtk"` | Entities with their identifiers, fields, pivots and layer offsets, plus IntGrid CSV values. Pass one world with embedded levels or the contents of a separate `.ldtkl` file. Linear layouts use level order. Free and grid layouts use world coordinates. |
| `"gltf"` | glTF 2.0 JSON metadata in the default glTF scene, falling back to scene zero. Mark a glTF node with `extras.arcadekit` set to `{ "type": "Coin", "id": "gold", "props": { "points": 5 } }`. The ID defaults to the node index. Parent transforms compose with each local matrix or translation, rotation and scale. |

The readers import gameplay data only. They never follow editor file references, load meshes or parse binary GLB. Keep visual assets in the renderer. A spawn has a stable string ID within its plan. The ID names a node, so it holds no slash and does not start with `#`. A spawn also has a name, layer, affine transform, size, pivot and typed properties. `Level.position(item)` extracts the translation without the rotation. For 2D maps the coordinates are pixels with positive Y down. When the editor uses local coordinates, place the node of the section at the origin of its region. What it adds is placed relative to it.

`Level.tileAt(plan, "Room/Walls", point)` looks up a cell in map coordinates. A layer that the definition does not name does not compile. The name of a layer in a group starts with the group. The lookup returns zero for empty space, gaps and a layer that this map does not have. Tiled global tile IDs have their four transform flags removed for lookup. The raw values remain in `plan.grids`. Keep grid layer names unique where they overlap. The first matching grid containing the point wins.

## Stream around players

1. Index section bounds with `Partition.make` or `Partition.make3D`. Query the union of player bounds with `Partition.interest`. Touching a shared edge includes both sections. IDs are sorted and deduplicated. Use fixed simulation distances so changing camera zoom cannot move a collision boundary.
2. `Region.diff` accounts for changes already scheduled. Acquire the entering maps in an Effect scope with `Region.load`. An unknown ID fails with `Region.UnknownRegion`. A failed batch releases its leases. Compare the result with current interest again if a player could have moved during loading.
3. Have the authority announce one batch per activation tick. `Region.schedule` requires strictly increasing future ticks and consistent membership. Pass the new state into `Region.activate(state, tick)` each tick. Skipping a scheduled change throws. If loading is slow, you can hold players at the boundary until the next section becomes active.
4. Free the node of a section that leaves. Keep permanent progress separately, in a node that stays, keyed by region and spawn ID. A coin that is already collected is then not added again.

Use `Region.changeSchema(Cave.schema)` for announcements and `Region.schema(Cave.schema)` for the state of a node. The plan schema validates the data at import and restore. Reuse the same definition for live plans. Checkpoints carry both active and pending payloads so playback works offline. Large grids increase checkpoint and recording size. For a shared, versioned atlas, you can schedule compact IDs as the region values instead.

The [session test](../../../../../../packages/arcadekit/test/level.test.ts) reserves a dispatcher seat for the authority. Only the messages of that seat announce maps. A client that predicts past the activation tick rolls back when the announcement arrives. A reconnecting client picks up the same pending change from its snapshot. For large maps, agree on a content version outside the input stream and send the ID and tick within the packet size limit.

## Fill an ECS world

Put a level with thousands of things in an [ECS world](/guides/ecs/). `Level.spawn` calls one function for each object type and returns links from spawn IDs to entities. Return `undefined` for a marker or an already collected item.

```ts
import { Component, Prefab, Resource, World } from "arcadekit/ecs"
import { Vec3 } from "arcadekit/math"

const Position = Component.value("Position", Vec3.schema)
const Points = Component.value("Points", Schema.Int)
const Loot = Prefab.make("Loot", { position: Position, points: Points })
const Links = Resource.make("Links", Level.linksSchema, () => [])
const Hoard = World.define({ components: [Position, Points], resources: [Links] })

class Treasury extends Node.Service<Treasury>()("Treasury", {
  props: Schema.Struct({ plan: Cave.schema }),
  make: Effect.fn(function*({ plan }) {
    const hoard = yield* World.add("Hoard", Hoard, world => {
      world.setResource(Links, Level.spawn(plan, {
        Coin: item => world.spawn(Loot, { position: Level.position(item), points: item.props.points }),
        Start: () => undefined
      }))
    })
    return {
      hoard: hoard.view,
      empty: hoard.change(world => {
        Level.despawn(world, world.resource(Links))
        world.setResource(Links, [])
      })
    }
  })
}) {}
```

Keep the links in a resource, beside the entities they point at. `Level.despawn(world, links)` resolves each original entity generation, so another entity can safely reuse a collected item's slot.

Run `pnpm run test:level` to replay a 1,840-tick round trip from Node in Chromium with fetching disabled and exercise the browser controls. `pnpm run bench:level` times the game of this guide for an authority with four players in 10,000 sections, with its messages and its checkpoint. It checks the active sections every tick and repeats the run from the checkpoint.
