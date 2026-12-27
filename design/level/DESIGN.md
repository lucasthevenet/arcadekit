# Level and Spatial: the library owns how a map gets into a game

Status: **second version. Shape A was chosen in review, and all seven stages are built.** It covers `arcadekit/level` (`Level`, `Partition`, `Region`) and `arcadekit/spatial` (`Spatial2D`, `Spatial3D`, `Transform2D`, `Transform3D`). Both are older than nodes, and [#944](https://github.com/lucasthevenet/arcadekit/pull/944) barely touched them.

- The aim that decided it is a world too large for the machine of a player, as in an MMORPG.
- The [first version](https://github.com/lucasthevenet/arcadekit/blob/bf0218700b41cf0ba1ec1e5a49fbafb24de9c759/design/level/DESIGN.md) recommended shape B and has the games in both shapes. Section 6 says why B lost.
- The research on Godot is in [GODOT.md](GODOT.md). Section 2 sums it up.
- `node design/level/check.mjs` type checks the games of section 5 against the package. It also checks that the table of names covers every export.
- "Measured" means that I ran it, with Node 22.24. "Inferred" means that I read the code and drew the conclusion.

## In short

```ts
const Cave = Level.define({ Coin: Schema.Struct({ points: Schema.Int }) }, { tiles: ["Walls"] })

// In `make` of a node: a node for each object of a map. Forgetting a type does not compile.
yield* Level.add(map, { Coin: (item, at) => Coin.add(item.id, { at, ...item.props }) })

// A world in sections. The authority has the maps, and a game is told one when a player comes near.
const Land = Level.world("Land", Cave, { mine: { bounds, map: Level.asset(Cave, "tiled", "/land/mine.tmj") } })
yield* Land.stream("Sections", Section, { around: playerBoxes })
const Game = Node.simulation(Overworld, { emits: [Land.Wanted], accepts: [Land.Arrived] })
Room.open(Game, { name: "land", policies: [Land.load(Game)] })

yield* Spatial2D.member({ radius: 8 })                                                // in `make` of an enemy
const enemy = yield* Spatial2D.nearest(Enemy, { within: 150 })                        // an Option, without physics
const index = Spatial2D.grid(boids, boid => Bounds2.point(boid.at), { cellSize: 20 }) // for any list, no entity refs
```

- **`Level.world` takes the place of `Partition` and `Region`.** The library writes the streaming node, its two messages and the policy that loads. A game says where its players are and what a section is.
- **No machine of a player needs the maps before the match.** The authority sends a map when a section comes near.
- **For many players, show the match and do not share it.** `Room.open` has the option `shows` for that. A client then gets 13 KB per second in place of 444 KB, and no map (measured with 16 players).
- **`Spatial2D` and `Spatial3D` index any list**, and they answer "nearest enemy" for nodes that ask to be found.
- **`Transform2D` and `Transform3D` are another story.** They are components of an ECS world. Only their import path changes, to `arcadekit/ecs`.

## 1. The problems

The lines are those of b9c975b, before any stage. A **trap** is code that looks right and is wrong. **Untidy** code works and costs attention. Paths without a folder in front are in `packages/arcadekit/`, and `level.md` is `apps/docs/src/content/docs/guides/level.md`.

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
| 14 | `bench:level` measures no game | `bench/level.ts` called `Region` in a loop. It had no node, no message and no checkpoint of a match, so it could not see problems 2 to 4. Stage 1 repairs this | **Untidy** |

The three facts of the task hold. `src/physics/internal/nodes.ts:22` invents refs too, for another reason, see below. `Body2D` has no "nearest" either. `raycast` gives the first hit, `overlap` has no order by distance, and both answer as of the last tick.

### What I looked at and would leave alone

- **`entityOf` in the physics solver.** A solver serves nodes and ECS worlds and needs one kind of key. It is internal and never read back wrongly. Godot does the same with its RIDs.
- **`Body2D.raycast`, `overlap`, `point` and `area`.** They are exact, and they are the right answer for whatever has a shape.
- **`Interest` of `arcadekit/replication`.** It decides what a peer is sent, per peer. `Level.world` decides what exists, for everybody. They share a word and nothing else.
- **The readers for Tiled, LDtk and glTF**, and what they accept.

## 2. What Godot does

[GODOT.md](GODOT.md) has the details with links, the traps, and what was tried on the 4.8 binary. This is what the design starts from.

| Job | Who owns the state, and what the caller writes | What fits here |
| --- | --- | --- |
| **[TileMapLayer](GODOT.md#1-tilemaplayer-tileset-and-scene-tiles)**: tiles, and cells that stand for a scene | The layer owns the cells and frees the scenes it made. The caller paints, and asks `get_cell_tile_data(cell)` | A layer is a value one asks, not a name one looks up. Not the scene tiles: a coin that was collected comes back when the layer enters the tree again |
| **[PackedScene](GODOT.md#2-packedscene-and-threaded-loading)**: a saved tree, and loading it on a thread | The engine has a cache by path, and each instance belongs to its parent. The caller requests, polls and adds | Content is shared and loaded once, an instance is a node. Not the moment: a load ends at no particular tick |
| **[Streaming](GODOT.md#3-streaming-a-world)** | **No equivalent.** The game keeps a dictionary from chunk to node. The docs, two add-ons and four proposals all write the same loop | The loop is the job. It becomes the `stream` of a `Level.world` |
| **[Area2D and groups](GODOT.md#4-area2d-groups-and-nearest-enemy)**: who is near | The physics server has the overlaps, one step late. "Nearest" is a loop over a group | An index that nodes ask to be in, one step late as in Godot. **No equivalent** for one call that gives the nearest, nor for an index that scripts can use |
| **[Direct space state](GODOT.md#5-direct-space-state-queries)**: rays, shapes, points | The physics server. The caller asks during the physics tick | `Body2D` has it. Godot's lists have no order and stop at 32 without a word, so ours say their order and have no limit |
| **[Visibility notifiers](GODOT.md#6-visibleonscreennotifier2d-and-visibleonscreenenabler2d)**: act while on the screen | The renderer decides. On a headless server nothing is ever on the screen | Only as a warning. What exists may depend on players, never on a camera |
| **[Importers](GODOT.md#7-importers)** | The editor converts a file once. **No equivalent** for Tiled and LDtk, which are plugins, nor for a check of properties: a wrong `int` loads as 0 | Read once, outside of the game. Our schemas are ahead of it |
| **[MultiMesh and servers](GODOT.md#8-transforms-and-things-that-are-not-nodes)**: thousands of things | An array or a server object with a RID, apart from the tree | The line between nodes and an ECS world. Transforms of the two stay apart |

**Where our needs differ**

| Need | Godot | What follows |
| --- | --- | --- |
| Rollback | Nothing built in. A load or a spawn changes the tree and cannot be undone | Which sections are there has to be state of a node |
| Deterministic ticks | Physics is documented as not deterministic, and a load ends whenever it ends | Nothing in a tick may wait for a load, or ask whether one is done. A map arrives as an input |
| An authority that announces loads | A spawn happens when its packet arrives. The lobby of the docs counts replies by hand | A message arrives on one tick for everybody here. So the library can own the announcement |
| Checkpoints | Each node writes its own `save()` | Whatever a node keeps is saved, so a map is kept once and not twice |
| Effect types | Untyped metadata | Layers, object types and a missing map are errors of the compiler |

## 3. The rule

**A map gets into a game in one way: as data that the authority hands over. The library owns that way, and a section keeps its map while it is there.**

Three things follow.

1. **One owner for each thing.** The authority owns the files. The section owns its map. A node that stays owns the progress, such as which crystals are gone.
2. **A map arrives as an input.** Every machine gets it on the same tick, it is recorded, and a replay needs no file. A load may take as long as it takes, because no tick was promised for it.
3. **An entity ref names an entity.** Whatever is no entity is itself the key: a node by its class, an item of a list by the item.

## 4. The design

### `Level`

- `Level.define(objects, { tiles })` names the object types with their properties, as today, and now also the tile layers.
- **What the definition does not name is an error of the import.** That is so for object types today, and now also for layers.
- An id that cannot name a node is an error of the import, with its path. A map for an ECS world follows the same rule.
- `Level.add(map, handlers)` adds a node for each object. Every type needs a handler, or the word `"marker"` when it stands for no node. A handler gets the item and its place with the rotation. The place is flat, so a map in space is read from `item.transform`.
- `Level.tileAt(map, "Walls", point)` stays. A layer that the definition does not name does not compile.
- `Level.spawn`, `Level.despawn` and the links stay as they are, for ECS worlds.

### `Level.world`

`Level.world(name, map, sections)` describes a world. Each section has bounds, flat or with a volume, and an asset. It gives five things.

| | What it is | Where it goes |
| --- | --- | --- |
| `props` | The fields `id` and `map` | Into the `props` of the section node, next to its own |
| `stream(name, type, { around, props })` | One node for each section near a box of `around` | Into `make` |
| `Wanted` | The message that asks for sections | `emits` of the game |
| `Arrived` | The message that brings one map | `accepts` of the game |
| `load(game)` | The policy that answers `Wanted` | `policies` of the room or the session |

This is what `stream` does. Each line has a test, most of them in a real `Room` (`test/level-world.test.ts`).

- **It asks for a section when a player comes near, and adds its node on the tick the map arrives.** `sections.of(id)` is empty until then, so a game can hold players at the border.
- **It asks for at most four sections at a time.** The rest follow as maps arrive. It also keeps a tick short. Without it, p95 of `bench:level` is 4.2 ms in place of 3.0 ms (measured).
- **It asks again after ten seconds without an answer.** A policy that is at work when a server stops is not in the save, so its answer never comes. Without the second question, that section stayed missing (measured). A section that was asked for in vain comes after all others, so a few broken maps cannot keep the rest away.
- **A map that arrives for a section that nobody is near any more is dropped.** So is a second one for the same section.
- **A load that fails is logged, and the match goes on.** The stream asks again. In a policy written by hand, a failed load ends the match. With two failures in a row, the section came in on the third try (measured).
- **A map that is too large for a packet is logged, and the match goes on.** The log has the id, the size and the limit. The size is checked in the session, because only the session knows its packets. `Policy.Authority` has a new hook for it, `oversized`.
- **`props` is asked once for each section that comes in**, and its answer is saved with the node, as in `Player.each`. That is the place for progress, such as which crystals are gone. Without it, a class that needs more than `id` and `map` does not compile.

A game with two worlds gives them two names, because the name is part of the tags `Land.Wanted` and `Land.Arrived`.

### Many players

By default, every machine of a room runs the whole game. So each one gets the map of every section that any player is near. That is right for a few friends and wrong for an MMORPG. `Room.open` can show the match in place of sharing it, and `Level.world` works with that as it is. The client is told which sections are near, and fetches their maps as it fetches pictures.

| 16 players far apart, 48 sections of 64×64 tiles active | Everybody runs the game | Everybody is shown a view |
| --- | --- | --- |
| What one client receives | 444 KB per second | 13 KB per second |
| What it receives in the first second | 823 KB | 13 KB |
| One tick of the server, p50 / p95 | 0.53 / 8.7 ms | 0.67 / 8.2 ms |

Measured with a prototype. All players walk all the time, so sections come and go all the time. The bytes are from one player's link. The times are medians of 5 rounds, and the ranges at p95 overlap, so the view saves traffic and no time on the server.

Three limits remain, and this design does not lift them.

- **One room is one process.** A world with thousands of players needs many rooms and a way to walk from one into the next. That is a design of its own.
- **A large section stalls the server.** With sections of 256×256 tiles, the slowest 5% of ticks take 63 ms or more, and with 512×512 tiles about 255 ms (measured, 4 players, the second in one run). A tick at 60 per second has 16.7 ms. The map is checked, written and hashed on the tick it arrives. Sections of 64×64 fit.
- **In a shared room, a map has at most 139,264 characters.** A packet keeps that much free for the authority, whatever the players send in the same tick. What does not fit waits for the next tick, so several maps are spread. A map of 128×128 tiles fits, and one of 256×256 tiles, about 143 KB, does not. The prototype let it through when the players sent little, and then a player could have ended the match by sending more. A game on one machine and a room that shows a view have no limit.

### `Spatial2D` and `Spatial3D`

**For a list**, `grid(items, bounds, { cellSize })` and `bvh(items, bounds)` take the items and a function that gives the box of one. Queries give back the items. Equal distances are ordered by the list, where it was the index of the entity. `exclude` becomes `where`, which gets the item. For entities, put the ref or the live entity into the item, so nothing is lost.

**For nodes**, `member({ radius })` in `make` lets a node be found. `nearest(Enemy, { within })` gives the nearest member of a class, from where the asker is now. It is never the asker, nor a node that carries it, so the gun of a tank finds another tank.

- It answers as of the last tick, as `Body2D.raycast` does. So the order in which nodes run does not matter. A node that is new in this tick is found in the next one, and a node that was freed in this tick is not found.
- The answer follows from the last commit. The tree keeps what it saved of each node, and a rollback brings that back. So nothing of it is in a checkpoint.
- **It costs nothing on a tick in which nobody asks.** The first question of a tick collects the members. The first 100 questions about a class read its list, and then a BVH takes over. With 1,000 members and 20 questions, making the BVH takes 1.24 ms, and reading the list 0.14 ms (measured, alone). The answers are the same.
- **A class cannot ask for itself without a type.** TypeScript refuses a class whose own type follows from a question about it, as it does with `Node.all`. The question then stands beside the class, with a type. The math guide shows it.

### `Transform2D` and `Transform3D`

They do not belong in this story. They are components and a relation of an ECS world, and nodes have `Node2D.place` and `Node2D.pose`. The names, the functions and the saved form stay. They are in `arcadekit/ecs` now, so `arcadekit/spatial` says what it is for, and it no longer needs the ECS. That is a stage of its own at the end.

### `Session.add` and `Session.watch`

They hand the services around them to the match, as their types already say. This repairs problem 9. Shape A does not need it, and it is a mistake of the library all the same.

### What changed since the sketch you chose

- **`Land.load` is `Land.load(LandGame)`.** A policy carries the name of its game, so it cannot be made without one.
- **`Level.world` has a name**, so that a game can have two.
- **`Land.section` is `Land.props`**, the fields and not a codec. A section can then have props of its own.
- **`stream` takes `props`**, or a crystal that was picked would come back with its section.
- **The limit of four, the second question and the log of a failed load** are new. The prototype showed that a match ends or loses a section without them.
- **`Level.define` takes the tile layers**, which solves problem 6. The sketch left it.

## 5. The games

They pass the type checker as they stand here. I ran the protocol of game 2 in rooms, with the prototype and a smaller section. The rest of the games is only type checked.

**1. A small tiled level**

<!-- check: cave -->
```ts
import { Effect, Schema } from "effect"
import { Input, Node, Node2D, Player, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Level } from "arcadekit/level"

const Cave = Level.define({ Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) }, { tiles: ["Walls"] })
const Pad = Input.actions("Pad", { Walk: Input.vector() })

class Run extends Node.Contract<Run, { readonly free: (at: Node2D.At) => boolean }>()("Run") {}
class Coin extends Node.Service<Coin>()("Coin", {
  make: ({ at, points }: { readonly at: Node2D.At; readonly points: number }) => Effect.as(Node2D.place(at), { points })
}) {}
class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 100, y: 100 })
    yield* Node.process(Effect.gen(function*() {
      const { Walk } = yield* Input.read(Pad), now = yield* place.get
      const to = { ...now, x: now.x + Walk.x * 3, y: now.y + Walk.y * 3 }
      if ((yield* Run).free(to)) yield* place.set(to)
    }))
  })
}) {}
const CaveRun = Node.implement(Run, {
  props: Schema.Struct({ map: Cave.schema }),
  make: Effect.fn(function*({ map }) {
    yield* Level.add(map, {
      Coin: (item, at) => Coin.add(item.id, { at, points: item.props.points }),
      Start: "marker"
    })
    yield* Player.each("Heroes", Hero)
    return { free: (at: Node2D.At) => Level.tileAt(map, "Walls", at) === 0 }
  })
})
const CaveGame = Node.simulation(CaveRun, { input: [Pad] })
const play = Effect.gen(function*() {
  const map = yield* Asset.acquire(Level.asset(Cave, "tiled", "/levels/cave.tmj"))
  return yield* Session.run(CaveGame, { props: { map } })
})
```

The map is a prop, so a recording has it. In a room, props travel in the greeting, which holds 65,536 characters (problem 3). For a larger map, use a `Level.world` with one section.

**2. A streamed multiplayer world**

<!-- check: land -->
```ts
import { Effect, Option, Schema } from "effect"
import { Input, Node, Node2D, Player } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Level } from "arcadekit/level"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Room } from "arcadekit/server"

const Ground = Level.define({ Crystal: Schema.Struct({ worth: Schema.Int }) }, { tiles: ["Grass"] })
const places = {
  mine: { bounds: Bounds2.make(Vec2.zero, Vec2.make(1024, 1024)), map: Level.asset(Ground, "tiled", "/land/mine.tmj") },
  lake: { bounds: Bounds2.make(Vec2.make(1024, 0), Vec2.make(2048, 1024)), map: Level.asset(Ground, "tiled", "/land/lake.tmj") }
}
const Land = Level.world("Land", Ground, places)
const Pad = Input.actions("Pad", { Walk: Input.vector() })
const sight = ({ x, y }: Node2D.Pose) => Bounds2.fromCenter(Vec2.make(x, y), Vec2.make(2048, 2048))

class World extends Node.Contract<World, { readonly pick: (name: string) => Effect.Effect<void> }>()("World") {}
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 100, y: 100 })
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Walk }) =>
      place.update(now => ({ ...now, x: now.x + Walk.x * 4, y: now.y + Walk.y * 4 }))))
    return { place: place.get }
  })
}) {}
class Crystal extends Node.Service<Crystal>()("Crystal", {
  make: Effect.fn(function*({ at, name }: { readonly at: Node2D.At; readonly name: string }) {
    yield* Node2D.place(at)
    return { pick: Effect.andThen(Effect.flatMap(World, world => world.pick(name)), Node.free) }
  })
}) {}
class Section extends Node.Service<Section>()("Section", {
  props: Schema.Struct({ ...Land.props, picked: Schema.Array(Schema.String) }),
  make: Effect.fn(function*({ id, map, picked }) {
    yield* Node2D.place(places[id].bounds.min)
    yield* Level.add(map, {
      Crystal: (item, at) => {
        const name = `${id}/${item.id}`
        return picked.includes(name) ? Effect.void : Crystal.add(item.id, { at, name })
      }
    })
    return { id }
  })
}) {}
const Overworld = Node.implement(World, {
  make: Effect.gen(function*() {
    const walkers = yield* Player.each("Walkers", Walker), picked = yield* Node.state<readonly string[]>([])
    const sections = yield* Land.stream("Sections", Section, {
      around: Effect.flatMap(walkers.all, all => Effect.forEach(all, walker => Effect.map(walker.place, sight))),
      props: () => Effect.map(picked.get, picked => ({ picked }))
    })
    return {
      pick: (name: string) => picked.update(all => [...all, name]),
      walkers, isThere: (id: keyof typeof places) => Effect.map(sections.of(id), Option.isSome)
    }
  })
})
const LandGame = Node.simulation(Overworld, { input: [Pad], players: 16, emits: [Land.Wanted], accepts: [Land.Arrived] })

const serve = Room.open(LandGame, { name: "land", policies: [Land.load(LandGame)] }).pipe(Effect.provide(Asset.layer()))
```

The same world for many players. The game does not change. The room shows a view of it, and the page draws from that.

<!-- check: land -->
```ts
import { Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"

// What a player is told: where they are, and which sections to draw. No map and no other player's secrets.
const Id = Schema.Literals(["mine", "lake"])
const LandView = Replica.define({
  name: "Land", version: 1,
  shared: Schema.Null, owner: Schema.Struct({ x: Schema.Finite, y: Schema.Finite, sections: Schema.Array(Id) })
})
const shown = LandView.project(LandGame, {
  shared: () => null,
  owner: ({ read }, { member }) => read(({ walkers }) => Effect.flatMap(walkers.of(member), Option.match({
    onNone: () => Effect.succeed({ x: 0, y: 0, sections: [] }),
    onSome: walker => Effect.map(walker.place, at => ({
      x: at.x, y: at.y, sections: Id.literals.filter(id => Bounds2.intersects(places[id].bounds, sight(at)))
    }))
  })))
})
const serveMany = Room.open(LandGame, { name: "land", shows: shown, policies: [Land.load(LandGame)] })
  .pipe(Effect.provide(Asset.layer()))

// The page fetches a map as it fetches a picture, when its section is near.
class Floor extends Node.Service<Floor>()("Floor", {
  make: Effect.fn(function*(section: Node.Reading<typeof Id.Type>) {
    return { map: yield* Node.load(places[yield* section].map) }
  })
}) {}
class Client extends Node.Service<Client>()("Client", {
  make: Effect.gen(function*() {
    const land = yield* Session.watch("Land", LandView, { at: Session.room("land") })
    yield* Node.each("Floors", Floor, Effect.map(land.views, ([seen]) => seen?.owner?.sections ?? []), id => id)
    return { floors: Node.all(Floor) }
  })
}) {}
const ClientView = Browser.node(Client, Effect.fn(function*(h, { floors }) {
  const maps = yield* Effect.forEach(yield* floors, floor => floor.map)
  return h.p(`${maps.filter(map => map !== undefined).length} of ${maps.length} maps are here`)
}))
```

**3. "Nearest enemy" without physics**

<!-- check: turret -->
```ts
import { Effect, Option } from "effect"
import { Node, Node2D } from "arcadekit"
import { Bounds2, Scalar, Vec2 } from "arcadekit/math"
import { Spatial2D } from "arcadekit/spatial"

class Enemy extends Node.Service<Enemy>()("Enemy", {
  make: Effect.fn(function*({ at }: { readonly at: Node2D.At }) {
    const place = yield* Node2D.place(at), health = yield* Node.state(3)
    yield* Spatial2D.member({ radius: 8 })
    yield* Node.process(place.update(now => ({ ...now, x: now.x - 1 })))
    return { health: health.get, hit: health.update(points => points - 1) }
  })
}) {}
class Turret extends Node.Service<Turret>()("Turret", {
  make: Effect.fn(function*({ at }: { readonly at: Node2D.At }) {
    const place = yield* Node2D.place(at)
    yield* Node.every("500 millis", Effect.gen(function*() {
      const target = yield* Spatial2D.nearest(Enemy, { within: 150 })
      if (Option.isNone(target)) return
      const { part, pose } = target.value
      yield* place.update(now => ({ ...now, angle: Scalar.atan2(pose.y - now.y, pose.x - now.x) }))
      yield* part.hit
    }))
  })
}) {}

// Things that are no nodes: one index over whatever list the game has.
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

**4. A level that fills an ECS world**, as today

<!-- check: hoard -->
```ts
import { Effect, Schema } from "effect"
import { Node } from "arcadekit"
import { Component, Prefab, Resource, World } from "arcadekit/ecs"
import { Level } from "arcadekit/level"
import { Vec3 } from "arcadekit/math"

const Hoard = Level.define({ Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) })
const Position = Component.value("Position", Vec3.schema), Points = Component.value("Points", Schema.Int)
const Loot = Prefab.make("Loot", { position: Position, points: Points })
const Links = Resource.make("Links", Level.linksSchema, () => [])
const Riches = World.define({ components: [Position, Points], resources: [Links] })

class Treasury extends Node.Service<Treasury>()("Treasury", {
  props: Schema.Struct({ map: Hoard.schema }),
  make: Effect.fn(function*({ map }) {
    const riches = yield* World.add("Riches", Riches, world => {
      world.setResource(Links, Level.spawn(map, {
        Coin: item => world.spawn(Loot, { position: Level.position(item), points: item.props.points }),
        Start: () => undefined
      }))
    })
    return {
      riches: riches.view,
      empty: riches.change(world => {
        Level.despawn(world, world.resource(Links))
        world.setResource(Links, [])
      })
    }
  })
}) {}
const TreasuryGame = Node.simulation(Treasury)
```

**These do not compile**, and [refused.ts](refused.ts) holds each one to it:

- A layer, an object type or a property that the definition does not have, and `Level.add` without a handler for a type.
- Writing into a map, a format that no reader has, and a section with a map of another definition.
- `stream` without the `props` that a section needs, or with flat boxes around sections that have a volume, and `of` with an id that the world does not have.
- A game that streams and does not list `Wanted`, and `load` for a game that does not stream.
- A box of the wrong dimension in an index, a `where` for another kind of item, and `Spatial2D.nearest` outside of a node.

### What the compiler printed

```
$ node design/level/check.mjs
games: tsc passes on cave.ts, land.ts, turret.ts, hoard.ts
refused.ts: 15 mistakes, and tsc reports each one
names: 66 old and 37 new ones in the table, for 57 exports of the build
```

## 6. The shapes that lost

**B: a map is content.** Every machine loads all maps before the match, and a game keeps only the ids of its sections. **C: only take away.** `Partition` and `Region` go, and the guide shows the loop.

| | Today | **A: the library owns the protocol** | B: content |
| --- | --- | --- | --- |
| A machine needs all maps before the match | No | **No** | Yes |
| A recording plays without the maps | Yes | **Yes** | No |
| A secret or generated map | Built in | **Built in** | About 30 lines in each game |
| Machines with different maps | Cannot happen | **Cannot happen** | `Desync` |
| Checkpoint of the streamed world | 912,092 bytes | **369,665** | 22,463 |
| One tick of the authority, p50 / p95 | 0.17 / 4.2 ms | **0.09 / 3.5 ms** | 0.04 / 0.18 ms |
| A section comes in | after a round trip | **after a round trip** | on the tick a player is near |
| Largest map | one packet | **a quarter of a packet** | what a machine can hold |

Bytes and times are measured on the world of `bench/level.ts`: 10,000 sections of 64×64 tiles, four players, 600 ticks. They are medians of 5 runs. B was measured the same way for the first version.

B is faster and smaller in every row about cost. It asks each machine to hold the whole world, and a world as large as an MMORPG does not fit. C has the same condition.

## 7. What it costs

### Old name to new name

| Today | New | Note |
| --- | --- | --- |
| `Level.define(objects)` | `Level.define(objects, { tiles })` | A map with tiles has to name its layers |
| `Level.decode`, `Level.asset` | `Level.decode`, `Level.asset` | The same |
| `Level.InvalidLevel`, `Level.Format`, `Level.Grid`, `Level.Objects`, `Level.Placement`, `Level.Spawn` | `Level.InvalidLevel`, `Level.Format`, `Level.Grid`, `Level.Objects`, `Level.Placement`, `Level.Spawn` | The same |
| `Level.Plan`, `Level.Definition` | `Level.Plan`, `Level.Definition` | A second parameter for the layers |
| `Level.position(item)` | `Level.position(item)` | The same. A node gets its place from `Level.add`, with the rotation |
| `Level.tileAt(plan, "Walls", point)` | `Level.tileAt(map, "Walls", point)` | The name of the layer is checked |
| `Level.spawn`, `Level.despawn`, `Level.Links`, `Level.linksSchema` | `Level.spawn`, `Level.despawn`, `Level.Links`, `Level.linksSchema` | The same. For nodes there is `Level.add` |
| `Partition.make`, `Partition.make3D`, `Partition.Entry`, `Partition.Index` | `Level.world`, `Level.World` | A record from id to bounds and map |
| `Partition.interest` | `Level.world`, option `around` of its `stream` | For anything else, `Spatial2D.bvh(entries, entry => entry.bounds)` |
| `Region.State`, `Region.schema`, `Region.initial` | `Level.Sections` | The nodes are the state |
| `Region.diff`, `Region.schedule`, `Region.activate` | `Level.world`, its `stream` | Nobody names a tick any more |
| `Region.Chunk`, `Region.Change`, `Region.Frame`, `Region.changeSchema` | `Level.world`, its `Arrived` | One message for one map |
| `Region.load`, `Region.UnknownRegion` | `Level.world`, its `load` | An id that the world does not have does not compile |
| `Spatial2D.grid(entries, options)`, `Spatial2D.bvh(entries)` | `Spatial2D.grid(items, bounds, options)`, `Spatial2D.bvh(items, bounds)` | Any list |
| `Spatial3D.grid(entries, options)`, `Spatial3D.bvh(entries)` | `Spatial3D.grid(items, bounds, options)`, `Spatial3D.bvh(items, bounds)` | |
| `Spatial2D.Entry`, `Spatial3D.Entry` | None | `item => item.bounds` for a list that has this form |
| `Spatial2D.Hit`, `Spatial3D.Hit`, with `entity` | `Spatial2D.Hit`, `Spatial3D.Hit`, with `item` | `point` and `distance` stay |
| `Spatial2D.Filter`, `Spatial3D.Filter`, with `exclude` | `Spatial2D.Filter`, `Spatial3D.Filter`, with `where` | `where: other => other !== me` |
| `Spatial2D.Index`, `Spatial3D.Index` | `Spatial2D.Index`, `Spatial3D.Index` | `size`, `overlap`, `within`, `nearest` and `raycast` stay and give items |
| `Transform2D.Local`, `Transform2D.Parent`, `Transform2D.Hierarchy`, `Transform2D.matrix`, `Transform2D.fromMatrix`, `Transform2D.local`, `Transform2D.query`, `Transform2D.world`, `Transform2D.hierarchy`, `Transform2D.reparent` | The same names, from `arcadekit/ecs` | Stage 7 only |
| `Transform3D.Local`, `Transform3D.Parent`, `Transform3D.Hierarchy`, `Transform3D.matrix`, `Transform3D.fromMatrix`, `Transform3D.local`, `Transform3D.query`, `Transform3D.world`, `Transform3D.hierarchy`, `Transform3D.reparent` | The same names, from `arcadekit/ecs` | Stage 7 only |
| None | `Level.add` | |
| None | `Spatial2D.member`, `Spatial2D.nearest`, `Spatial2D.Near`, `Spatial3D.member`, `Spatial3D.nearest`, `Spatial3D.Near` | |

### Costs

- **A map is in the game while its section is there**, so it is in checkpoints and in recordings. Problem 4 is halved and not gone.
- **A section comes in after a round trip.** Each map causes one rollback on a client that runs the game. A client with a view has none.
- **Checkpoints and recordings of a streamed game do not load after the change**, because its state and its messages have another form.
- **A map with tile layers does not load until its definition names them.** The error says which one is missing.

### The weakest points

1. **A map that is too large for a shared room never comes in.** It no longer ends the match, and the log of the server says why. The players still stand at the border of a section that stays closed, and the server loads the map again every ten seconds. A larger limit would need maps in several packets, which is a change of the wire.
2. **A large map stalls the tick it arrives on.** I tried to write the tiles as one string. The p95 with 512×512 tiles went from 254 to 165 ms, and the save from 6.1 to 16.4 MB (one run each). That is not enough to justify it.
3. **Policies run one at a time.** The four maps of one question load together, but a question waits for the one before it. One slow file delays the next sections. This is a rule of `Policy` and not of this design.
4. **A section that comes back starts anew.** What should last has to go through `props`. This is so today, and in Godot. A player who walks along a border makes sections come and go, and each time the map is sent again. A second, larger distance for leaving could be added later without breaking anything.
5. **The table of sections is in the bundle of a client that runs the game**, with the address of each map. An address that players must not know belongs into a game that is shown and not shared.
6. **Everybody in the index pays for it on each tick**, also when nobody asks.

### What happens to every caller

| Caller | Change | Stage |
| --- | --- | --- |
| `src/level/Partition.ts` | Uses the new index until it goes | 2, 6 |
| `src/internal/kernel/session.ts`, `src/server/authority.ts`, `src/Policy.ts` | The authority spreads what it says over ticks, and a policy hears of an answer that is too large | 6 |
| `src/navigation/mesh.ts` | Indexes the polygons themselves. `overlap` keeps the order of the list, on which its loop relies | 2 |
| `src/browser/sprites.ts` | None. `Level.Grid` stays | |
| `packages/arcadekit/package.json` | None. The paths `./level` and `./spatial` stay | |
| `src/spatial/hierarchy.ts` | `bounds` of a hierarchy still gives `{ entity, bounds }`. Pass `item => item.bounds` to the index | 2 |
| `apps/docs/src/components/examples/nearby.ts` | Indexes the points. The invented refs go | 2 |
| `guides/math.mdx` | The section about indexes, and in stage 7 the import of `Transform2D` | 2, 7 |
| `guides/level.md` | `Level.add` in place of the loop, then `Level.world` in place of `Partition` and `Region`, with a part about many players. The part about ECS worlds stays | 5, 6 |
| `guides/sprites.md` | None | |
| `guides/migration.md` | A section with the table above | 2 to 7 |
| `packages/arcadekit/README.md:82`, `:88`, `:108` | Lines 82 and 88 change, line 108 stays | 2, 6, 7 |
| `skills/arcadekit/references/worlds.md:9`, `:132`, `:133` | "Pass it as a prop" stays, `Region` goes, `Spatial2D.nearest` comes in | 3, 5, 6, 7 |
| `bench/level.ts` | A game of nodes, which is done, and later the new shape | 1, 6 |
| `bench/spatial.ts` | Indexes its boxes, and gets members | 2, 3 |
| `test/fixtures/level/` (Alpine Post) | The dispatcher, `Ready` and the streaming node go. The train still waits at a border | 5, 6 |
| `test/fixtures/spatial/` (Survey) | `{ item }` in place of `{ entity }`, and in stage 7 an import | 2, 7 |
| `test/fixtures/sprites/` | None | |
| `test/level.test.ts` | Import tests get layers. Those of `Region` give way to `test/level-world.test.ts` | 5, 6 |
| `test/spatial.test.ts`, `test/transforms.test.ts` | Same cases, items in place of refs. Stage 7 changes imports | 2, 7 |
| `test/level.contract.ts`, `test/spatial.contract.ts` | The lines of [refused.ts](refused.ts) | 2, 3, 5, 6 |
| `test/level.e2e.mjs`, `test/spatial.e2e.mjs` | The first loses "queued" and "Switch in", because no tick is named. The second stays | 6 |
| `examples/`, other packages | None. Nothing there uses either module | |

### What does not change

The readers and what they accept, `Level.InvalidLevel`, assets, physics queries, `Interest`, how a tree is saved and rolled back, and the wire. Policies get `oversized`, and nothing they have changes.

## 8. Stages

Each stage after the first is a pull request with its changeset, its rows in the migration guide and its lines in `test/gone.contract.ts`. Unit tests, contracts and the type check run in all of them.

1. **A benchmark that sees the problem. Built, in this pull request.** `bench:level` runs the game of today's guide: nodes, messages and a checkpoint of the match. No API changes. *Check:* it asserts the active sections and their trees on every timed tick, and that a match restored from the checkpoint ends in the same bytes. I broke the game in four ways, and each one failed the run. *`bench:level`:* see the table below.
2. **An index over any list. Built, in this pull request.** `Spatial2D`, `Spatial3D`, `mesh.ts`, `Partition.ts`, the fixture, the example and the math guide. *Check:* `test:spatial`, the navigation tests, and a test that compares each query with a scan of the list, with many ties and with a filter. I broke the index in six ways, and each one failed a test. *`bench:spatial`:* builds are faster, and a query of the BVH takes 0.1 µs more, see the table below.
3. **`member` and `nearest`. Built, in this pull request.** `src/internal/node/near.ts` is new, and the tree did not change. *Check:* order, ties, modes, bodies, new and freed nodes, and two histories that go on from one commit. A crowd of 260 nodes compares each answer with a plain reading of the tick before, and gives the same bytes after each rollback and from each checkpoint. I broke it in nine ways, and each one failed a test. *`bench:spatial`:* plays a game with 100, 300 and 1,000 members, see the table below. *`bench:level`:* did not move.
4. **`Session.add` gives its match the services around it. Built, in this pull request.** `Session.watch` does it too, at home and in a room. No name changes, so there is no row in the migration guide. A match in a room had the seat, the player and the nodes of its page in reach, and it no longer has. *Check:* a service, a nearer one, a view, a solver for one match, and a match that keeps its own time and chance. I broke it in six ways, and each one failed a test. *Benchmarks:* neither of them opens a page, so none move (inferred).
5. **`Level.add`, and layers and ids checked at the import. Built, in this pull request.** `Region` still works. The tree and the import share one rule for names, in `src/internal/node/name.ts`. Alpine Post adds its things from a handler, so it keeps its loop until stage 6. *Check:* `test:level`, with each trap 5 to 7 as a test. I broke it in eleven ways, and each one failed a test. *`bench:level`:* uses `Level.add` and did not move, see the table below.
6. **`Level.world`. Built, in this pull request.** `Partition` and `Region` are gone, with the fixture, the second half of the guide and `bench:level`. The session spreads what an authority says over several ticks when a packet cannot hold it. *Check:* `test:level` with its round trip in Node and in Chromium. In a real `Room`: a late joiner, a section left before its map arrives, a load that fails twice, a map that is too large, a server that stops between question and answer, and a room that shows a view. I broke it in 19 ways, and each one fails a test. *`bench:level`:* p95 from 4.2 to 3.0 ms, and the checkpoint from 912,092 to 369,618 bytes, see the table below.
7. **`Transform2D` and `Transform3D` in `arcadekit/ecs`. Built, in this pull request.** Only imports change, and a saved world loads as before. *Check:* `transforms.test.ts` loads a checkpoint that the build before this stage wrote. It gives the same places and goes on to the same bytes. I broke the saved form in two ways, and each one failed that test. *Benchmarks:* `bench:spatial` did not move. In 5 runs of each in turn, all ranges overlap.

| `bench:level`, 5 runs of each in turn | p50 | p95 | p99 | Checkpoint |
| --- | --- | --- | --- | --- |
| Before stage 1, `Region` in a loop | 0.050 ms (0.044 to 0.059) | 0.107 ms (0.081 to 0.158) | 0.184 ms (0.135 to 0.313) | 426,373 bytes |
| After stage 1, the game | 0.165 ms (0.157 to 0.187) | 4.208 ms (4.103 to 4.848) | 6.664 ms (6.378 to 8.252) | 912,092 bytes |
| Before stage 5, the same day | 0.149 ms (0.140 to 0.155) | 4.087 ms (4.061 to 4.126) | 5.803 ms (5.449 to 6.100) | 912,092 bytes |
| After stage 5 | 0.149 ms (0.147 to 0.153) | 4.081 ms (4.039 to 4.140) | 5.773 ms (5.762 to 6.134) | 912,092 bytes |
| Before stage 6, 7 runs | 0.151 ms (0.142 to 0.160) | 4.174 ms (4.040 to 4.244) | 5.568 ms (5.518 to 6.332) | 912,092 bytes |
| After stage 6, 7 runs | 0.078 ms (0.075 to 0.084) | 2.962 ms (2.901 to 3.301) | 4.631 ms (4.199 to 5.416) | 369,618 bytes |

Stage 1 made nothing slower. The new benchmark includes the message with the maps, the nodes and the state of a match, which the old one left out. The checkpoint doubles because each map is in it twice (problem 4). A tick at p95 is one on which maps are announced. A profile of the same game has 57% of the run in the schema parser of Effect, which reads and writes the maps.

Stage 6 does not make a map cheaper. Its p95 is lower because at most four maps come in one tick, where up to seven did. The same 539 maps then take 170 ticks in place of 143. Without the limit of four, p95 is 4.223 ms (4.138 to 4.325), as before the stage. So a player who uncovers many sections at once waits a few ticks longer for the last one. The checkpoint is smaller because a map is in it once.

| `bench:spatial`, 7 runs of each in turn, 10,000 boxes | Grid build | Grid, 500 queries | BVH build | BVH, 500 queries |
| --- | --- | --- | --- | --- |
| Before stage 2 | 7.87 ms (7.38 to 8.21) | 1.96 ms (1.89 to 2.18) | 25.6 ms (24.6 to 26.3) | 1.27 ms (1.22 to 1.41) |
| After stage 2 | 6.61 ms (5.91 to 7.44) | 2.14 ms (1.84 to 2.42) | 23.3 ms (22.9 to 24.1) | 1.36 ms (1.24 to 1.53) |

The ranges of the queries overlap. So I also timed both versions in one process, 600 rounds each. The grid is the same, at 1.38 and 1.40 ms. The BVH goes from 0.78 to 0.83 ms for 500 queries, which is 0.1 µs for each. That is the step from a place in the list to its item. Two other ways to write it were no faster.

| `bench:spatial`, a whole tick, 5 runs | Nobody asks | 20 turrets ask | Every member asks |
| --- | --- | --- | --- |
| 100 members | 0.14 ms (0.14 to 0.15) | 0.20 ms (0.20 to 0.23) | 0.36 ms (0.36 to 0.37) |
| 300 members | 0.36 ms (0.34 to 0.37) | 0.50 ms (0.49 to 0.82) | 1.59 ms (1.58 to 1.62) |
| 1,000 members | 1.06 ms (1.02 to 2.27) | 1.43 ms (1.39 to 1.59) | 6.74 ms (6.25 to 10.59) |

The highest number of 1,000 members, and that of 300, are from one run. When 1,000 members ask, making the BVH takes the most time.

## 9. Rejected

- **Everything that needs all maps on every machine**, for the reason in section 6. A game with a small world can still put its maps into a layer today, and `Level.add` works with them.
- **A tick on which a section becomes active**, as in `Region.schedule`. It does not save a client a rollback (problem 12), and a load that is slower than planned ends the match (problem 1).
- **Options for the limit of four and the ten seconds.** Nobody has asked for other numbers, and options can come later.
- **Asking for every section in sight at once.** It is faster when it works: 80 small sections were there after 2 ticks, and with the limit after 45 (measured). It also makes the slowest ticks longer.
- **Tiles written as one string.** See the second of the weakest points.
- **`nearest` that goes through all nodes for each question.** It needs no `member`. With 1,000 enemies that all ask, a tick took 48.8 ms, and 5.6 ms with an index (measured).
- **Scene tiles.** A cell that makes a node hides who owns it, and Godot shows what follows: a collected coin comes back. An object layer says the same thing openly.
- **Bounds of the sections from the editor.** A `.world` file of Tiled and the levels of LDtk have them. It would save a table, and it is a feature of the readers.

## Appendix: the reproductions

Problem 9 compiled before stage 4 and printed `Root: Service not found: Name`. It runs now:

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

The prototypes were throwaway code and are not part of this pull request. They ran on the public API, except the patched copy for problem 9.
