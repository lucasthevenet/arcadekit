---
"arcadekit": minor
---

`arcadekit/land` makes ground with hills and says how high it is at a place.

```ts
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"

const rolling: Noise.Pattern = { size: 90, octaves: 4 }
const hills = Land.make({ width: 512, depth: 512, height: (x, z) => 14 * Noise.simplex(7, rolling, x, z) })
const place = Land.placeAt(hills, 12.5, -40)
if (place._tag === "Ground") console.log(place.height, place.normal, place.slope)
```

- `Land.make` calculates a land, and `Land.image` loads one from a grey PNG with 16 bits a pixel. Either can have holes.
- `Land.edit` gives another land, with a crater, a level place for a village or a hole in it.
- `Land.encode` and `Land.decode` store a land as bytes. Rolling hills of 512 by 512 cells take about 400 KB.
- A land has a `name` that follows from its heights and its place. Two machines with the same name have the same land.

Bodies cannot stand on a land yet, and no renderer draws one. [The guide](https://arcadekit.dev/guides/land/) says what works today.
