---
title: "Land with hills"
topics: [land]
---

`arcadekit/land` holds the ground of a world as heights on a square grid. You calculate it or load it from an image. Bodies stand on it, Three.js draws it, and you can ask how high it is at a place.

This is a valley with a ball that rolls down its hills.

```ts
import { Effect } from "effect"
import * as T from "three"
import { Node, Node3D, Session } from "arcadekit"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Draw3D } from "@arcadekit/three"

const rolling: Noise.Pattern = { size: 90, octaves: 4 }
const hills = Land.make({ width: 512, depth: 512, height: (x, z) => 14 * Noise.simplex(7, rolling, x, z) })

class Ball extends Node.Service<Ball>()("Ball", {
  make: () => Body3D.make(Body.dynamic({ shape: Shape.sphere(0.5) }), { x: 0, y: 20, z: 0 })
}) {}
class Valley extends Node.Service<Valley>()("Valley", {
  make: Effect.fn(function*() {
    const land = yield* Land.add("Hills", hills, { friction: 0.8 })
    yield* Ball.add("Ball")
    return { land: land.now }
  })
}) {}
const Game = Node.simulation(Valley)

const grass = new T.MeshStandardMaterial({ color: 0x6f9a4d })
class ValleyView extends Node.Service<ValleyView>()("ValleyView", {
  make: (valley: Node.Observed<typeof Valley>) => Draw3D.Land.add("Hills", { land: valley.land, material: grass })
}) {}
class BallView extends Node.Service<BallView>()("BallView", {
  make: (_: Node.Observed<typeof Ball>) => Draw3D.Sphere.add("Ball", { lit: true })
}) {}
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fn(function*() {
    yield* Node3D.place({ x: 0, y: 30, z: 50 })
    yield* Draw3D.Camera.add("Camera", { lookAt: [0, 0, 0] })
  })
}) {}

export class Page extends Node.Service<Page>()("Page", {
  make: Effect.fn(function*() {
    const match = yield* Session.add("Match", Game)
    yield* Draw3D.DirectionalLight.add("Sun", { from: [2, 3, 1], intensity: 3 })
    yield* Node.follow(Valley, ValleyView, { in: match })
    yield* Node.follow(Ball, BallView, { in: match })
    yield* Eye.add("Eye")
  })
}) {}
```

