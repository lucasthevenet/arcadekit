---
title: "Authored worlds and streaming"
topics: [level]
---

Give each object type in your editor an Effect Schema for its properties, and list the tile layers in `tiles`. An object type or a tile layer that the file has and the definition does not is an error of the import. `Level.decode` accepts JSON text or a parsed object and returns an Effect that produces an immutable map or fails with `Level.InvalidLevel`. The error includes the format, path and reason. Use `Level.asset` for files managed by the asset store.

A map is a prop of the node that stands for it, and each thing in it is a node too. `Level.add` adds a node for each object of the map.

```ts
import { Effect, Option, Schema } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Level } from "arcadekit/level"

const Cave = Level.define({
  Coin: Schema.Struct({ points: Schema.Int }),
  Start: Schema.Struct({})
}, { tiles: ["Room/Walls"] })

class Coin extends Node.Service<Coin>()("Coin", {
  make: Effect.fn(function*({ at, points }: { readonly at: Node2D.At; readonly points: number }) {
    yield* Node2D.place(at)
    return { points }
  })
}) {}

class Mine extends Node.Service<Mine>()("Mine", {
  props: Schema.Struct({ map: Cave.schema }),
  make: Effect.fn(function*({ map }) {
    yield* Level.add(map, {
      Coin: (item, at) => Coin.add(item.id, { at, points: item.props.points }),
      Start: "marker"
    })
    return { coins: Node.all(Coin) }
  })
}) {}
const MineGame = Node.simulation(Mine)

const play = Effect.gen(function*() {
  const map = yield* Asset.acquire(Level.asset(Cave, "tiled", "/levels/mine.tmj"))
  return yield* Session.run(MineGame, { props: { map } })
}).pipe(Effect.provide(Asset.layer()))
```

The names of the nodes come from the IDs of the objects, so they stay the same when you add a coin to the map. A checkpoint and a recording hold the map, so a replay needs no files.

`Level.add` goes into `make` and needs a handler for each object type, or the code does not compile. Write `"marker"` for a type that stands for no node. A handler gets the object and its place, with the rotation from the editor. Return `Effect.void` to leave one object out, such as a coin that is already collected. In a map from glTF the place is `x`, `y` and the turn around `z`. Use `item.transform` for the rest.

## Choose an editor format

| Format | What the map contains |
| --- | --- |
| `"tiled"` | Orthogonal JSON maps, nested groups, layer offsets, typed objects and finite or chunked tile layers. Use uncompressed JSON arrays and embed templates. The object class or legacy type selects the schema. Untyped objects are skipped. |
| `"ldtk"` | Entities with their identifiers, fields, pivots and layer offsets, plus IntGrid CSV values. Pass one world with embedded levels or the contents of a separate `.ldtkl` file. Linear layouts use level order. Free and grid layouts use world coordinates. |
| `"gltf"` | glTF 2.0 JSON metadata in the default glTF scene, falling back to scene zero. Mark a glTF node with `extras.arcadekit` set to `{ "type": "Coin", "id": "gold", "props": { "points": 5 } }`. The ID defaults to the node index. Parent transforms compose with each local matrix or translation, rotation and scale. |

The readers import gameplay data only. They never follow editor file references, load meshes or parse binary GLB. Keep visual assets in the renderer. An object has a stable string ID within its map. The ID names a node, so it holds no slash and does not start with `#`. An object also has a name, layer, affine transform, size, pivot and typed properties. `Level.position(item)` extracts the translation without the rotation. For 2D maps the coordinates are pixels with positive Y down. When the editor uses local coordinates, place the node of the section at the corner of its bounds. What it adds is placed relative to it.

`Level.tileAt(map, "Room/Walls", point)` looks up a cell in map coordinates. A layer that the definition does not name does not compile. The name of a layer in a group starts with the group. The lookup returns zero for empty space, gaps and a layer that this map does not have. Tiled global tile IDs have their four transform flags removed for lookup. The raw values remain in `map.grids`. Keep grid layer names unique where they overlap. The first matching grid containing the point wins.

## Stream a world around the players

`Level.world` describes a world that is too large to be there at once. Each section has its bounds and the asset of its map. The game says where its players are and what a section is. Everything between is done for you.

