---
"arcadekit": minor
"@arcadekit/three": minor
---

`arcadekit/land` makes ground with hills. Bodies stand on it, and Three.js draws it.

```ts
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"

const rolling: Noise.Pattern = { size: 90, octaves: 4 }
const hills = Land.make({ width: 512, depth: 512, height: (x, z) => 14 * Noise.simplex(7, rolling, x, z) })

// In the game
const land = yield* Land.add("Hills", hills, { friction: 0.8 })
return { land }
// In what draws it
yield* Draw3D.Land.add("Hills", { land: valley.land, material: grass })
```

- `Land.add` makes a land a part of the match. Bodies, rays and `slide` of `arcadekit/physics/3d` meet it. Several lands are one ground.
- `Land.at` asks a match what is at a place, and `Land.placeAt` asks one land. Both give the height, the normal and the slope.
- `make` of a node cannot ask the match for its ground, because it runs again for whoever joins. The handler that adds a node asks `Land.at` and gives it the height as a prop.
- `Draw3D.Land` draws it around the camera, with the same triangles that bodies stand on.

- `Land.make` calculates a land, and `Land.image` loads one from a grey PNG with 16 bits a pixel. Either can have holes.
- `Land.edit` gives another land, with a crater, a level place for a village or a hole in it.
- `Land.encode` and `Land.decode` store a land as bytes. Rolling hills of 512 by 512 cells take about 400 KB.
- A land has a `name` that follows from its heights and its place. A save and a room have that name and none of the heights.
- For a renderer of your own, `cornersOf` of `arcadekit/Utils` gives the corners of a land.

See [the guide](https://arcadekit.dev/guides/land/).
