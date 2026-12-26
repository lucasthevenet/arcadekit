# @arcadekit/pixi

PixiJS views for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `pixi.js@^8.23.0`.

```ts
import { Pixi } from "@arcadekit/pixi"
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"

const RinkView = Pixi.node(Rink, { size: [320, 180] }, h =>
  h.circle("skater", { x: h.lerp(rink => rink.x), y: 90, radius: 8, fill: 0x52dfc4 }))

const run = Effect.scoped(Browser.run(Browser.game(RinkGame, RinkView), element, { actions: [Pad] }))
```

Use `Rink`, `RinkGame` and `Pad` from [A first node](https://arcadekit.dev/guides/first-node/).

A view receives `(h, node)`, where `node` is what `make` of the node returned. It can be an `Effect.fnUntraced` function to read state with `yield*`. Return one shape, an array in paint order, or `null` to draw nothing. A view without a `size` is drawn on the canvas of another one, with `h.nodes`:

```ts
const BuoyView = Pixi.node(Buoy, h => h.circle("float", { radius: 12, fill: 0xeb796f }))
const BayView = Pixi.node(Bay, { size: [320, 180] }, h => [
  h.rect("water", { width: 320, height: 180, fill: 0x2f96a0 }),
  ...h.nodes(BuoyView)
])
```

`h.nodes` draws every buoy below the bay in tree order, each around its own origin and where its `Node2D` pose is. Give a view its bitmaps with `assets`, as in `{ size: [320, 180], assets: { car: Asset.texture("/car.png") } }`, and draw `h.assets.car`. Nothing is drawn before they are loaded. `size: "fill"` follows the element instead, for a [full window](https://arcadekit.dev/guides/renderers/#fill-the-window). `Browser.game` makes a page of one game. For menus and HTML controls, [put HTML around the canvas](https://arcadekit.dev/guides/first-node/#put-html-around-the-canvas). See [Draw a game of many nodes](https://arcadekit.dev/guides/renderers/#draw-a-game-of-many-nodes).

Nodes of a page can also draw themselves. `Pixi.layer` draws the nodes of `Draw2D`, and they look as they do with `Canvas.layer`:

```ts
import { Draw2D } from "arcadekit/browser"

class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
  make: Effect.fnUntraced(function*(buoy: Node.Observed<typeof Buoy>) {
    yield* Draw2D.Circle.add("Float", { x: 0, y: 0, radius: 12, fill: "tomato" })
  })
}) {}

const run = Effect.scoped(Browser.run(Browser.surface(Page, { size: [320, 180] }), element)).pipe(
  Effect.provide(Pixi.configure({ antialias: true }).layer))
```

`Page` follows the buoys with `Node.follow(Buoy, BuoyView, { in: match })`. Use `Pixi.paint` in a node to draw with the shapes of PixiJS, such as thousands of particles with `h.batch`. There is no background unless you set one, so the page or a world in space shows through. A canvas or a video is uploaded before each frame because it can change, so use an `ImageBitmap` for one that does not. Load a web font before the page draws with it, because PixiJS keeps the text it has made.

Shapes that keep their key and kind keep their containers, graphics, sprites, text and particle batches. PixiJS 8.23 users with `exactOptionalPropertyTypes` may need `skipLibCheck` for its bitmap font declarations.
