---
title: "Land with hills"
topics: [land]
---

`arcadekit/land` holds the ground of a world as heights on a square grid. You calculate it or load it from an image, ask how high it is at a place, dig in it, and store it as bytes.

A land is a value. It works in a node, on a page, on a server and in a script. Bodies cannot stand on it yet, and no renderer draws it. Until then, put things on it with the height that it gives.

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

A land cannot be in the props or in a state of a match yet, because a save would not know how to write it. Keep it outside the game, as `hills` above.
