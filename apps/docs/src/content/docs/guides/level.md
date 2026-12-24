---
title: "Authored worlds and region streaming"
topics: [level]
---

Give each object type in your editor an Effect Schema for its properties. `Level.decode` accepts JSON text or a parsed object and returns an Effect that produces an immutable spawn plan or fails with `Level.InvalidLevel`. The error includes the format, path and reason. Use `Level.asset` for files managed by the asset store.

```ts
import { Effect, Schema } from "effect"
import { Asset } from "arcadekit/assets"
import { Component, Prefab, World } from "arcadekit/ecs"
import { Level, Partition, Region } from "arcadekit/level"
import { Bounds2, Vec2, Vec3 } from "arcadekit/math"

const Cave = Level.define({
  Coin: Schema.Struct({ points: Schema.Int }),
  Start: Schema.Struct({})
})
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

For this first batch, `yield* load` prepares the map outside simulation time. A running game can share one asset layer across batches. A server can choose tick 30 after peers have the data. Apply the same announcement on every peer.

```ts
const Position = Component.value("Position", Vec3.schema)
const Points = Component.value("Points", Schema.Int)
const Coin = Prefab.make("Coin", { position: Position, points: Points })
const caveWorld = World.define({ components: [Position, Points] })

function start(loaded: readonly Region.Chunk<MapData>[]) {
  const queued = Region.schedule(regions, { tick: 30, enter: loaded, leave })
  const frame = Region.activate(queued, 30)
  const world = caveWorld.initial(writer => {
    for (const { value } of frame.entered) {
      Level.spawn(value, {
        Coin: item => writer.spawn(Coin, { position: Level.position(item), points: item.props.points }),
        Start: () => undefined
      })
    }
  })
  return { world, regions: frame.state }
}
```

## Choose an editor format

| Format | What the plan contains |
| --- | --- |
| `"tiled"` | Orthogonal JSON maps, nested groups, layer offsets, typed objects and finite or chunked tile layers. Use uncompressed JSON arrays and embed templates. The object class or legacy type selects the schema. Untyped objects are skipped. |
| `"ldtk"` | Entities with their identifiers, fields, pivots and layer offsets, plus IntGrid CSV values. Pass one world with embedded levels or the contents of a separate `.ldtkl` file. Linear layouts use level order. Free and grid layouts use world coordinates. |
| `"gltf"` | glTF 2.0 JSON metadata in the default scene, falling back to scene zero. Mark a node with `extras.arcadekit` set to `{ "type": "Coin", "id": "gold", "props": { "points": 5 } }`. The ID defaults to the node index. Parent transforms compose with each local matrix or translation, rotation and scale. |

The readers import gameplay data only. They never follow editor file references, load meshes or parse binary GLB. Keep visual assets in the renderer. A spawn has a stable string ID within its plan, a name, layer, affine transform, size, pivot and typed properties. `Level.position(item)` extracts the translation. For 2D maps the coordinates are pixels with positive Y down. Add a region origin when the editor uses local coordinates.

`Level.tileAt(plan, "Room/Walls", point)` looks up a cell in map coordinates. It returns zero for empty space and gaps. Tiled global tile IDs have their four transform flags removed for lookup. The raw values remain in `plan.grids`. Keep grid layer names unique where they overlap. The first matching grid containing the point wins.

## Stream around players

1. Index section bounds with `Partition.make` or `Partition.make3D`. Query the union of player bounds with `Partition.interest`. Touching a shared edge includes both sections. IDs are sorted and deduplicated. Use fixed simulation distances so changing camera zoom cannot move a collision boundary.
2. `Region.diff` accounts for changes already scheduled. Acquire the entering maps in an Effect scope with `Region.load`. An unknown ID fails with `Region.UnknownRegion`. A failed batch releases its leases. Compare the result with current interest again if a player could have moved during loading.
3. Have the authority announce one batch per activation tick. `Region.schedule` requires strictly increasing future ticks and consistent membership. Pass the new state into `Region.activate(state, tick)` each tick. Skipping a scheduled change throws. The game decides how to handle slow loads. The [train in the level tests](../../../../../../test/fixtures/level/level.ts) waits at the boundary until the next section is active.
4. Keep the links returned by `Level.spawn` for each entered section using `Level.linksSchema`. Return `undefined` for a marker or an already collected item. On exit, `Level.despawn(world, links)` resolves each original entity generation, so another entity can safely reuse a collected item's slot. Keep permanent progress separately, keyed by region and spawn ID. A scene spawns its sections in `$.write`, which runs after the handler returns, so the links belong in a world resource beside the entities they point at rather than in the model; a scene that spawns in `init` has the writer in hand and can keep them in its model.

Use `Region.changeSchema(Cave.schema)` for announcements and `Region.schema(Cave.schema)` for scene state. The plan schema validates the data at import and restore. Reuse the same definition for live plans. Checkpoints carry both active and pending payloads so playback works offline. Large grids increase checkpoint and recording size. For a shared, versioned atlas, you can schedule compact IDs as the region values instead.

The [session test](../../../../../../test/level.test.ts) reserves a dispatcher seat for the authority. Only that seat's choices announce maps. A client that predicts past the activation tick rolls back when the announcement arrives. A reconnecting client picks up the same pending change from its snapshot. For large maps, agree on a content version outside the input stream and send the ID and tick within the packet size limit.

Run `pnpm run test:level` to replay a 1,840-tick round trip from Node in Chromium with fetching disabled and exercise the browser controls. `pnpm run bench:level` measures interest, scheduling, activation and state validation for four players in 10,000 regions. It checks membership every tick and repeats the run from a checkpoint.
