# @arcadekit/pixi

PixiJS for [Arcadekit](https://github.com/lucasthevenet/arcadekit). Install with the matching version of `arcadekit`, `effect@^4.2.1` and `pixi.js@^8.23.0`.

`Pixi.layer` draws the nodes of `Draw2D`, and they look as they do with `Canvas.layer`:

```ts
import { Input, Node } from "arcadekit"
import { Pixi } from "@arcadekit/pixi"
import { Effect } from "effect"
import { Browser, Draw2D } from "arcadekit/browser"

class RinkView extends Node.Service<RinkView>()("RinkView", {
  make: ({ x }: Node.Observed<typeof Rink>) =>
    Draw2D.Circle.add("Skater", { x: Node.between(x), y: 90, radius: 8, fill: "#52dfc4" })
}) {}

const PadKeys = Input.bind(Pad, { Steer: [Input.keys("ArrowLeft", "ArrowRight")] })
const page = Browser.game(RinkGame, RinkView, { size: [320, 180] })
const run = Browser.run(page, element).pipe(Effect.provide([Pixi.layer, Input.layer(PadKeys)]), Effect.scoped)
```

Use `Rink`, `RinkGame` and `Pad` from [A first node](https://arcadekit.dev/guides/first-node/).

`RinkView` is a node of the page that follows the rink. It is given what `make` of the rink returned, and it goes when the rink does. Draw a game of many nodes with one follower for each class:

```ts
class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
  make: (_: Node.Observed<typeof Buoy>) =>
    Draw2D.Circle.add("Float", { x: 0, y: 0, radius: 12, fill: "#eb796f" })
}) {}
class BayView extends Node.Service<BayView>()("BayView", {
  make: Effect.fn(function*(_: Node.Observed<typeof Bay>) {
    yield* Draw2D.Rect.add("Water", { x: 0, y: 0, width: 320, height: 180, fill: "#2f96a0" })
    yield* Node.follow(Buoy, BuoyView)
  })
}) {}
```

`Node.follow` draws every buoy below the bay in tree order, each around its own origin and where its `Node2D` pose is. Load a bitmap with `const car = yield* Node.load(Asset.texture("/car.png"))`, and give `car` to a `Draw2D.Image`. It is not drawn before it is loaded. `size: "fill"` follows the element instead, for a [full window](https://arcadekit.dev/guides/renderers/#fill-the-window). `Browser.game` makes a page of one game. For menus and HTML controls, [put HTML around the canvas](https://arcadekit.dev/guides/first-node/#put-html-around-the-canvas). See [Draw a game of many nodes](https://arcadekit.dev/guides/renderers/#draw-a-game-of-many-nodes).

Use `Pixi.paint` in a node to draw with the shapes of PixiJS, such as thousands of particles with `h.batch`. `Pixi.configure({ antialias: true }).layer` takes settings. There is no background unless you set one, so the page or a world in space shows through. A canvas or a video is uploaded before each frame because it can change, so use an `ImageBitmap` for one that does not. Load a web font before the page draws with it, because PixiJS keeps the text it has made.

A shape keeps its container for as long as its node lives. In a paint, shapes that keep their key and kind keep their containers, graphics, sprites, text and particle batches. PixiJS 8.23 users with `exactOptionalPropertyTypes` may need `skipLibCheck` for its bitmap font declarations.
