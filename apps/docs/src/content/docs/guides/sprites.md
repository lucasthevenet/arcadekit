---
title: "Sprites and tilemaps"
topics: [browser, animation]
---

A [`Canvas.paint`](/guides/renderers/#draw-by-hand) draws with the shapes on this page. For one picture, add a `Draw2D.Sprite`, and for one that moves a [`Draw2D.AnimatedSprite`](/guides/animation/). `Canvas.draw` has the same shapes outside of a node, and `Canvas.drawNodes(ctx, shapes)` draws them on any 2D context. Siblings draw in array order and require unique keys.

```ts
import { Canvas } from "arcadekit/browser"
import { Animation } from "arcadekit/animation"

const h = Canvas.draw
const atlas = Animation.sheet({ width: 16, height: 16, columns: 4, rows: 1 })
const cart = (image: CanvasImageSource) => h.group("train", { smoothing: false },
  h.sprite("cart", { image, region: atlas.frame(1), x: 20, y: 32, width: 32, height: 32 }))
```

Use `h.batch` for an ordered list sharing one image. Each item issues a Canvas draw. Pass a `Level.Grid`, an atlas image and a region lookup to `h.tilemap`. Zero means empty. Enable `tiled` for orthogonal Tiled transform flags. Supply `visible: yield* camera.visible` to skip off-screen cells. Draw `h.parallax` outside the camera using a repeated image, scroll displacement and per-axis scroll factors.

`h.group` scopes an affine transform, a `Path2D` mask, sampling, opacity, blend and native Canvas filters to the enclosed draws. `h.path` fills a path. `h.nineSlice` takes top, right, bottom and left source insets. `h.bitmapText` maps Unicode code points to regions with tracking, line height and optional fallback. Run `pnpm run test:sprites` to check pixels and controls or `pnpm run bench:sprites` to measure dispatch over a million-cell map.
