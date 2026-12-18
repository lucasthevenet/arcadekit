# @arcadekit/pixi

PixiJS views for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `pixi.js@^8.23.0`.

```ts
import { Pixi } from "@arcadekit/pixi"
import { BrowserHost } from "arcadekit/browser"

const screen = Pixi.scene(Rink).make({
  size: [320, 180],
  view: h => h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 })
})

const run = BrowserHost.run(screen, {}, canvas)
```

Parent and leaf views receive `(h, model)`. Return drawing nodes and child placements together in paint order. Use `null` to skip a node. For a shared surface, use `Pixi.scene(root).make({ size, view: h => [h.children.track(Track), h.children.pause(Menu)] })`. Build each child with `Pixi.scene(child).make({ view })`. Children inherit the root size and paint in placement order. The browser host owns the clock, input and renderer lifetime. Stable sibling keys retain containers, graphics, sprites, text and particle batches. PixiJS 8.23 users with `exactOptionalPropertyTypes` may need `skipLibCheck` for its bitmap font declarations.