```ts
import { Input, Player } from "arcadekit"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Room } from "arcadekit/server"

const places = {
  mine: { bounds: Bounds2.make(Vec2.zero, Vec2.make(1024, 1024)), map: Level.asset(Cave, "tiled", "/land/mine.tmj") },
  lake: { bounds: Bounds2.make(Vec2.make(1024, 0), Vec2.make(2048, 1024)), map: Level.asset(Cave, "tiled", "/land/lake.tmj") }
}
const Land = Level.world("Land", Cave, places)
const Pad = Input.actions("Pad", { Walk: Input.vector() })

class Overworld extends Node.Contract<Overworld, {
  readonly isThere: (id: keyof typeof places) => Effect.Effect<boolean>
  readonly collect: (coin: string) => Effect.Effect<void>
}>()("Overworld") {}

class Gold extends Node.Service<Gold>()("Gold", {
  make: Effect.fn(function*({ at, name }: { readonly at: Node2D.At; readonly name: string }) {
    yield* Node2D.place(at)
    return { take: Effect.andThen(Effect.flatMap(Overworld, world => world.collect(name)), Node.free) }
  })
}) {}

class Section extends Node.Service<Section>()("Section", {
  props: Schema.Struct({ ...Land.props, taken: Schema.Array(Schema.String) }),
  make: Effect.fn(function*({ id, map, taken }) {
    yield* Node2D.place(places[id].bounds.min)
    yield* Level.add(map, {
      Coin: (item, at) => {
        const name = `${id}/${item.id}`
        return taken.includes(name) ? Effect.void : Gold.add(item.id, { at, name })
      },
      Start: "marker"
    })
    return { id }
  })
}) {}

class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const at = yield* Node.state(Vec2.make(100, 100))
    yield* Node.process(Effect.gen(function*() {
      const { Walk } = yield* Input.read(Pad), dt = yield* Node.delta
      const next = Vec2.add(yield* at.get, Vec2.scale(Walk, 240 * dt))
      // Wait at the border until the next section is there.
      if (yield* (yield* Overworld).isThere(next.x < 1024 ? "mine" : "lake")) yield* at.set(next)
    }))
    return { sight: Effect.map(at.get, at => Bounds2.fromCenter(at, Vec2.make(800, 600))) }
  })
}) {}

const OverworldScene = Node.implement(Overworld, {
  make: Effect.gen(function*() {
    const walkers = yield* Player.each("Walkers", Walker)
    const taken = yield* Node.state<readonly string[]>([])
    const sections = yield* Land.stream("Sections", Section, {
      around: Effect.flatMap(walkers.all, Effect.forEach(walker => walker.sight)),
      props: () => Effect.map(taken.get, taken => ({ taken }))
    })
    return {
      isThere: id => Effect.map(sections.of(id), Option.isSome),
      collect: coin => taken.update(all => [...all, coin])
    }
  })
})
const LandGame = Node.simulation(OverworldScene, { input: [Pad], players: 4, emits: [Land.Wanted], accepts: [Land.Arrived] })

const serve = Room.open(LandGame, { name: "land", policies: [Land.load(LandGame)] }).pipe(Effect.provide(Asset.layer()))
```

`stream` keeps one node for each section that touches a box of `around`. `Land.load` is the policy that brings the maps. It goes into `policies` of a room, of `Session.run` or of `Browser.run`, and only the authority runs it.

1. When a player comes near, the game asks for the section. It asks for four at a time, and for the next ones as maps arrive. Use fixed distances in `around`, so that the zoom of a camera cannot change what is there. Touching a shared edge includes both sections.
2. The authority loads the map and tells the game. Every machine gets it in the same tick, and the section is there from that tick on. A load may take its time, because no tick was promised for it. A client that has predicted past the tick rolls back.
3. When no box touches the section any more, its node ends, and everything it added goes with it. A map that arrives too late is dropped.

A section that comes back starts anew. Keep what should last in a node that stays, and hand it to the section with `props`. It runs once for each section that comes in, and its answer is saved with the node.

A load that fails is written to the log with the ID of the section, and the match goes on. The game asks again after ten seconds. So does a match that goes on from a checkpoint that was saved between a question and its answer.

For sections with a volume, give `bounds` and `around` as `Bounds3`. A game with two worlds gives them two names.

### Choose the size of a section

A map is part of the match while its section is there. It is in checkpoints, in recordings, and in what a player who joins has to load.

- Sections of 64×64 tiles fit into a tick. The authority checks, writes and hashes a map in the tick it arrives in, and a map of 256×256 tiles takes longer than the tick has.
- In a room, one packet holds maps of 139,264 characters together. Several maps are spread over several ticks. A map that is larger by itself never arrives, and the log of the server says so. A map of 128×128 tiles has about 65,000 characters when its tile IDs have three digits.
- A game on one machine has no packets and no such limit.

