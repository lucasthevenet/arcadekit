# Level and Spatial: a map is content, a section is a node

Status: **proposal, waiting for review.** Nothing in `packages/` has changed. It covers `arcadekit/level` (`Level`, `Partition`, `Region`) and `arcadekit/spatial` (`Spatial2D`, `Spatial3D`, `Transform2D`, `Transform3D`). Both are older than nodes, and [#944](https://github.com/lucasthevenet/arcadekit/pull/944) barely touched them.

- The research on Godot is in [GODOT.md](GODOT.md). Section 2 sums it up.
- `node design/level/check.mjs` type checks the games of sections 5 and 6 against the stub types in `stub/`. It also checks that the table of names covers every export.
- "Measured" means that I ran it, on b9c975b with Node 22.24. "Inferred" means that I read the code and drew the conclusion.

## In short

```ts
const Cave = Level.define({ objects: { Coin: Schema.Struct({ points: Schema.Int }) }, tiles: ["Walls"] })

// The program provides the map, as it provides a physics solver. The game and the page read the same one.
class CaveMap extends Context.Service<CaveMap, typeof Cave.schema.Type>()("CaveMap") {
  static readonly layer = Layer.effect(CaveMap, Asset.acquire(Level.asset(Cave, "tiled", "/levels/cave.tmj")))
}

// In `make` of a node
const { objects, tiles } = yield* CaveMap
for (const coin of objects.Coin) yield* Coin.add(coin.id, { at: Level.at2D(coin), ...coin.props })
yield* Level.stream("Sections", Section, { sections, around: playerBoxes, props })   // one node for each section near a player

const [enemy] = yield* Node2D.near(Enemy, { within: 150 })                           // for nodes, without physics
const index = Spatial2D.grid(boids, boid => Bounds2.point(boid.at), { cellSize: 20 }) // for any list, no entity refs
```

- **A map is content.** It is the same for a whole match, so it no longer travels in props, in the state of a node, in messages or in checkpoints. In the same streamed world, a checkpoint goes from 912,541 to 22,463 bytes, and the p95 of a tick from 4.2 ms to 0.2 ms (measured).
- **`Partition` and `Region` go**, and one function, `Level.stream`, takes their place. The game keeps which sections are there. It follows from where the players are, so no authority has to announce it.
- **A map that must be announced still can be**, such as a secret one. That takes a message, a policy and a group, which exist. Section 5 shows one.
- **`Spatial2D` and `Spatial3D` index any list** and give back its items. `Node2D.near` and `Node3D.near` answer "nearest enemy".
- **`Transform2D` and `Transform3D` are another story.** They are components of an ECS world. Only their import path changes, and you can refuse that alone.

## 1. The problems

A **trap** is code that looks right and is wrong. **Untidy** code works and costs attention. Paths without a folder in front are in `packages/arcadekit/`, and `level.md` is `apps/docs/src/content/docs/guides/level.md`.

| # | Problem | Where, and an example | Verdict |
| --- | --- | --- | --- |
| 1 | A late announcement ends the match | `src/level/Region.ts:124` throws. A policy that loads for longer than planned names tick 30 when the match is at 40. The room then fails on every tick after it (measured, in a real `Room`) | **Trap** |
| 2 | A large map ends the match | `level.md:38` puts maps into a message, and `src/internal/kernel/wire.ts:196` limits what a tick can carry by the number of players. A map of 512×512 tiles is 704 KB. A room for 4 players then fails with `Packet too large` on every tick. A room for 16 goes on, but whoever joins gets 1,410 KB, more than `src/transport/Transport.ts:26` lets through by default, and fails (measured) | **Trap** |
| 3 | A map in the props of a game keeps players out | `level.md:48` and the ECS example teach `props: { plan: Cave.schema }`. If the root has such props, they go into the greeting, which `src/internal/kernel/wire.ts:128` limits to 65,536 characters. A map of 256×256 tiles does not fit (measured) | **Trap** |
| 4 | A checkpoint holds each map twice | `level.md:48` saves it in the props of the section, and `level.md:60` in the state of the region. A map of 8,704 bytes adds 17,815 (measured) | **Trap** |
| 5 | The rotation is lost | `src/level/Level.ts:93` returns a position only. `level.md:52` passes it as `at`, so a coin that is turned by 90° in Tiled has angle 0 (measured) | **Trap** |
| 6 | A layer that is spelled wrong is empty | `src/level/Level.ts:96` takes any string. `tileAt(plan, "Wals", p)` is 0 everywhere, so the walls are gone (measured) | **Trap** |
| 7 | An id that cannot name a node passes the import | `src/level/gltf.ts:55` takes any text. With the id `room/gold`, `decode` succeeds and `Coin.add` throws in the middle of the match (measured) | **Trap** |
| 8 | "Nearest enemy" by hand finds the asker | An enemy that offers `pose: Node2D.pose` answers with the pose of whoever asks (measured). The first example of `src/Node2D.ts:13` offers its `muzzle` this way | **Trap** |
| 9 | A match does not get a service that is given to it | `Effect.provideService(Session.add("Match", Game), Name, "cave")` compiles, and the match fails with `Service not found` (measured). `src/internal/page/match.ts:260` passes on the services of the page only | **Trap** |
| 10 | Things that are no entities get invented refs | `{ index, generation: 1 }` in `src/level/Partition.ts:27`, `src/navigation/mesh.ts:112`, `apps/docs/src/components/examples/nearby.ts:13` and `bench/spatial.ts:15`, because `src/spatial/indexes.ts:7` accepts nothing else | **Untidy** |
| 11 | A game writes the streaming node by hand | Announce, schedule, activate, spawn and free in `level.md:58` to `74`. In the fixture it is `test/fixtures/level/level.ts:94` to `142`, and the page has 20 more lines to diff, load and tell | **Untidy** |
| 12 | The activation tick buys nothing | `Region.schedule` asks for a later tick, to spare clients a rollback. They roll back all the same, because the announcement itself is an input they did not predict. One rollback of 10 ticks with a lead of 6 ticks, and with a lead of 30 (measured) | **Untidy** |
| 13 | `Level.spawn` is for entities only | `src/level/Level.ts:115` wants an `Entity` back, so a game of nodes writes its own loop over `spawns` | **Untidy** |
| 14 | `bench:level` measures no game | `bench/level.ts` calls `Region` in a loop. It has no node, no message and no checkpoint of a match, so it cannot see problems 2 to 4 | **Untidy** |

The three facts of the task hold. `src/physics/internal/nodes.ts:22` invents refs too, for another reason, see below. `Body2D` has no "nearest" either. `raycast` gives the first hit, `overlap` has no order by distance, and both answer as of the last tick.

### What I looked at and would leave alone

- **`entityOf` in the physics solver.** A solver serves nodes and ECS worlds and needs one kind of key. It is internal and never read back wrongly. Godot does the same with its RIDs.
- **`Body2D.raycast`, `overlap`, `point` and `area`.** They are exact, and they are the right answer for whatever has a shape.
- **`Interest` of `arcadekit/replication`.** It decides what a peer is sent, per peer. `Level.stream` decides what exists, for everybody. They share a word and nothing else.
- **The readers for Tiled, LDtk and glTF**, and what they accept.

## 2. What Godot does

[GODOT.md](GODOT.md) has the details with links, the traps, and what was tried on the 4.8 binary. This is what the design starts from.

| Job | Who owns the state, and what the caller writes | What fits here |
| --- | --- | --- |
| **[TileMapLayer](GODOT.md#1-tilemaplayer-tileset-and-scene-tiles)**: tiles, and cells that stand for a scene | The layer owns the cells and frees the scenes it made. The caller paints, and asks `get_cell_tile_data(cell)` | A layer is a value one asks, not a name one looks up. Not the scene tiles: a coin that was collected comes back when the layer enters the tree again |
| **[PackedScene](GODOT.md#2-packedscene-and-threaded-loading)**: a saved tree, and loading it on a thread | The engine has a cache by path, and each instance belongs to its parent. The caller requests, polls and adds | Content is shared and loaded once, an instance is a node. Not the moment: a load ends at no particular tick |
| **[Streaming](GODOT.md#3-streaming-a-world)** | **No equivalent.** The game keeps a dictionary from chunk to node. The docs, two add-ons and four proposals all write the same loop | The loop is the job. It becomes `Level.stream` |
| **[Area2D and groups](GODOT.md#4-area2d-groups-and-nearest-enemy)**: who is near | The physics server has the overlaps, one step late. "Nearest" is a loop over a group | A query for nodes of a class. **No equivalent** for one call that gives the nearest, nor for an index that scripts can use |
| **[Direct space state](GODOT.md#5-direct-space-state-queries)**: rays, shapes, points | The physics server. The caller asks during the physics tick | `Body2D` has it. Godot's lists have no order and stop at 32 without a word, so ours say their order and have no limit |
| **[Visibility notifiers](GODOT.md#6-visibleonscreennotifier2d-and-visibleonscreenenabler2d)**: act while on the screen | The renderer decides. On a headless server nothing is ever on the screen | Only as a warning. What exists may depend on players, never on a camera |
| **[Importers](GODOT.md#7-importers)** | The editor converts a file once. **No equivalent** for Tiled and LDtk, which are plugins, nor for a check of properties: a wrong `int` loads as 0 | Read once, before the game. Our schemas are ahead of it |
| **[MultiMesh and servers](GODOT.md#8-transforms-and-things-that-are-not-nodes)**: thousands of things | An array or a server object with a RID, apart from the tree | The line between nodes and an ECS world. Transforms of the two stay apart |

**Where our needs differ**

| Need | Godot | What follows |
| --- | --- | --- |
| Rollback | Nothing built in. A load or a spawn changes the tree and cannot be undone | Which sections are there has to be state of a node. What is in them must not be |
| Deterministic ticks | Physics is documented as not deterministic, and a load ends whenever it ends | Nothing in a tick may wait for a load, or ask whether one is done |
| An authority that announces loads | A spawn happens when its packet arrives. The lobby of the docs counts replies by hand | A message arrives on one tick for everybody here. So an announcement is an ordinary message |
| Checkpoints | Each node writes its own `save()` | Whatever a node keeps is saved, so a map must not be kept |
| Effect types | Untyped metadata | Layers, object types and a missing map are errors of the compiler |

## 3. The rule

**A map is content. The program provides it before the match starts, and a game never keeps it. The game keeps which sections are there, and what happened in them.**

Three things follow.

1. **No protocol.** A client predicts which sections come in, because it knows the maps and predicts the players. A rollback brings a section back like any other node.
2. **One owner for each thing.** The layer owns the maps. The stream owns the sections. A node that stays owns the progress, such as which coins are gone.
3. **An entity ref names an entity.** Whatever is no entity is itself the key: a node by its class, an item of a list by the item.

This turns one of the needs around. Today an authority announces every load. Here it announces only what a peer cannot know. If you want every load announced, shape A in section 6 is the better one.

## 4. The design

### `Level`

- `Level.define({ objects, tiles })` names the object types with their properties, and the tile layers. Both may be left out.
- A map has `objects.Coin`, a list of the coins in the order of their ids, and `tiles.Walls`, a list of grids. An infinite Tiled map has several grids in one layer.
- **What the definition does not name is an error of the import.** That is so for object types today, and now also for layers. What is named and missing in the file is an empty list. So a spelling mistake shows up in the editor's file or in the compiler, whichever has it.
- An id that cannot name a node is an error of the import, with its path.
- `Level.at2D(item)` and `Level.at3D(item)` give the place with its rotation, for `Node2D.place` and `Node3D.place`.
- `Level.tileAt(tiles.Walls, point)` asks a layer. There is no name to look up.

### `Level.stream`

It keeps one node for each section whose bounds touch one of the boxes of `around`, and frees the others. `around` is asked on every tick, as a handler. `props` is asked once for each section that comes in, and its answer is saved with the node, as in `Player.each`. Sections come in the order of their ids. It gives `all` and `of(id)`.

It is a group and about 15 lines on top, which I wrote with the public API. Its place in the library is worth it because the easy mistakes in those lines are mistakes of determinism: the order, what is saved, and what a section gets that comes back.

### Maps that only the authority may have

A secret vault, a generated dungeon, or a world too large for each machine: the authority sends what the others cannot know. This needs nothing new. The section announces what it wants, `Policy.onConfirmed` loads it, and the answer is a `Message.authority` with the map. The section makes its contents when it hears it. An answer for a section that has left is heard by nobody, and a late one is only late.

It costs what it costs today. The map is in the checkpoint, once. The packet limit holds. Each answer is one rollback for each client (measured: 25 loads, 25 rollbacks of up to 9 ticks at 3 ticks of latency).

### `Spatial2D` and `Spatial3D`

`grid(items, bounds, { cellSize })` and `bvh(items, bounds)` take any list and a function that gives the box of an item. Queries give back the items. Equal distances are ordered by the list, where it was the index of the entity. `exclude` becomes `where`, which gets the item. For entities, put the ref or the live entity into the item, so nothing is lost.

### `Node2D.near` and `Node3D.near`

The nodes of one class, nearest first, with their distance and pose, without the asker. It asks the tree as it is now, not as of the last tick, and nodes at one distance come in tree order. It measures to the place of a node and not to its shape, for which `Body2D` is there.

It goes through the nodes once for each question. That is right for a few who ask. When everybody asks, use an index:

| Enemies | Nobody asks | 20 turrets, by hand today | 20 turrets, `near` | Every enemy, `near` | Every enemy, one `Spatial2D.grid` |
| --- | --- | --- | --- | --- | --- |
| 100 | 0.18 ms | 0.75 ms | 0.26 ms | 0.67 ms | 0.62 ms |
| 300 | 0.49 ms | 2.19 ms | 0.75 ms | 4.87 ms | 1.24 ms |
| 1,000 | 1.63 ms | 8.40 ms | 2.57 ms | 48.8 ms | 5.59 ms |

The time of one tick, measured with a prototype on 4 cores. Each number is the median of 5 runs, and a run is the median of 60 ticks. The last column adds building and asking the index, timed alone, to the first one.

### `Transform2D` and `Transform3D`

They do not belong in this story. They are components and a relation of an ECS world, and nodes have `Node2D.place` and `Node2D.pose`. The names, the functions and the saved form stay. I would move them to `arcadekit/ecs`, because `arcadekit/spatial` then needs no ECS and its name says what it is for. That is a stage of its own at the end.

### `Session.add` and `Session.watch`

They hand the services around them to the match, as their types already say. This repairs problem 9. A page can then show a loading screen of its own and give the map to the match when it is there.

## 5. The games in the recommended shape

They pass the type checker as they stand here. I also ran the rules of the four games, the vault and the page with the loading screen on a throwaway implementation. What the views draw is only type checked.

**1. A small tiled level**

<!-- check: recommended cave -->
```ts
import { Context, Effect, Layer, Schema } from "effect"
import { Input, Node, Node2D, Player } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Level } from "arcadekit/level"

const Cave = Level.define({
  objects: { Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) },
  tiles: ["Walls"]
})
class CaveMap extends Context.Service<CaveMap, typeof Cave.schema.Type>()("CaveMap") {
  static readonly layer = Layer.effect(CaveMap, Asset.acquire(Level.asset(Cave, "tiled", "/levels/cave.tmj")))
}
const Pad = Input.actions("Pad", { Walk: Input.vector() })
const PadKeys = Input.bind(Pad, { Walk: { x: [Input.keys("KeyA", "KeyD")], y: [Input.keys("KeyW", "KeyS")] } })

class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    const { objects, tiles } = yield* CaveMap
    const place = yield* Node2D.place(Level.at2D(objects.Start[0]!)), purse = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      const { Walk } = yield* Input.read(Pad), { x, y, angle } = yield* place.get
      const to = { x: x + Walk.x * 3, y: y + Walk.y * 3, angle }
      if (Level.tileAt(tiles.Walls, to) === 0) yield* place.set(to)
    }))
    return { purse: purse.get, earn: (points: number) => purse.update(sum => sum + points) }
  })
}) {}
class Coin extends Node.Service<Coin>()("Coin", {
  make: Effect.fn(function*({ at, points }: { readonly at: Node2D.At; readonly points: number }) {
    yield* Node2D.place(at)
    yield* Node.process(Effect.gen(function*() {
      const [hero] = yield* Node2D.near(Hero, { within: 12 })
      if (!hero) return
      yield* hero.part.earn(points)
      yield* Node.free
    }))
  })
}) {}
class CaveRun extends Node.Service<CaveRun>()("CaveRun", {
  make: Effect.gen(function*() {
    const { objects } = yield* CaveMap
    for (const coin of objects.Coin) yield* Coin.add(coin.id, { at: Level.at2D(coin), points: coin.props.points })
    yield* Player.each("Heroes", Hero)
    return { coins: Node.all(Coin), heroes: Node.all(Hero) }
  })
}) {}
const CaveGame = Node.simulation(CaveRun, { input: [Pad] })

// The page reads the same map.
const sheet = Animation.sheet({ width: 16, height: 16, columns: 8, rows: 8 })
class Walls extends Node.Service<Walls>()("Walls", {
  make: Effect.gen(function*() {
    const { tiles } = yield* CaveMap, image = yield* Node.load(Asset.texture("/cave.png"))
    yield* Canvas.paint(Effect.fnUntraced(function*(h) {
      const atlas = yield* image
      return atlas ? tiles.Walls.map((grid, i) => h.tilemap(`walls ${i}`, { image: atlas, grid, region: id => sheet.frame(id - 1) })) : null
    }))
  })
}) {}
class HeroView extends Node.Service<HeroView>()("HeroView", {
  make: (_: Node.Observed<typeof Hero>) => Draw2D.Circle.add("Body", { x: 0, y: 0, radius: 6, fill: "gold" })
}) {}
class CaveView extends Node.Service<CaveView>()("CaveView", {
  make: (_: Node.Observed<typeof CaveRun>) => Effect.all([Walls.add("Walls"), Node.follow(Hero, HeroView)])
}) {}
const play = (element: HTMLElement) => Browser.run(Browser.game(CaveGame, CaveView, { size: [320, 240] }), element).pipe(
  Effect.provide(CaveMap.layer),
  Effect.provide([Canvas.layer, Input.layer(PadKeys), Asset.layer()])
)
```

A page that shows its own loading screen provides the map later. This needs the repair of problem 9.

<!-- check: recommended cave -->
```ts
import { Session } from "arcadekit"

class Playing extends Node.Service<Playing>()("Playing", {
  make: ({ map }: { readonly map: typeof Cave.schema.Type }) =>
    Effect.provideService(Session.add("Match", CaveGame), CaveMap, map)
}) {}
class Door extends Node.Service<Door>()("Door", {
  make: Effect.gen(function*() {
    const map = yield* Node.load(Level.asset(Cave, "tiled", "/levels/cave.tmj"))
    const playing = yield* Node.group("Playing", Playing)
    yield* Node.process(Effect.gen(function*() {
      const loaded = yield* map
      if (loaded && !(yield* playing.all).length) yield* playing.spawn({ map: loaded })
    }))
    return { ready: Effect.map(playing.all, all => all.length > 0) }
  })
}) {}
const DoorView = Browser.node(Door, Effect.fn(function*(h, { ready }) { return h.p((yield* ready) ? "Go" : "Loading") }))
```

**2. A streamed multiplayer world**

<!-- check: recommended land -->
```ts
import { Context, Effect, Layer, Schema } from "effect"
import { Input, Message, Node, Node2D, Player, Policy } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Level } from "arcadekit/level"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Room } from "arcadekit/server"

const Land = Level.define({ objects: { Crystal: Schema.Struct({ worth: Schema.Int }) }, tiles: ["Ground"] })
const Pad = Input.actions("Pad", { Walk: Input.vector() })
const size = Vec2.make(1024, 1024), sight = Vec2.make(2048, 2048)
const Place = Schema.Literals(["mine", "lake"])
const sections = {
  mine: Bounds2.make(Vec2.zero, size), lake: Bounds2.make(Vec2.make(1024, 0), Vec2.make(2048, 1024))
}
class Maps extends Context.Service<Maps, Readonly<Record<typeof Place.Type, typeof Land.schema.Type>>>()("Maps") {
  static readonly layer = Layer.effect(Maps, Asset.load({
    mine: Level.asset(Land, "tiled", "/land/mine.tmj"), lake: Level.asset(Land, "tiled", "/land/lake.tmj")
  }))
}

class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 100, y: 100 })
    yield* Node.process(Effect.gen(function*() {
      const { Walk } = yield* Input.read(Pad)
      yield* place.update(now => ({ ...now, x: now.x + Walk.x * 4, y: now.y + Walk.y * 4 }))
    }))
    return { place: place.get }
  })
}) {}
class Crystal extends Node.Service<Crystal>()("Crystal", {
  make: Effect.fn(function*({ at, name }: { readonly at: Node2D.At; readonly name: string }) {
    yield* Node2D.place(at)
    yield* Node.process(Effect.gen(function*() {
      if (!(yield* Node2D.near(Walker, { within: 20 })).length) return
      yield* (yield* World).pick(name)
      yield* Node.free
    }))
  })
}) {}
class Section extends Node.Service<Section>()("Section", {
  props: Schema.Struct({ id: Place, picked: Schema.Array(Schema.String) }),
  make: Effect.fn(function*({ id, picked }) {
    const map = (yield* Maps)[id]
    yield* Node2D.place(sections[id].min)
    for (const item of map.objects.Crystal) {
      const name = `${id}/${item.id}`
      if (!picked.includes(name)) yield* Crystal.add(item.id, { at: Level.at2D(item), name })
    }
  })
}) {}

class World extends Node.Contract<World, { readonly pick: (name: string) => Effect.Effect<void> }>()("World") {}
const Overworld = Node.implement(World, {
  make: Effect.gen(function*() {
    const walkers = yield* Player.each("Walkers", Walker), picked = yield* Node.state<readonly string[]>([])
    yield* Level.stream("Sections", Section, {
      sections,
      around: Effect.flatMap(walkers.all, all => Effect.forEach(all, ({ place }) =>
        Effect.map(place, ({ x, y }) => Bounds2.fromCenter(Vec2.make(x, y), sight)))),
      props: () => Effect.map(picked.get, picked => ({ picked }))
    })
    return { pick: (name: string) => picked.update(all => [...all, name]) }
  })
})
const LandGame = Node.simulation(Overworld, { input: [Pad], players: 16 })

const serve = Room.open(LandGame, { name: "land" }).pipe(Effect.provide(Maps.layer), Effect.provide(Asset.layer()))
```

A player who joins late gets a checkpoint with ids. In a world of 10,000 sections with 15 active ones, a client that joined at tick 200 ended with the same sections as the room (measured, in a real `Room`).

The same world with a part that is announced:

<!-- check: recommended land -->
```ts
// A vault whose map no player may read before it opens.
class Asked extends Message.make("Asked", { id: Schema.String }) {}
class Opened extends Message.authority("Opened", { id: Schema.String, map: Land.schema }) {}

class Gem extends Node.Service<Gem>()("Gem", {
  make: ({ at, worth }: { readonly at: Node2D.At; readonly worth: number }) => Effect.as(Node2D.place(at), { worth })
}) {}
class Inside extends Node.Service<Inside>()("Inside", {
  props: Schema.Struct({ map: Land.schema }),
  make: Effect.fn(function*({ map }) {
    for (const item of map.objects.Crystal) yield* Gem.add(item.id, { at: Level.at2D(item), ...item.props })
  })
}) {}
class Vault extends Node.Service<Vault>()("Vault", {
  make: Effect.fn(function*({ id }: { readonly id: string }) {
    const inside = yield* Node.group("Inside", Inside)
    yield* Node.after("1 second", Node.announce(new Asked({ id })))
    yield* Node.connect(Node.told(Opened), Effect.fnUntraced(function*(opened) {
      if (opened.id === id && !(yield* inside.all).length) yield* inside.spawn({ map: opened.map })
    }))
    return { open: Effect.map(inside.all, all => all.length > 0) }
  })
}) {}
class Heist extends Node.Service<Heist>()("Heist", { make: Vault.add("Vault", { id: "east" }) }) {}
const HeistGame = Node.simulation(Heist, { emits: [Asked], accepts: [Opened] })

const load = Policy.onConfirmed(HeistGame, Asked, ({ message: { id } }) => Effect.scoped(Effect.gen(function*() {
  const map = yield* Asset.acquire(Level.asset(Land, "tiled", `https://maps.internal/${id}.tmj`))
  return [new Opened({ id, map })]
})))
const heist = Room.open(HeistGame, { name: "heist", policies: [load] })
```

**3. "Nearest enemy" without physics**

<!-- check: recommended turret -->
```ts
import { Effect, Option } from "effect"
import { Node, Node2D } from "arcadekit"
import { Bounds2, Scalar, Vec2 } from "arcadekit/math"
import { Spatial2D } from "arcadekit/spatial"

class Enemy extends Node.Service<Enemy>()("Enemy", {
  make: Effect.fn(function*({ at }: { readonly at: Node2D.At }) {
    const place = yield* Node2D.place(at), health = yield* Node.state(3)
    yield* Node.process(place.update(now => ({ ...now, x: now.x - 1 })))
    return { health: health.get, hit: health.update(points => points - 1) }
  })
}) {}
class Turret extends Node.Service<Turret>()("Turret", {
  make: Effect.fn(function*({ at }: { readonly at: Node2D.At }) {
    const place = yield* Node2D.place(at)
    yield* Node.every("500 millis", Effect.gen(function*() {
      const [target] = yield* Node2D.near(Enemy, { within: 150 })
      if (!target) return
      yield* place.update(now => ({ ...now, angle: Scalar.atan2(target.pose.y - now.y, target.pose.x - now.x) }))
      yield* target.part.hit
    }))
  })
}) {}

// A crowd in which everybody asks: one index for all of them, over whatever list the game has.
interface Boid { readonly at: Vec2.Vec2; readonly speed: Vec2.Vec2 }
class Flock extends Node.Service<Flock>()("Flock", {
  make: Effect.gen(function*() {
    const boids = yield* Node.state<readonly Boid[]>(Array.from({ length: 500 }, (_, i) =>
      ({ at: Vec2.make(i % 25 * 10, Math.floor(i / 25) * 10), speed: Vec2.unitX })))
    yield* Node.process(boids.update(all => {
      const index = Spatial2D.grid(all, boid => Bounds2.point(boid.at), { cellSize: 20 })
      return all.map(boid => {
        const next = index.nearest(boid.at, { maxDistance: 20, where: other => other !== boid })
        const speed = Option.match(next, { onNone: () => boid.speed, onSome: ({ item }) => Vec2.lerp(boid.speed, item.speed, 0.1) })
        return { at: Vec2.add(boid.at, speed), speed }
      })
    }))
    return { boids: boids.get }
  })
}) {}
```

**4. A level that fills an ECS world**

<!-- check: recommended hoard -->
```ts
import { Context, Effect, Layer, Schema } from "effect"
import { Node } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Component, Prefab, Query, World } from "arcadekit/ecs"
import { Level } from "arcadekit/level"
import { Vec3 } from "arcadekit/math"

const Hoard = Level.define({ objects: { Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) } })
class HoardMap extends Context.Service<HoardMap, typeof Hoard.schema.Type>()("HoardMap") {
  static readonly layer = Layer.effect(HoardMap, Asset.acquire(Level.asset(Hoard, "gltf", "/levels/hoard.gltf")))
}
const Position = Component.value("Position", Vec3.schema)
const Points = Component.value("Points", Schema.Int)
/** Which object of the map an entity is, for a save, a page or a rule that asks. */
const Placed = Component.value("Placed", Schema.String)
const Loot = Prefab.make("Loot", { position: Position, points: Points, placed: Placed })
const Riches = World.define({ components: [Position, Points, Placed] })
const Coins = Query.make({ with: [Placed] })

class Treasury extends Node.Service<Treasury>()("Treasury", {
  make: Effect.gen(function*() {
    const { objects } = yield* HoardMap
    const riches = yield* World.add("Riches", Riches, world => {
      for (const coin of objects.Coin) {
        const { x, y, z } = Level.at3D(coin)
        world.spawn(Loot, { position: Vec3.make(x, y, z), points: coin.props.points, placed: coin.id })
      }
    })
    return {
      riches: riches.view,
      empty: riches.change(world => {
        for (const { entity } of world.rows(Coins)) world.despawn(entity)
      })
    }
  })
}) {}
const TreasuryGame = Node.simulation(Treasury)
```

`Level.spawn` and `Level.despawn` have no successor. A loop over a typed list is as short, and a component says which object an entity came from. The links are not needed for that.

**These do not compile**, and [refused.ts](refused.ts) holds each one to it:

- A layer, an object type or a property that the definition does not have.
- Writing into a map, and a format that no reader has.
- Running a game without the layer of its map, or that layer without an asset store.
- `Level.stream` without bounds for an id, without the `props` that a section needs, or with flat boxes around sections that have a volume.
- A box of the wrong dimension in an index, a `where` for another kind of item, and a flat place in `Node3D.near`.
- `Node2D.near` outside of a node.

A game without its map says `Type 'CaveMap' is not assignable to type 'never'`.

### What the compiler printed

```
$ node design/level/check.mjs
recommended shape: tsc passes on recommended-cave.ts, recommended-land.ts, recommended-turret.ts, recommended-hoard.ts
shape A: tsc passes on alternative-games.ts
refused.ts: 14 mistakes, and tsc reports each one
names: 66 exports today, 66 in the table. 25 exports planned, 25 in the table
```

## 6. The other shapes

### Shape A: the library owns the protocol

Maps stay data that travels. The library writes the streaming node, the messages and the policy, so an authority announces every load, as today. For questions of nearness, the tree keeps an index that nodes ask to be in, as a solver keeps its bodies. It is closer to Godot's servers.

The same four games. They type check too, against `stub/a/`.

<!-- check: alternative games -->
```ts
import { Effect, Option, Schema } from "effect"
import { Input, Node, Node2D, Player, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Component, Prefab, Resource, World } from "arcadekit/ecs"
import { Level } from "arcadekit/level"
import { Bounds2, Vec2, Vec3 } from "arcadekit/math"
import { Room } from "arcadekit/server"
import { Spatial2D } from "arcadekit/spatial"

const Cave = Level.define({ Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) })
const Pad = Input.actions("Pad", { Walk: Input.vector() })
class Coin extends Node.Service<Coin>()("Coin", {
  make: ({ at, points }: { readonly at: Node2D.At; readonly points: number }) => Effect.as(Node2D.place(at), { points })
}) {}
class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 100, y: 100 })
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Walk }) =>
      place.update(now => ({ ...now, x: now.x + Walk.x * 4, y: now.y + Walk.y * 4 }))))
    return { place: place.get }
  })
}) {}

