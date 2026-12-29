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

## Write a shader for a sprite

A tint only multiplies, so it cannot make a red sprite white. `Draw2D.shader` runs code of yours for each pixel of a picture. Define a shader once, outside of the nodes, and give it to `shader` of a `Draw2D.Sprite`, a `Draw2D.Image` or a `Draw2D.AnimatedSprite`.

```ts
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Draw2D } from "arcadekit/browser"

const White = Draw2D.shader({
  name: "White", uniforms: { amount: "float" },
  fragment: `vec4 shade(vec2 at) {
    vec4 c = picture(at);
    return vec4(mix(c.rgb, vec3(c.a), amount), c.a);
  }`
})

class SlimeView extends Node.Service<SlimeView>()("SlimeView", {
  make: Effect.fn(function*(slime: Node.Observed<typeof Slime>) { // offers `hurt`, which goes from 1 to 0
    const image = yield* Node.load(Asset.texture("/slimes.png"))
    const shader = Effect.map(slime.hurt, amount => amount > 0 ? White({ amount }) : undefined)
    yield* Draw2D.Sprite.add("Body", { image, region: [16, 0, 16, 16], x: -16, y: -16, width: 32, height: 32, shader })
  })
}) {}
```

`fragment` is GLSL ES 3.00 that defines `vec4 shade(vec2 at)`, the color of one pixel. `at` counts in pixels of the picture from the upper left of the sprite. The shader has these to work with:

| In GLSL | What it is |
| --- | --- |
| `picture(at)` | The color of the sprite there. Outside of the sprite it is clear, so a neighbour in the sheet is never seen |
| `size` | How many pixels the sprite has |
| Each of the `uniforms` | A number from the page, which is a `"float"`, `"vec2"`, `"vec3"` or `"vec4"` |

A color is already multiplied by its alpha. White over a pixel `c` is therefore `vec3(c.a)`, and `c * 0.5` is half as much of it.

An outline draws beyond the sprite. `reach` says how many pixels of the picture it needs on each side.

```ts
const Outline = Draw2D.shader({
  name: "Outline", uniforms: { color: "vec3" }, reach: 1,
  fragment: `vec4 shade(vec2 at) {
    float near = max(
      max(picture(at + vec2(1, 0)).a, picture(at - vec2(1, 0)).a),
      max(picture(at + vec2(0, 1)).a, picture(at - vec2(0, 1)).a));
    vec4 c = picture(at);
    return c + vec4(color, 1) * near * (1. - c.a);
  }`
})
```

A dissolve leaves out more and more blocks of the picture. A shader has no clock, so give it a number that goes from 0 to 1.

```ts
const Dissolve = Draw2D.shader({
  name: "Dissolve", uniforms: { gone: "float", ember: "vec3" },
  fragment: `float noise(vec2 cell) { return fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453); }
  vec4 shade(vec2 at) {
    // From 0 to 1, for each block of 2 by 2 pixels.
    float left = noise(floor(at / 2.)) - gone * 1.1;
    vec4 c = picture(at);
    return left < 0. ? vec4(0) : left < .1 && gone > 0. ? vec4(ember * c.a, c.a) : c;
  }`
})
```

- **It looks the same with every renderer.** Arcadekit runs the shader on a hidden WebGL 2 canvas, and the renderer draws the picture that comes out. In a browser without WebGL 2 the sprite is drawn without its shader, and the console says so once.
- **Give no shader while there is nothing to see of it.** A sprite with new numbers makes its picture again in that frame. One with the same numbers costs nothing more, unless its picture is a `<canvas>` or a video, which can change in each frame.
- **A wrong shader is found at the start.** All of them are compiled before the next picture, and the error has the line of your own code. A number that is left out does not compile in TypeScript.
- **It works on the pixels of the picture, not of the screen.** An outline of 1 is one pixel of the art, however large the sprite is drawn. `opacity`, scale and turns come after the shader.
- **It takes one picture.** A hero of five sprites gets five outlines. Shapes, text and particles take no shader.
- **A picture from another site** needs CORS. `Asset.texture` always has it.