A match can [dig in its land](#dig-during-a-match), for example for a crater. Blocks to dig caves in are not there yet.

## Put things on it

A land is a value. `Land.placeAt` works in a node, on a page, on a server and in a script, also without physics.

```ts
import { Effect, Random } from "effect"
import { Node, Node3D } from "arcadekit"
import { Land } from "arcadekit/land"
import { Noise, type Vec3 } from "arcadekit/math"

const rolling: Noise.Pattern = { size: 90, octaves: 4 }
const hills = Land.make({ width: 512, depth: 512, height: (x, z) => 14 * Noise.simplex(7, rolling, x, z) })

class Tree extends Node.Service<Tree>()("Tree", {
  make: Effect.fn(function*(at: Vec3.Vec3) {
    yield* Node3D.place(at)
    return { at }
  })
}) {}

class Forest extends Node.Service<Forest>()("Forest", {
  make: Effect.gen(function*() {
    const trees = yield* Node.group("Trees", Tree)
    for (let i = 0; i < 200; i++) {
      const x = yield* Random.nextBetween(hills.min.x, hills.max.x), z = yield* Random.nextBetween(hills.min.z, hills.max.z)
      const place = Land.placeAt(hills, x, z)
      // No tree on a steep place.
      if (place._tag === "Ground" && place.slope < 0.5) yield* trees.spawn({ x, y: place.height, z })
    }
    return { trees: trees.all }
  })
}) {}
```

## Calculate it

`width` and `depth` are how long the land is along x and along z. `at` is its middle, which is the origin without it. `cell` is the side of a cell and 1 by default. `height` is asked once for each corner of the cells, in the coordinates of the world. When it returns `undefined`, there is a hole.

- `width` and `depth` are whole numbers of cells, up to 4096.
- Use `arcadekit/math` in `height`, such as `Noise.simplex` or `Scalar.sin`. Browsers round `Math.sin` differently, so two players would get different ground.
- Heights, and the place of the land, are kept to 1/16384 of a cell. With cells of 1 metre, that is less than a tenth of a millimetre.

2048 by 2048 cells with four octaves of noise took about 1.2 seconds in Node. Call `Land.make` at the top of a module or before the match, and not in a tick.

## Load an image

Programs for landscapes write a heightmap as a grey PNG with 16 bits a pixel. `Land.image` loads one with the [asset store](/guides/assets/).

```ts
import { Effect } from "effect"
import { Asset } from "arcadekit/assets"
import { Land } from "arcadekit/land"

const valley = Land.image("/valley.png", { heights: [-20, 140], cell: 2 })

const middle = Effect.gen(function*() {
  const land = yield* Asset.acquire(valley)
  return Land.placeAt(land, 0, 0)
}).pipe(Effect.scoped, Effect.provide(Asset.layer()))
```

- `heights` has the height of black and that of white.
- A pixel is a corner of cells. An image of 513 by 513 pixels is a land of 512 by 512 cells.
- The top of the image is where `z` is lowest, and its left side is where `x` is lowest.
- A pixel that is wholly clear is a hole.

An image with 8 bits a pixel is refused, because it has only 256 heights and the ground would have steps. So are images with colors and interlaced ones. The `cause` of the `Asset.LoadError` says what was found.

## Let bodies stand on it

`Land.add(name, land, options)` makes a land a part of the match. It lies where it was made, whatever node adds it, and it is gone when that node is. The game needs the layer of `@arcadekit/jolt/3d`, also when it has no body.

- `friction` and `restitution` are those of a body, and so is `groups`. The defaults are 0.5, 0 and everything.
- It returns `node` and `now`. `node` is what `touching`, `entered` and the hit of a ray name. `now` is the land, for whoever draws it.
- A body that lies on two lands touches both, and each one slows it with its own friction.
- Rays, `Body3D.castShape`, `Body3D.overlap` and `Body3D.slide` meet the land as they meet bodies.
- A land has no inside. A body that starts below it falls.

A match can have several lands, for example one for each section of a large world. They are one ground, and a body rolls from one to the next. They need the same `cell`, they may touch but not overlap, and where they touch the heights are equal. One `height` function for all of them does that by itself. At most 16,000 cells can be there at once along x and along z.

`Land.at(x, z)` asks for the ground of the match in a handler or a process. It answers as `Land.placeAt` does, for all its lands.

A save and a room name a land and bring none of the heights that `make` gave it. So a page has to have the same land as its room, from the same code or the same file. If it is another one, the match does not open and the error says which land that is. In a game with `secrets: true`, a land cannot be in a node with `Known.only`, because all players stand on the same ground. What a match digs in it [can be hidden](#dig-in-a-game-with-secrets).

The land itself takes no time that shows. On a server CPU, a tick with 200 crates took 1.1 ms on 2 by 2 km of level land, and 1.0 ms on one large box. Crates that keep sliding down a slope took 3 to 5 ms, and 1.3 ms on gentle hills where most of them came to rest. Jolt makes 32 by 32 cells when a body comes near them for the first time, which takes about 0.2 ms.

## Draw it

`Draw3D.Land` of `@arcadekit/three` draws the same triangles that bodies stand on. Give it `now` of a land in the match, or what `Land.make` returned.

- `material` is one that you make and dispose, so several nodes can share it. A texture on it is one metre wide. Set `texture.repeat` and `RepeatWrapping` for another size.
- `reach` is how far around the camera it is drawn. The default is 512 cells. Hide the edge with `Draw3D.Fog`, and set `far` of the camera at least as far.
- `castShadow`, `receiveShadow`, `visible` and `renderOrder` are as those of a mesh.

The land is drawn with every corner at every distance. With 512 cells of reach that is up to about 1.7 million triangles around the camera, and three.js leaves out those behind it. The nearest are made first, 32 squares of 32 by 32 cells for each picture, so a page fills in within half a second instead of standing still. That took about 4 ms a picture on a server CPU. On a phone, set a shorter `reach` or use larger cells. Where two lands meet, the light can show a thin line, because each one has its own slopes.

## Ask what is at a place

`Land.placeAt(land, x, z)` returns one of three things:

| `_tag` | When | What it has |
| --- | --- | --- |
| `"Ground"` | There is ground | `height`, `normal` and `slope` |
| `"Hole"` | A corner of the triangle has no height | |
| `"Outside"` | The place is beyond the border | |

`normal` is the way up from the ground, with a length of 1. `slope` is the angle to the level in radians. Each cell is two flat triangles that meet from the corner with the lowest `x` and `z` to the opposite one.

## Dig in it

`Land.edit` returns another land. It asks for each corner in a circle. `now` is the height there is, and `undefined` in a hole. `distance` is how far the corner is from the middle.

```ts
import { Land } from "arcadekit/land"

/** 2 deep in the middle, with a rim. */
export const crater = (land: Land.Land, { x, z }: Land.Flat, radius: number) =>
  Land.edit(land, { x, z, radius: 1.3 * radius }, (now, { distance }) => {
    if (now === undefined) return now
    const d = distance / radius
    return now + (d < 1 ? 2 * (d * d - 1) : 0.4 * (1.3 - d))
  })

/** A level place for a village, that goes over into the hills around it. */
export const village = (land: Land.Land, at: Land.Flat) => {
  const middle = Land.placeAt(land, at.x, at.z)
  if (middle._tag !== "Ground") return land
  return Land.edit(land, { ...at, radius: 60 }, (now = middle.height, { distance }) =>
    distance < 40 ? middle.height : middle.height + (now - middle.height) * (distance - 40) / 20)
}

/** The way into a cave. */
export const entrance = (land: Land.Land, at: Land.Flat) => Land.edit(land, { ...at, radius: 3 }, () => undefined)
```

The first land stays as it was. Both share the heights that are not close to the circle, so a small edit is quick in a large land too. A circle can lie partly or wholly outside. If nothing changes, you get the same land back.

## Dig during a match

`Land.change` digs in the land of the match. Call it in a handler or a process. It takes a circle and `height` as `Land.edit` does, and returns nothing. `now` of the land and `Land.at` have the new ground at once. Bodies, rays and `slide` meet it from the next tick on.

```ts
import { Effect } from "effect"
import { Message, Node } from "arcadekit"
import { Land } from "arcadekit/land"
import { Noise, Vec3 } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"

const hills = Land.make({ width: 128, depth: 128, height: (x, z) => 4 * Noise.simplex(7, { size: 60, octaves: 3 }, x, z) })
export class Fire extends Message.authority("Fire", { from: Vec3.schema }) {}

/** It digs where it hits the ground, and is gone. */
class Shell extends Node.Service<Shell>()("Shell", {
  make: Effect.fn(function*(from: Vec3.Vec3) {
    const body = yield* Body3D.make(Body.dynamic({ shape: Shape.sphere(0.2), ccd: true }), from)
    yield* Node.connect(body.entered, Effect.fn(function*() {
      const { x, z } = yield* body.pose.get
      yield* Land.change({ x, z, radius: 6 }, (now, { distance }) => now === undefined ? now : now - 2 * (1 - distance / 6))
      yield* Node.free
    }))
  })
}) {}

class Range extends Node.Service<Range>()("Range", {
  make: Effect.gen(function*() {
    const land = yield* Land.add("Hills", hills), shells = yield* Node.group("Shells", Shell)
    yield* Node.connect(Node.told(Fire), ({ from }) => shells.spawn(from))
    return { land: land.now }
  })
}) {}
export const Game = Node.simulation(Range, { accepts: [Fire] })
```

- Whatever lies on the ground that changed wakes up and falls.
- A node that you put on the land yourself, such as a tree, stays where it is. It is in the air over a crater, or below the ground of a rim. Ask `Land.at` again and move it, or free it.
- Raise the ground under a body by less than half of its height, or less than the radius of a ball or a capsule. Otherwise the middle of the body is below the ground, and it falls through. For a wall, raise `pose` of the body by as much in the same handler.
- Every machine of a match digs by itself. Use `arcadekit/math` in `height`, so that all of them get the same ground.
- A circle changes every land that it touches, so lands that meet still meet. A circle beside all land does nothing.
- In a game with `secrets: true` you say [who may know of a crater](#dig-in-a-game-with-secrets).

A crater is a part of the match, as any state is. A rollback brings back the ground of then. A save has the squares of 32 by 32 cells that differ from the land of `make`, and so does what a player gets who joins later. They come [ahead of the match](/guides/multiplayer/#show-how-much-has-loaded), the nearest first, and a page that comes back gets only those that changed since.

A land that you free and add again starts with the ground of `make`. If a crater went over its border, it does not meet the land beside it any more, and the tick fails. Dig the crater again in the handler that adds the land. With a `height` such as `Math.min(now, floor)`, the other land stays as it is.

On a server CPU, a crater of 6 metres took 0.35 ms on 2 by 2 km of land with nothing near it, and 1.9 ms among 200 crates. Digging 500 craters over 900 by 900 metres changed 454 squares. Each took about 1.4 KB on the way to a player and 1.9 KB in a save. The room packs a changed square once, when somebody first needs it, which took 0.23 ms each. So the first player to join after those 500 craters held up the room for about 0.1 seconds.

### Dig in a game with secrets

In a game with [secrets](/guides/secrets/), every player learns of every crater at once, also of one far away. `known` of `Land.add` says who may know. `Land.near(150)` names the players who are at most 150 metres from the ground that changed:

```ts
import { Effect } from "effect"
import { Input, Node, Node3D, Player } from "arcadekit"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"

const hills = Land.make({ width: 1024, depth: 1024, height: (x, z) => 9 * Noise.simplex(7, { size: 80 }, x, z) })
const Dig = Input.actions("Dig", { Go: Input.axis(), Blast: Input.button() })

class Digger extends Node.Service<Digger>()("Digger", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me, at = yield* Node3D.place({ x: 200 * slot - 400, y: 0, z: 0 })
    yield* Node.process(Effect.gen(function*() {
      const { Go } = yield* Input.read(Dig), { x, z } = yield* at.get, dt = yield* Node.delta
      const ground = yield* Land.at(x + 5 * Go * dt, z)
      if (ground._tag === "Ground") yield* at.set({ x: x + 5 * Go * dt, y: ground.height, z })
    }))
    yield* Node.connect(Input.pressed(Dig.Blast), Effect.fn(function*() {
      const { x, z } = yield* at.get
      yield* Land.change({ x: x + 10, z, radius: 6 }, (now, { distance }) => now === undefined ? now : now - 2 * (1 - distance / 6))
    }))
    return { at: at.get }
  })
}) {}

class Front extends Node.Service<Front>()("Front", {
  make: Effect.gen(function*() {
    const land = yield* Land.add("Hills", hills, { known: Land.near(150) })
    yield* Player.each("Diggers", Digger)
    return { land: land.now }
  })
}) {}
export const Game = Node.simulation(Front, { input: [Dig], secrets: true })
```

`known` is asked for each changed square of 32 by 32 cells and gives players, as any [`known`](/guides/secrets/#name-the-players) does. So `known: ({ min, max }) => Known.those(...)` can name a team, for example. The land that `make` gave it is no secret, because every page brings it along.

The room has the true ground. A player has the ground that they saw last, and nothing tells them that there is more. Know these things about your game before you hide craters in it:

- **What a player saw last can be old.** Somebody who leaves keeps the ground as it was, and gets the new one within 0.1 seconds of coming near again. A player who loads the page again forgets it.
- **A square is told whole.** So a player sees a crater up to one square further away than the range says.
- **A crater of their own can go away.** A shell that a player fires 500 metres far digs on their page at once. When they may not know of that ground, the crater goes away as soon as the room has answered. Make the range at least as long as what they can shoot and see.
- **What stands in a hidden crater can give it away.** A body that everybody may know lies lower there, and so does the place of a player. Hide them with [`Known.only`](/guides/secrets/#hide-a-node) at the same range or a shorter one.
- **Only `Land.change` is hidden.** A state that a handler sets beside it, such as a count of craters, is told as any state is.

#### While a part is on its way

The room sends what a page lacks beside the match, the nearest first, so a match goes on while much of it comes. A page knows for which part of the land it waits, and takes none of it for flat or empty. Until the part is there:

- Views and `now` of the land show the ground that the page had there.
- A body that touches such a place, or would within the tick, stands still on that page.
- A rule that asks for the ground there with `Land.at`, `Land.change`, `slide`, a ray or a cast [does nothing on the page](/guides/secrets/#what-a-page-does-ahead-of-the-room), and its result comes from the room. A hit in front of the place counts.
- `Land.here(x, z)` is `false`, and `loading` of `match.link` says [how much is still to come](/guides/multiplayer/#show-how-much-has-loaded).

A page that digs the same crater ahead of the room gets no heights for it, only their name.

### Lead the way around it

A map of [paths](/guides/navigation/) knows nothing of the land. The handler that digs tells it, for the cells in the circle:

```ts
import { Effect, Schema } from "effect"
import { Message, Node } from "arcadekit"
import { Land } from "arcadekit/land"
import { Nav } from "arcadekit/navigation"

const field = Land.make({ width: 64, depth: 64, at: { x: 32, z: 32 }, height: () => 0 })
export class Blast extends Message.authority("Blast", { x: Schema.Finite, z: Schema.Finite }) {}

/** What a square metre costs a walker. Nobody walks where it is too steep. */
const costAt = (land: Land.Land, x: number, y: number) => {
  const place = Land.placeAt(land, x + 0.5, y + 0.5)
  return place._tag === "Ground" && place.slope < 0.6 ? 1 : 0
}
const metres = Array.from({ length: 64 }, (_, i) => i)
const open = Nav.grid(metres.map(y => metres.map(x => costAt(field, x, y))))

class Field extends Node.Service<Field>()("Field", {
  make: Effect.gen(function*() {
    const land = yield* Land.add("Land", field), map = yield* Node.state(open, { schema: Nav.gridSchema })
    yield* Node.connect(Node.told(Blast), Effect.fn(function*({ x, z }) {
      yield* Land.change({ x, z, radius: 4 }, (now, { distance }) => now === undefined ? now : now - 4 * (1 - distance / 4))
      const dug = yield* land.now, near = (at: number) => metres.filter(i => i > at - 5 && i < at + 4)
      yield* map.update(map => Nav.update(map, near(z).flatMap(y => near(x).map(x => ({ x, y, cost: costAt(dug, x, y) })))))
    }))
    return { map: map.get }
  })
}) {}
export const Game = Node.simulation(Field, { accepts: [Blast] })
```

A search that has begun keeps its old map. Start a new one from where the walker is.

## Store it and compare it

`Land.encode` gives the bytes of a land for a file or a database. `Land.decode` gives the land back, or fails with `Land.InvalidLand` if the bytes are damaged or something else. Rolling hills of 512 by 512 cells take about 400 KB.

Damaged bytes never do more than fail, so they can come from a player. A land of the largest size takes about 80 MB of memory though, and 200 KB of bytes are enough for one without ground. Limit how many a player can send.

```ts
import { Effect } from "effect"
import { Land } from "arcadekit/land"

export const copy = (land: Land.Land) => Effect.gen(function*() {
  const again = yield* Land.decode(Land.encode(land))
  return again.name === land.name // true
})
```

`land.name` follows from every height and from where they are. Two lands with the same name are the same land, also on two machines. Compare names to find out whether a page and its server have the same ground.

A land cannot be in the props or in a state of a match yet, because a save would not know how to write it. Make it outside of the game, as `hills` above, and give it to `Land.add`.