// 1. A small tiled level. The map is a prop, and every object type has a handler.
class CaveRun extends Node.Service<CaveRun>()("CaveRun", {
  props: Schema.Struct({ map: Cave.schema }),
  make: Effect.fn(function*({ map }) {
    yield* Level.add(map, { Coin: (item, at) => Coin.add(item.id, { at, points: item.props.points }), Start: "marker" })
    yield* Player.each("Heroes", Hero)
  })
}) {}
const cave = Effect.gen(function*() {
  const map = yield* Asset.acquire(Level.asset(Cave, "tiled", "/levels/cave.tmj"))
  return yield* Session.run(Node.simulation(CaveRun, { input: [Pad] }), { props: { map } })
})

// 2. A streamed multiplayer world. The section is handed its map, on the tick that the authority announced it in.
const Land = Level.world(Cave, {
  mine: { bounds: Bounds2.make(Vec2.zero, Vec2.make(1024, 1024)), map: Level.asset(Cave, "tiled", "/land/mine.tmj") }
})
class Section extends Node.Service<Section>()("Section", {
  props: Land.section,
  make: ({ map }) => Level.add(map, { Coin: (item, at) => Coin.add(item.id, { at, points: item.props.points }), Start: "marker" })
}) {}
class Overworld extends Node.Service<Overworld>()("Overworld", {
  make: Effect.gen(function*() {
    const heroes = yield* Player.each("Heroes", Hero)
    const sections = yield* Land.stream("Sections", Section, {
      around: Effect.flatMap(heroes.all, all => Effect.forEach(all, ({ place }) =>
        Effect.map(place, ({ x, y }) => Bounds2.fromCenter(Vec2.make(x, y), Vec2.make(2048, 2048)))))
    })
    return { ready: (id: string) => Effect.map(sections.of(id), Option.isSome) }
  })
}) {}
const LandGame = Node.simulation(Overworld, { input: [Pad], players: 16, emits: [Land.Wanted], accepts: [Land.Arrived] })
const serve = Effect.scoped(Room.open(LandGame, { name: "land", policies: [Land.load] }))

