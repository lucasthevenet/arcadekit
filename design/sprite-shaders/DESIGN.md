# A shader of your own on a sprite: it makes the picture, and any renderer draws it

Status: **built for all four renderers.** This is U13 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). "Before" below is fe83f91.

## In short

1. `Draw2D.shader({ name, uniforms, reach, fragment })` defines a shader once, in GLSL. It gives a function that takes the numbers.
2. `Draw2D.Image`, `Draw2D.Sprite` and `Draw2D.AnimatedSprite` take the result as a new prop, `shader`. Like every prop it is fixed or bound, and `undefined` means none.
3. **A shader does not draw on the surface. It makes a new picture out of the old one.** The core does that on one hidden WebGL 2 canvas, and the renderer draws the result as an ordinary sprite.
4. So a renderer implements nothing new, and a sprite looks the same with `Canvas.layer`, `Pixi.layer`, `Vgpu.layer`, `Gpu.layer` and one of your own.
5. The price is a copy. When a number changes, the shaded pictures go from the hidden canvas to the renderer. On a real graphics card that took about 0.1 ms of the page. In software it is dear with WebGPU. See [the cost](#what-it-costs).

![Flash, half clear flash, outline, dissolve, opacity, a mirror, two clips that fade and a turn, with each of the four renderers](look.png)

## The cause

A tint multiplies, so no tint makes a red sprite white. A game needs code that runs for each pixel, and the four renderers have no language for it in common. Pixi runs GLSL here, vgpu and gpu run WGSL, and a 2D canvas runs nothing. The docs promise that you can swap them without changing a node.

They do have one thing in common. All four draw any `CanvasImageSource`, also a `<canvas>` that changes. So one place can run the shader for all of them.

## The shape

```ts
// Draw2D

/** What the page hands to a shader, by what GLSL calls it. */
export interface Kinds {
  readonly float: number
  readonly vec2: readonly [number, number]
  readonly vec3: readonly [number, number, number]
  readonly vec4: readonly [number, number, number, number]
}
export type Uniforms = Readonly<Record<string, keyof Kinds>>
export type Numbers<U extends Uniforms> = { readonly [K in keyof U]: Kinds[U[K]] }

/** A shader with its numbers, for the `shader` of a sprite. */
export interface Shaded { readonly [shaded]: true }
/** Give it its numbers. One without `uniforms` takes none. */
export interface Shader<U extends Uniforms> {
  (...numbers: keyof U extends never ? [] : [numbers: Numbers<U>]): Shaded
}

export interface ShaderOptions<U extends Uniforms> {
  /** For errors. */
  readonly name: string
  /** The numbers that the page can change, by their names in the shader. */
  readonly uniforms?: U
  /** How many pixels of the picture it draws beyond each side of the sprite, such as 1 for a thin outline. It is 0 by default. */
  readonly reach?: number
  /**
   * GLSL ES 3.00 that defines `vec4 shade(vec2 at)`, the color of one pixel. `at` counts in pixels of the picture from the
   * upper left of the sprite, and the middle of the first pixel is at `vec2(.5)`. It has:
   *
   * - `vec4 picture(vec2 at)`, the pixel of the sprite there. Outside of the sprite it is clear, also in a sheet.
   * - `vec2 size`, how many pixels the sprite has.
   * - every one of the `uniforms`.
   *
   * Colors are sRGB as stored, and already multiplied by their alpha. So white over a pixel `c` is `vec3(c.a)`, and `c * .5`
   * is half as much of it.
   */
  readonly fragment: string
}
/**
 * Write how a sprite looks, pixel by pixel. Define it once, outside of the nodes. Every shader that is defined is compiled
 * before the next picture of the page, so a wrong one is heard of at the start and not when it is first seen.
 *
 * It makes a new picture, which is then drawn like any other: scaled, turned, faded and cut. It has no clock. Give it a
 * number from the game or the page.
 */
export const shader: <const U extends Uniforms = {}>(options: ShaderOptions<U>) => Shader<U>

/** For the props of `Image`, `Sprite` and `AnimatedSprite`. */
interface Shades {
  /**
   * What makes its picture. Give none while there is nothing to see of it, because each change of a number makes the picture
   * again. Without WebGL 2 the sprite is drawn as it is.
   */
  readonly shader?: Shaded | undefined
}
```

**What a renderer implements:** nothing. `Vocabulary.sprite` keeps its signature. Its doc comment gets one sentence, which says that `image` can be a `<canvas>` with another picture in each frame and that `Pictures.changes` says whether it has one.

## What a game writes

```ts
const White = Draw2D.shader({
  name: "White", uniforms: { amount: "float" },
  fragment: `vec4 shade(vec2 at) {
    vec4 c = picture(at);
    return vec4(mix(c.rgb, vec3(c.a), amount), c.a);
  }`
})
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

class SlimeView extends Node.Service<SlimeView>()("SlimeView", {
  make: Effect.fn(function*(slime: Node.Observed<typeof Slime>) { // offers hurt (1 to 0), gone (0 to 1) and aimed
    const image = yield* Node.load(Asset.texture("/slimes.png"))
    const shader = Effect.map(
      Effect.all({ hurt: slime.hurt, gone: slime.gone, aimed: slime.aimed }),
      ({ hurt, gone, aimed }) => gone > 0 ? Dissolve({ gone, ember: [1, 0.5, 0.1] })
        : hurt > 0 ? White({ amount: hurt }) : aimed ? Outline({ color: [1, 1, 1] }) : undefined
    )
    yield* Draw2D.Sprite.add("Body", { image, region: [16, 0, 16, 16], x: -16, y: -16, width: 32, height: 32, shader })
  })
}) {}
```

These do not compile: `White()`, `White({ amonut: 1 })`, `Dissolve({ gone: 1 })` and `Outline({ color: [1, 0] })`. A fragment is a string, so two shaders can share a function, and two effects at once are one shader.

## With each renderer

| Renderer | What it gets | What is special |
| --- | --- | --- |
| `Canvas.layer` | `drawImage` from a sheet | Nothing |
| `Pixi.layer` | A sprite with a canvas as its texture, uploaded when it changed | It asks `Pictures.changes` in place of its own copy of that function. Turning a shader on or off changes the image, so Pixi makes that sprite again |
| `Vgpu.layer`, `Gpu.layer` | The same, by `copyExternalImageToTexture` | This is the dear copy. The page has a WebGL context beside its device |
| One of your own | The same call of `sprite` | One that does not ask `Pictures.changes` uploads each frame. That is right, and slower |

Each renderer smooths a shaded picture, or does not, as it does for every sprite.

## How it works

Each surface has **sheets**, which are canvases that only the core writes. While the nodes say what they draw, a sprite with a shader takes a cell in a sheet, and the renderer is told to draw that cell. Before the renderer runs, the hidden canvas draws all cells of a sheet and hands them over with one `transferToImageBitmap`. When every cell is what it was in the last frame, nothing runs and `Pictures.changes` says no. After the number of shaded sprites changed, the next frame can move them to a sheet that fits, which runs them once more.

| State | Owner | Written |
| --- | --- | --- |
| How much a slime is hurt | The game | By its rules |
| The sheets | Their surface | In a frame in which a cell changed |
| Programs, and pictures on the card | One hidden context for the window | When a shader is defined, and when a picture is first shaded |

Surfaces share the context and never a sheet, so two surfaces cannot spoil each other's picture.

## How it behaves

1. **An outline that reaches out.** `reach` makes the cell larger on each side, and the box of the sprite by as much. The sprite does not move. A `reach` that is too small cuts the line off.
2. **Neighbours in a sheet.** `picture` is clear outside of the region, so an outline never sees them. A cell has one more pixel around it that repeats its rim, so smoothing sees no other cell.
3. **Alpha.** The result is held to 0 to 1, and no color is more than its alpha. So a clear pixel cannot shine, and every renderer gets the same numbers. A flash of a half clear pixel is half clear white.
4. **`opacity`, a mirror, turns and clips** come after the shader. A mirrored sprite has a mirrored pattern.
5. **`AnimatedSprite` while two clips fade.** Each clip gets the shader, and then its weight. `at` starts at the frame, so a dissolve stays in place while the frames change. Two outlines are seen during the fade.
6. **A picture that is loading** is not drawn, as before. The shader compiles meanwhile.
7. **A shader that does not compile.** `Browser.run` fails with `PaintFailed` before the first picture, also when no node uses that shader yet. The cause is a `ShaderError` with the line of the author's own string. When a sprite uses the shader, there is a `NodeFailed` between them that names the node:
   ```
   The shader Dissolve does not compile
   line 3: 'gome' : undeclared identifier
       return c * gome;
   ```
   One that no sprite uses is reported once. Otherwise a page would stay broken after a hot reload brought the right one, because the wrong one is still defined. A sprite that uses it fails each time.
8. **Other mistakes** are errors where they are made, without a browser too: a fragment without `vec4 shade(`, a uniform named `size`, a kind that there is not, and a `reach` of -1. A number that is not finite is a `RangeError` with the name of the uniform.
9. **A lost device.** When the hidden context is lost, the next frame makes another one with all sheets, and sprites are drawn without their shader until the browser gives one. In Chromium no frame was without it. When a renderer loses its own device, it uploads the sheet to the next one like any picture.
10. **No WebGL 2**, or no `OffscreenCanvas` that has it. Sprites are drawn as they are, and the console says so once. A game should not end for want of a flash. The same goes for a picture with a side over 8192 pixels, or over what the card takes.
11. **A test without a browser.** `paint` of a surface gives the sprite without its shader. A test can check the numbers in the game.
12. **Pixel art.** The shader runs for pixels of the picture and not of the screen. A line of 1 is one pixel of the art, however large it is drawn, and it turns with the sprite.
13. **A picture that changes itself**, such as a video or a canvas, is read again for each frame, and its shader runs in each.
14. **The same text** is compiled once, however often it is defined.

## What changes in each file

| File | Change |
| --- | --- |
| `internal/page/shading.ts` (new) | Definitions, the hidden context, sheets |
| `internal/still.ts` (new) | Which sheets did not run, for `Pictures.changes` |
| `browser/Draw2D.ts` | `shader`, `ShaderError`, the types, and the prop of three nodes |
| `internal/page/surface.ts` | The nodes are asked while the sheets of the surface are open, and the sheets go with it |
| `browser/pictures.ts` | `changes` says no for a sheet that did not run |
| `pixi/src/Pixi.ts` | `Pictures.changes` in place of its own copy |
| `Canvas.ts`, `packages/vgpu`, `packages/gpu`, `internal/page/scene.ts` | None |
| `test/draw2d-scenes.ts` | A scene with shaders, so that every renderer is compared with a canvas |
| `apps/docs`, `guides/renderers.md` and the reference | How to write one, with the three above |

Nothing breaks. The prop is new and optional, and a custom renderer compiles as before.

## What it costs

A page without a shader has one check for each frame of a surface and one for each sprite, 3.7 KB more JavaScript (gzip), and no WebGL context.

These are milliseconds for a frame of 100 sprites of 64 by 64 that all move. Some of them flash, each with a number of its own that changes in every frame. It is the median of 18 frames with the picture read back, in Chromium with SwiftShader, which is a graphics card in software:

| Flashing | Canvas | Pixi | vgpu | gpu |
| --- | --- | --- | --- | --- |
| 0 | 10.9 | 13.7 | 27.7 | 62.1 |
| 5 | 12.3 | 14.2 | 32.8 | 69.3 |
| 20 | 12.6 | 16.5 | 40.8 | 73.6 |
| 100 | 17.2 | 24.4 | 64.8 | 105.8 |

Compare the rows and not the columns. They show what a flash adds, and not how fast a renderer is on a real card.

Most of what WebGPU adds in software is the copy, which grows with the pixels of the sheet. One copy by itself took 21 ms for 512 by 512, 71 for 1024 and 270 for 2048.

**On a real card it does not grow.** This was the open question of the design, so it was measured before the rest was built. The card is an RTX 5090 with Windows and Direct3D 11, in Chrome. Edge gave the same. These are medians of 100 frames, in milliseconds. "Page" is how long the page is busy, and "done" is when the card has finished:

| Sheet, with as many sprites of 64 by 64 as fit | Copy to WebGPU: page | done | Ten copies in one frame: page | done | Upload to WebGL, as for Pixi: page | done |
| --- | --- | --- | --- | --- | --- | --- |
| 512 by 512, 49 sprites | 0.07 | 3.5 | 0.16 | 7.1 | 0.05 | 0.5 |
| 1024 by 1024, 225 sprites | 0.08 | 3.5 | 0.27 | 7.6 | 0.06 | 0.4 |
| 2048 by 2048, 961 sprites | 0.11 | 3.5 | 0.69 | 8.9 | 0.09 | 0.5 |

One more copy takes 0.4 to 0.6 ms, so about 3 ms of the first one is waiting for the two devices to meet and not work. The time hardly depends on the size, so the picture seems to stay on the card. This was a page made for the question, with the same steps as the core and a white flash as the shader, and not a whole game. A pixel that came out was compared with the right color for each size.

The finished code was then run on that card too, with 400 sprites of 64 by 64 that all move. This is how long the page is busy with a frame, as a median of 120:

| Flashing | Canvas | Pixi | vgpu | gpu |
| --- | --- | --- | --- | --- |
| 0 | 0.9 | 1.1 | 1.0 | 0.8 |
| 20 | 1.0 | 1.2 | 1.2 | 0.9 |
| 100 | 1.1 | 1.3 | 1.2 | 1.0 |
| 400 | 1.3 | 1.5 | 1.4 | 1.2 |

Frames came as often with 400 that flash as with none.

So no renderer runs a shader itself. If a slower card shows that it has to, `Pixi.layer`, `Vgpu.layer` and `Gpu.layer` can learn it behind an optional part of the `Vocabulary`. What a game writes stays, plus a WGSL text or a translator for the two that need WGSL.

## Limits

- **WebGPU pays for a copy that a shader of its own would not need.** Without a graphics card that is slow. For hundreds of large sprites that all change in each frame there, write `Vgpu.paint` or a picture of `Gpu`.
- **It cannot be finer than the picture.** A dissolve on a small picture that is drawn large has large blocks. A picture of 1024 pixels that is drawn at 64 is still shaded at 1024.
- **One sprite at a time.** A hero of five sprites gets five outlines. A shader for a whole subtree needs a target in every renderer, and is another item.
- **Only pictures.** `Rect`, `Circle`, `Text`, `Particles` and what `paint` draws take no shader. A shader cannot read what is behind the sprite.
- **`picture` is not smoothed** between pixels, and there is no second picture, so noise is computed. A new kind of uniform can add that later.
- **Colors are sRGB.** With `colorSpace: "display-p3"` a shaded sprite has no colors beyond that.
- **A picture from another site** without CORS can be drawn by a canvas, and not by a shader, which throws. `Asset.texture` never gives one.
- **An `ImageBitmap` that was made with `premultiplyAlpha: "none"`** gets wrong colors, because a page cannot tell and WebGL does not multiply it. `Asset.texture` makes none.
- **An `<img>` with another `src`** keeps its old shaded picture, unless a frame is drawn while it loads.
- **Every shader that was defined is kept** while the window is open.

## How it was chosen

Three designs were made apart from each other, against a rubric that was written before any of them was done. Two of them arrived at the same shape.

| Design | Runs the shader | Result |
| --- | --- | --- |
| 1 | In each renderer. A part of GLSL is translated to WGSL in the core | Best for speed on a card: 60 sprites were one draw with `Gpu`. But the project would keep a compiler of its own (409 lines, without matrices, `while` and arrays), and every renderer has to be changed. It ran with Canvas and Gpu only |
| 2 | On one hidden canvas, with one sheet for the page | The same shape as 3. It copies its sheet in every frame |
| 3 | On one hidden canvas, with sheets for each surface | **The base.** The least new surface, and nothing runs while no number changes |

What was taken from the others:

- **From 2:** uniforms are given by their kind and not by a value, so a number that is left out does not compile, and a picture can become a kind later. And a wrong shader that no sprite uses is reported once.
- **From 1:** the way to go if the copy turns out to be dear on some card.

Also considered:

| Shape | Why not |
| --- | --- |
| Props `flash`, `outline` and `dissolve` | A game cannot write its own, which is what U13 asks. They can come later as ready shaders |
| A shader in GLSL and in WGSL | Each effect is written twice and has to be kept alike |
| A shader of TypeScript calls that prints both | A loop and an `if` need words of their own, so it is a second language to learn |
| One bitmap for each sprite, and no sheet | 400 sprites took 161 ms against 55 |

## What was checked

In Chromium with SwiftShader, by tests that stay in the repository:

- **Pictures.** A scene with flash, outline, dissolve, `opacity`, a mirror, a turn and two clips that fade runs with `Pixi`, `Vgpu` and `Gpu`, and each is compared with `Canvas` as the other scenes are.
- **Alpha.** A PNG with every alpha from 0 to 255, loaded with `Asset.texture`, looks the same through a shader that changes nothing, in all four.
- **Uploads.** Each change of a number is seen, also one from when the sprite was too small to be drawn. A picture that stays is put on the card once.
- **Losses.** All four have the shader again after the hidden context was lost.
- **Mistakes.** All of 7 and 8, a browser without WebGL 2, a picture that is too large and one from another site.
- **Types.** The code above compiles in strict mode, and the wrong calls do not.

By hand, on the real card of [the cost](#what-it-costs) in Chrome: flash, outline, dissolve and `opacity` with `Pixi`, `Vgpu` and `Gpu`. No color is more than 1 of 255 from the canvas. Not checked: a slower card, Firefox and Safari beyond what the browser jobs of the repository run, a phone, `display-p3`, and how each driver words a shader error.
