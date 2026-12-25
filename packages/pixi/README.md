# @arcadekit/pixi

PixiJS views for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `pixi.js@^8.23.0`.

```ts
import { Pixi } from "@arcadekit/pixi"
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"

const RinkView = Pixi.scene(RinkLogic).make({
  size: [320, 180],
  view: h => h.circle("skater", { x: h.lerp(m => m.x), y: 90, radius: 8, fill: 0x52dfc4 })
})

const run = Effect.scoped(Browser.run(Browser.game(RinkView), element, { actions: [Pad] }))
```

A view receives `(h, model)`. Return drawing nodes and child placements together in paint order, and `null` to skip a node. To draw a tree on one surface, draw each child the logic selected with `h.children.track(Track)`, where `Track` is `Pixi.scene(TrackLogic).make({ view })`. Children inherit the root's `size` and paint in placement order. `size: "fill"` follows the element instead, for a [full window](https://arcadekit.dev/guides/renderers/#fill-the-window). `Browser.game` opens one simulation and plays it. A game with menus has a `Scene.local` root of its own. See [Compose scenes](https://arcadekit.dev/guides/composition/). Stable sibling keys retain containers, graphics, sprites, text and particle batches. PixiJS 8.23 users with `exactOptionalPropertyTypes` may need `skipLibCheck` for its bitmap font declarations.