// 3. Nearest enemy. Enemies ask to be in the index of the game, which is as old as the last tick.
class Enemy extends Node.Service<Enemy>()("Enemy", {
  make: Effect.fn(function*({ at }: { readonly at: Node2D.At }) {
    yield* Node2D.place(at)
    yield* Spatial2D.member({ radius: 8 })
    const health = yield* Node.state(3)
    return { hit: health.update(points => points - 1) }
  })
}) {}
class Turret extends Node.Service<Turret>()("Turret", {
  make: Node.every("500 millis", Effect.gen(function*() {
    const target = yield* Spatial2D.nearest(Enemy, { within: 150 })
    if (Option.isSome(target)) yield* target.value.part.hit
  }))
}) {}

// 4. A level that fills an ECS world, as today.
const Position = Component.value("Position", Vec3.schema), Points = Component.value("Points", Schema.Int)
const Loot = Prefab.make("Loot", { position: Position, points: Points })
const Links = Resource.make("Links", Level.linksSchema, () => [])
const Riches = World.define({ components: [Position, Points], resources: [Links] })
class Treasury extends Node.Service<Treasury>()("Treasury", {
  props: Schema.Struct({ map: Cave.schema }),
  make: Effect.fn(function*({ map }) {
    const riches = yield* World.add("Riches", Riches, world => {
      world.setResource(Links, Level.spawn(map, {
        Coin: item => world.spawn(Loot, { position: Level.position(item), points: item.props.points }),
        Start: () => undefined
      }))
    })
    return { empty: riches.change(world => { Level.despawn(world, world.resource(Links)) }) }
  })
}) {}
```

### Shape C: only take away

`Partition` and `Region` go, the maps come from a layer, and nothing new is added. The guide shows the loop on `Node.group`, and "nearest" stays a loop over `Node.all`. Games 1 and 4 are as in section 5. Games 2 and 3 grow by the loops that each game then has to get right:

<!-- check: recommended land -->
```ts
// The lines that `Level.stream` stands for, with the sections of game 2.
class ByHand extends Node.Service<ByHand>()("ByHand", {
  make: Effect.gen(function*() {
    const walkers = yield* Player.each("Walkers", Walker), picked = yield* Node.state<readonly string[]>([])
    const near = yield* Node.state<readonly (typeof Place.Type)[]>([]), group = yield* Node.group("Sections", Section)
    yield* Node.process(Effect.gen(function*() {
      const places = yield* Effect.forEach(yield* walkers.all, walker => walker.place)
      const boxes = places.map(({ x, y }) => Bounds2.fromCenter(Vec2.make(x, y), sight)), had = yield* near.get
      const now = Place.literals.filter(id => boxes.some(box => Bounds2.intersects(sections[id], box))).sort()
      if (now.join() === had.join()) return
      yield* near.set(now)
      yield* group.free(({ id }) => !now.includes(id))
      for (const id of now) if (!had.includes(id)) yield* group.spawn({ id, picked: yield* picked.get })
    }))
  })
}) {}
```

### Side by side

| | Today | A: protocol | **B: content** | C: take away |
| --- | --- | --- | --- | --- |
| Checkpoint of the streamed world | 912,541 bytes | 398,489 | **22,463** | as B |
| One tick, p50 / p95 | 0.13 / 4.2 ms | 0.07 / 4.3 ms | **0.04 / 0.18 ms** | as B, plus the scan |
| Rollbacks that a section causes on a client | 1 | 1 | **0** | 0 |
| A section comes in | after a round trip | after a round trip | **on the tick a player is near** | as B |
| Largest map | one packet | one packet | **what a machine can hold** | as B |
| A machine needs the maps before the match | No | No | **Yes** | Yes |
| A recording plays without the maps | Yes | Yes | **No** | No |
| A secret map | Built in | Built in | **A recipe, the vault of section 5** | The same |
| Exports of `arcadekit/level` | 34 | 21 | **15** | 13 |

The bytes and times are measured on one world: 10,000 sections of 64×64 tiles with four things each, four players, 600 ticks. They are medians of 5 rounds, in each of which the three shapes ran one after the other. At p95, B took 0.16 to 0.22 ms and today 4.1 to 5.0 ms. The time of A and of today includes writing the message with the maps, as a server does. The limiter is the schema of the maps: a profile of the whole run has 57% of its time in the parser of Effect. The other rows follow from the prototypes for B and today, and are inferred for A and C.

**I recommend B.** The needs that A serves in every game are needs of few games, and B serves them with parts that exist. A keeps problems 2 and 3, halves problem 4, and adds a second index that is as old as the last tick. C is close. I prefer B by the two functions that are hard to get right by hand, and if you think they are not worth their names, C is a good answer too.

## 7. What it costs

### Old name to new name

| Today | New | Note |
| --- | --- | --- |
| `Level.define(objects)` | `Level.define({ objects, tiles })` | Layers have names in the types |
| `Level.decode`, `Level.asset` | `Level.decode`, `Level.asset` | The same. They give a `Level.Map` |
| `Level.InvalidLevel`, `Level.Format`, `Level.Grid`, `Level.Objects`, `Level.Placement` | `Level.InvalidLevel`, `Level.Format`, `Level.Grid`, `Level.Objects`, `Level.Placement` | The same |
| `Level.Definition` | `Level.Definition` | A second parameter for the layers |
| `Level.Plan`, with `spawns`, `grids`, `format` | `Level.Map`, with `objects.Coin`, `tiles.Walls` | `format` goes. The tile functions no longer need it |
| `Level.Spawn` | None | The items of a list have one type, so nobody looks at `_tag` |
| `Level.position(item)` | `Level.at2D(item)`, `Level.at3D(item)` | With the rotation |
| `Level.tileAt(plan, "Walls", point)` | `Level.tileAt(tiles.Walls, point)` | Flip flags go for every format |
| `Level.spawn`, `Level.despawn` | None | A loop over `objects.Coin`. A node that is freed frees its children, and entities get a component to find them |
| `Level.Links`, `Level.linksSchema` | None | The same component |
| `Partition.make`, `Partition.make3D`, `Partition.interest` | `Level.stream`, option `sections` and `around` | For anything else, `Spatial2D.bvh(entries, entry => entry.bounds)` |
| `Partition.Entry`, `Partition.Index` | None | A record from id to bounds |
| `Region.State`, `Region.schema`, `Region.initial` | None | The nodes of `Level.stream` are the state |
| `Region.diff`, `Region.schedule`, `Region.activate` | `Level.stream`, `Level.Sections` | |
| `Region.Chunk`, `Region.Change`, `Region.Frame`, `Region.changeSchema` | None | A `Message.authority` with the map, where one is announced |
| `Region.load`, `Region.UnknownRegion` | None | `Asset.load` in a layer. An id without a map does not compile |
| `Spatial2D.grid(entries, options)`, `Spatial2D.bvh(entries)` | `Spatial2D.grid(items, bounds, options)`, `Spatial2D.bvh(items, bounds)` | Any list |
| `Spatial3D.grid(entries, options)`, `Spatial3D.bvh(entries)` | `Spatial3D.grid(items, bounds, options)`, `Spatial3D.bvh(items, bounds)` | |
| `Spatial2D.Entry`, `Spatial3D.Entry` | None | `item => item.bounds` for a list that has this form |
| `Spatial2D.Hit`, `Spatial3D.Hit`, with `entity` | `Spatial2D.Hit`, `Spatial3D.Hit`, with `item` | `point` and `distance` stay |
| `Spatial2D.Filter`, `Spatial3D.Filter`, with `exclude` | `Spatial2D.Filter`, `Spatial3D.Filter`, with `where` | `where: other => other !== me` |
| `Spatial2D.Index`, `Spatial3D.Index` | `Spatial2D.Index`, `Spatial3D.Index` | `size`, `overlap`, `within`, `nearest` and `raycast` stay and give items |
| `Transform2D.Local`, `Transform2D.Parent`, `Transform2D.Hierarchy`, `Transform2D.matrix`, `Transform2D.fromMatrix`, `Transform2D.local`, `Transform2D.query`, `Transform2D.world`, `Transform2D.hierarchy`, `Transform2D.reparent` | The same names, from `arcadekit/ecs` | Stage 7 only |
| `Transform3D.Local`, `Transform3D.Parent`, `Transform3D.Hierarchy`, `Transform3D.matrix`, `Transform3D.fromMatrix`, `Transform3D.local`, `Transform3D.query`, `Transform3D.world`, `Transform3D.hierarchy`, `Transform3D.reparent` | The same names, from `arcadekit/ecs` | Stage 7 only |

New besides these are `Node2D.near` and `Node3D.near`.

### Costs

- **Recordings, saves and late joiners need the maps.** Today a recording carries them. A replay now gets `Maps.layer`, and an old recording needs the old maps.
- **Everything is loaded before the match.** 100 sections of 64×64 tiles are 313 KB compressed, take 57 ms to read and 3.5 MB of memory. 1,000 sections are 12.8 MB of JSON, 469 ms and 40 MB (measured). Pictures and sounds still load as they are needed, on the page.
- **Every program provides one more layer.** For the smallest game that is three lines more than a prop.
- **Checkpoints of a streamed game do not load after the change**, because its state has another form.

### The weakest points

1. **Two machines with different maps drift apart.** It is noticed: a client whose coins lie elsewhere ends with `Desync` at the first fingerprint, tick 60 (measured). But a wall that nobody touches differs in silence until somebody does. `sha256` of an asset pins a map today, and the guide would use it for multiplayer. A version of all maps in the greeting would be better, and is not in this design.
2. **It reverses "an authority announces loads".** I think that need came from maps being data. If it is a need of its own, for example because your worlds do not fit on a machine, choose A.
3. **A section does all its work in the tick it comes in.** The slowest tick was 1.7 to 2.4 ms for a few sections with four things each (measured). Hundreds of things in a section would be felt, and spreading them is up to the section.
4. **A section that comes back starts anew.** What should last has to go through `props`. This is so today, and in Godot. A player who walks along a border makes sections come and go. A second, larger distance for leaving could be added later without breaking anything.
5. **An object type that nobody places is silent.** `Level.spawn` wants a handler for each type, and a loop does not. The guide for nodes has no such check today either.
6. **`at2D` gives the pivot.** That is the corner of a rectangle in Tiled, while a body is placed by its center. `size` and `pivot` are there as before, and I have not found a rule that fits all editors.

### What happens to every caller

| Caller | Change | Stage |
| --- | --- | --- |
| `src/level/Partition.ts` | Uses the new index until it goes | 2, 6 |
| `src/navigation/mesh.ts` | Indexes the polygons themselves. `overlap` keeps the order of the list, on which its loop relies | 2 |
| `src/browser/sprites.ts` | None. `Level.Grid` stays | |
| `packages/arcadekit/package.json` | None. The paths `./level` and `./spatial` stay | |
| `src/spatial/hierarchy.ts` | `bounds` of a hierarchy still gives `{ entity, bounds }`. Pass `item => item.bounds` to the index | 2 |
| `apps/docs/src/components/examples/nearby.ts` | Indexes the points. The invented refs go | 2 |
| `guides/math.mdx` | The section about indexes, and in stage 7 the import of `Transform2D` | 2, 7 |
| `guides/level.md` | Written anew: read a map, provide it, stream it, announce one, fill an ECS world | 5, 6 |
| `guides/sprites.md` | One sentence on where a grid comes from | 5 |
| `guides/migration.md` | A section with the table above | 2 to 7 |
| `packages/arcadekit/README.md:82`, `:88`, `:108` | Lines 82 and 88 change, line 108 stays | 2, 6, 7 |
| `skills/arcadekit/references/worlds.md:9`, `:132`, `:133` | "Pass it as a prop" and `Region` go, `Node2D.near` comes in | 3, 5, 6, 7 |
| `bench/level.ts` | A game of nodes, and later the new shape | 1, 6 |
| `bench/spatial.ts` | Indexes its boxes | 2 |
| `test/fixtures/level/` (Alpine Post) | The dispatcher, `Ready` and the train that waits go. I rewrote its rules as a prototype: 80 lines in place of 151, with the same letters on the same round trip | 5, 6 |
| `test/fixtures/spatial/` (Survey) | `{ item }` in place of `{ entity }`, and in stage 7 an import | 2, 7 |
| `test/fixtures/sprites/` | None | |
| `test/level.test.ts` | Import tests get the new form. Those of `Region` give way to tests of `Level.stream`: rollback, restore, a late joiner, replay | 5, 6 |
| `test/spatial.test.ts`, `test/transforms.test.ts` | Same cases, items in place of refs. Stage 7 changes imports | 2, 7 |
| `test/level.contract.ts`, `test/spatial.contract.ts` | The lines of [refused.ts](refused.ts) | 2, 5, 6 |
| `test/level.e2e.mjs`, `test/spatial.e2e.mjs` | The first loses "queued" and "Switch in", which no longer happen. The second stays | 6 |
| `examples/`, other packages | None. Nothing there uses either module | |

### What does not change

The readers and what they accept, `Level.InvalidLevel`, assets, physics queries, `Interest`, how a tree is saved and rolled back, and the wire.

## 8. Stages

Each is a pull request with its changeset, its rows in the migration guide and its lines in `test/gone.contract.ts`. Unit tests, contracts and the type check run in all of them. The numbers after a stage are what the prototypes gave on this machine, so each stage has to measure its own.

1. **A benchmark that sees the problem.** `bench:level` runs the game of today's guide: nodes, messages and a checkpoint of the match. No API changes. *Check:* it asserts the active sections on every tick, and the match after a restore. *`bench:level`:* the old one gives p50 0.044 to 0.065 ms, p95 0.092 to 0.117 ms and 426,373 bytes. The new one starts at p50 0.13 ms, p95 4.2 ms and 912,541 bytes.
2. **An index over any list.** `Spatial2D`, `Spatial3D`, `mesh.ts`, the fixture, the example and the math guide. *Check:* `test:spatial`, the navigation tests, and a property that compares each query with a scan, ties included. *`bench:spatial`:* grid build 7.5 to 8.4 ms before and 6.2 to 8.7 after, 500 queries 2.0 to 2.5 ms before and 1.9 to 2.7 after. BVH build 25.2 to 27.5 before and 24.4 to 25.3 after, queries 1.23 to 1.43 before and 1.34 to 1.44 after. That is no slower, and the stage must show the same.
3. **`Node2D.near` and `Node3D.near`.** Also the example of `src/Node2D.ts:13`. *Check:* order, ties, boxes, freed nodes, bodies, and the same answer after a rollback. *Benchmarks:* `bench:level` and `bench:spatial` do not move. `bench:nodes` gets the turrets of section 4.
4. **`Session.add` gives its match the services around it.** *Check:* the four lines of the appendix, which fail today, for `add` and for `watch`. A patched copy of the build passes them (measured). *Benchmarks:* none move.
5. **Maps with typed objects and layers.** `Level.define`, `at2D`, `at3D`, `tileAt`, ids and layers checked at the import. `position`, `spawn`, `despawn`, `Links` and `linksSchema` go. `Region` still works, and the first half of the guide provides maps by a layer. *Check:* `test:level`, with each trap 5 to 7 as a test. *`bench:level`:* no slower than after stage 1.
6. **`Level.stream`.** `Partition` and `Region` go, with the fixture, the second half of the guide and `bench:level`. Needs 2, 4 and 5. *Check:* `test:level` with the round trip of 1,840 ticks in Node and in Chromium, a late input that changes which sections are there, a late joiner in a `Room`, and the vault of section 5. *`bench:level`:* p95 from 4.2 to about 0.2 ms, and the checkpoint from 912,541 to about 22,463 bytes.
7. **`Transform2D` and `Transform3D` in `arcadekit/ecs`.** Only imports change, and a saved world loads as before. *Check:* `transforms.test.ts`, with a checkpoint from before. *Benchmarks:* `bench:spatial` does not move. Refuse it if a change of imports is not worth it to you.

Stages 1 to 4 are worth having even if you refuse the rest.

## 9. Rejected

- **A game that holds its tick until each machine has loaded a section.** Then no machine needs all maps before the match, and loads are still no input. It changes the client, the start of a match, replays and rooms, and one slow machine stops everybody. It can come later without changing `Level.stream`.
- **Maps in the layer, loaded when a section comes in.** A tick would ask whether a load is done, and machines would disagree.
- **`near` for everything that has a position, with a filter.** A class already says what is meant, and the caller filters a sorted list better, because it can read state.
- **An index that the tree keeps for `near`.** Everybody would pay for it on each tick. For 1,000 nodes it pays off only when dozens ask, and for them there is `Spatial2D`.
- **Scene tiles.** A cell that makes a node hides who owns it, and Godot shows what follows: a collected coin comes back. An object layer says the same thing openly.
- **Bounds of the sections from the editor.** A `.world` file of Tiled and the levels of LDtk have them. It would save a table, and it is a feature of the readers.
- **`Level.each(map, { Coin, Start })` with a handler for each type.** It serves nodes and ECS worlds and forgets no type, but it is a second way to write a loop.

## Appendix: the reproductions

Problem 9 compiles today and prints `Root: Service not found: Name`:

```ts
class Name extends Context.Service<Name, string>()("Name") {}
class Root extends Node.Service<Root>()("Root", { make: Effect.map(Name, name => ({ name })) }) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.provideService(Session.add("Match", Node.simulation(Root)), Name, "cave")
}) {}
Story.run(Browser.node(Page, h => h.p("page")))
```

Problems 1, 4, 5 and 6, with the `Caves` of today's guide:

```ts
const story = yield* Story.simulate(Game)
story.tick(40)
story.submit(new Announced({ change: { tick: 30, enter: [{ id: "mine", value: map }], leave: [] } }))
story.tick()                                          // throws: Region changes must target increasing future ticks

Level.position(map.spawns[0]!)                        // the coin is turned by 90 degrees, and this has no rotation
Level.tileAt(map, "Wals", Vec2.make(20, 4))           // 0, and 1 for "Walls"
story.checkpoint().length                             // with "mine" active: 17,815 more, for a map of 8,704
```

The prototypes were throwaway code and are not part of this pull request. They ran on the public API, except `near` and the patched copy for problem 9.