### Give each player their own part of the world

By default every machine of a room runs the whole game, so it gets the maps around every player. That suits a few friends. For many players, choose [`authority: "server"`](/guides/hidden-information/). Then the server alone runs the whole game, and a page gets only the part that its player may know. Say in the section who that is:

```ts
import { Known } from "arcadekit"

type Place = keyof typeof places

class Frontier extends Node.Contract<Frontier, {
  readonly near: (id: Place) => Effect.Effect<readonly Player.Id[]>
}>()("Frontier") {}

class Scout extends Node.Service<Scout>()("Scout", {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me
    yield* Known.only(Known.owner)
    const at = yield* Node.state(Vec2.make(100, 100))
    yield* Node.process(Effect.gen(function*() {
      const { Walk } = yield* Input.read(Pad), dt = yield* Node.delta
      yield* at.update(at => Vec2.add(at, Vec2.scale(Walk, 240 * dt)))
    }))
    return { id, sight: Effect.map(at.get, at => Bounds2.fromCenter(at, Vec2.make(800, 600))) }
  })
}) {}

class Area extends Node.Service<Area>()("Area", {
  props: Schema.Struct(Land.props),
  make: Effect.fn(function*({ id, map }) {
    yield* Known.only(Effect.flatMap(Frontier, world => world.near(id)))
    yield* Node2D.place(places[id].bounds.min)
    return { map }
  })
}) {}

const FrontierScene = Node.implement(Frontier, {
  make: Effect.gen(function*() {
    const scouts = yield* Player.each("Scouts", Scout)
    const areas = yield* Land.stream("Areas", Area, {
      around: Effect.flatMap(scouts.all, Effect.forEach(scout => scout.sight))
    })
    return {
      near: Effect.fnUntraced(function*(id) {
        const here = yield* Effect.filter(yield* scouts.known, ({ sight }) =>
          Effect.map(sight, sight => Bounds2.intersects(sight, places[id].bounds)))
        return here.map(({ id }) => id)
      }),
      areas: areas.known
    }
  })
})
const FrontierGame = Node.simulation(FrontierScene, {
  input: [Pad], players: 100, emits: [Land.Wanted], accepts: [Land.Arrived], authority: "server"
})

const serveMany = Room.open(FrontierGame, { name: "frontier", packets: 20, policies: [Land.load(FrontierGame)] })
  .pipe(Effect.provide(Asset.layer()))
```

The server works out which sections there are and loads their maps. A page gets the maps of the sections that its player may know, and hears of no others. So the rest of the world is hidden from that player too. What the game waits for stays on the server too, because it says where the players are.

- `areas.known` gives the sections that this machine knows. `areas.all` and `areas.of` can fail with `Unknown`, because a page cannot say that a section is not there. [Say what happens then](/guides/hidden-information/#say-what-happens-where-it-is-not-known).
- Everything a page is told goes in one packet, so the limit of 139,264 characters does not apply. What the link takes does: 1 MiB over a WebSocket and 256 KiB over WebRTC, unless you [set it](/guides/server/#bound-network-work). A page that gets more loses its link. Leave room for all the sections that a player can come to know at once, because somebody who joins or is put somewhere else gets all of them together.

## Fill an ECS world

Put a level with thousands of things in an [ECS world](/guides/ecs/). `Level.spawn` calls one function for each object type and returns links from the IDs of the objects to entities. Return `undefined` for a marker or an already collected item.

```ts
import { Component, Prefab, Resource, World } from "arcadekit/ecs"
import { Vec3 } from "arcadekit/math"

const Position = Component.value("Position", Vec3.schema)
const Points = Component.value("Points", Schema.Int)
const Loot = Prefab.make("Loot", { position: Position, points: Points })
const Links = Resource.make("Links", Level.linksSchema, () => [])
const Hoard = World.define({ components: [Position, Points], resources: [Links] })

class Treasury extends Node.Service<Treasury>()("Treasury", {
  props: Schema.Struct({ map: Cave.schema }),
  make: Effect.fn(function*({ map }) {
    const hoard = yield* World.add("Hoard", Hoard, world => {
      world.setResource(Links, Level.spawn(map, {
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

Run `pnpm run test:level` to replay a 1,840-tick round trip from Node in Chromium with fetching disabled and exercise the browser controls. `pnpm run bench:level` times a streamed game for an authority with four players in 10,000 sections, with its messages and its checkpoint. It checks the active sections every tick and repeats the run from the checkpoint.
