# @arcadekit/pixi

PixiJS views for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `pixi.js@^8.23.0`.

```ts
import { Pixi } from "@arcadekit/pixi"
import { BrowserHost } from "arcadekit/browser"

const screen = Pixi.scene(Rink).make({
  size: [320, 180],
  view: (h, f) => h.circle("skater", { x: f.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 })
})

const run = BrowserHost.run(screen, {}, canvas)
```

Use `Pixi.game(game)` to draw the visible children of a scene tree in declaration order. The browser host owns the clock, input and renderer lifetime. Stable sibling keys retain containers, graphics, sprites, text and particle batches. PixiJS 8.23 users with `exactOptionalPropertyTypes` may need `skipLibCheck` for its bitmap font declarations.
