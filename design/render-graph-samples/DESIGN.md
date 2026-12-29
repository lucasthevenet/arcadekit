# Smooth edges in a render graph: the source says how many samples it takes

Status: **built.** This is C26 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973), and [the guide](../../apps/docs/src/content/docs/guides/lighting.md#smooth-the-edges) teaches it. "Today" below is fe83f91, the version before it.

## In short

1. `RenderGraph.panel` and `RenderGraph.surface` take `samples`, as the issue asks. `samples: 4` makes edges smooth.
2. The default is 1, so no game changes its picture or its cost.
3. `shader` refuses `samples`, also when it comes from a spread. A shader fills its whole image and has no edges.
4. `antialias` keeps its meaning. It smooths what is drawn right on the canvas.
5. **To hand the number to three is not enough.** An empty surface would keep its last picture, and some cards would show black. `passes.ts` handles both.
6. **An outline from depth can get a thin rim.** The guide says how to draw one without it.

![A mill with its edges, above without and below with an outline](look.png)

Above: no graph with `antialias`, a surface graph with `antialias` today, and the same graph with `samples: 4`. Below: an outline on the nearer side with 1 sample, the same with 4 and its rim, and an outline on both sides with 4.

## What a game writes

```ts
const world = RenderGraph.panel({ samples: 4 })                       // One camera
const picture = RenderGraph.surface({ samples: 4, hdr: true })        // Everything on the canvas
const chosen = RenderGraph.surface({ samples: preset.antialias ? 4 : 1 }) // From `Quality.presets`
```

## Public types that change

```ts
export interface SourceOptions extends TargetOptions { readonly samples?: number }  // New
export function panel(options?: SourceOptions): Panel                               // Was TargetOptions
export function surface(options?: SourceOptions): Color<"surface">                  // Was TargetOptions
export function shader(options: TargetOptions & { …; readonly samples?: never })    // `never` is new
```

- **A whole number from 1 on.** Anything else is a `RangeError` where the source is made, as for `scale`. That includes 0, because a pixel has at least one sample.
- **No list such as `1 | 2 | 4 | 8`.** Only the card knows its counts, so the number is a request.
- **`never` on `shader`** is there because `shader({ ...options })` compiled without it and did nothing.

## Data shape

| State | Owner | Written |
| --- | --- | --- |
| `samples` that the game asks for | `Source` in `passes.ts`, frozen | Once, by `panel` or `surface` |
| Samples that this card gives | `open()` in `passes.ts`, one for each canvas or bound camera | At its first draw. A lost context makes a new one |
| Whether a surface drew anything | Nobody. The callback of `Three.ts` returns it | |

## What happens in a frame

1. At the first draw, `samplesOn` asks the card for its counts. It takes the least one from `samples` on that color and depth both have, or else the most.
2. The source is cleared and the layers are drawn into it, as today.
3. Three copies the samples into the texture at the end of each `renderer.render`, so once for each layer. It copies the depth only if a shader reads it.
4. If a surface had nothing to draw, `passes.ts` draws an empty scene. Without that the cleared samples never reach the texture.
5. The shaders read the same textures as today.

**Why step 1 asks for both formats.** Three only knows `MAX_SAMPLES`. [EXT_color_buffer_float](https://github.com/KhronosGroup/OpenGL-Registry/blob/main/extensions/EXT/EXT_color_buffer_float.txt) lets a card have fewer counts for half-float color, or none. A card also refuses an image whose color and depth have different counts. Both give a black picture.

## Each case

| Case | What happens |
| --- | --- |
| Color inside an image | The mean of light, so half white and half black gives 188 |
| Outer edge of a panel | Blends with the canvas as `antialias` does, so half gives 128. No dark rim |
| Depth | That of one shape, never a mean |
| `hdr` | Works, with the counts that the card has for it |
| `scale` | Samples are per pixel of the scaled image |
| Several layers | All are smooth |
| An empty drawing | Shows the `background` |
| A card with fewer samples, or none | It uses what it has, without an error. A game should not stop because of its edges |
| Resize, lost context | The source is made again with its samples |

| The game draws | `antialias` | `samples` |
| --- | --- | --- |
| Without a graph | Smooths everything | |
| A `surface` graph | Smooths nothing, and still costs | Smooths everything |
| A `panel`, and layers beside it | Smooths those layers | Smooths the panel |

## What it costs

Only a game that asks pays. These numbers are for `samples: 4`.

- **Memory**, computed: 66 MB more at 1920 × 1080, or 100 MB with `hdr`. That is for each canvas and each camera that is bound to a panel.
- **Time**, measured with design C below, in software, at 1280 × 720 with 12 lit boxes, two runs: 25 ms with 1 sample, 31 to 32 with 4, and 56 to 58 with `scale: 2`.
- **Time on a real card**, an RTX 5090 with Chromium on Windows. It is what the card itself took for a frame of 200 knots at 1920 × 1080. Each number is the median of 50, and a second run gave the same within 0.005 ms.

| | 1 sample | 2 | 4 | 8 | `scale: 2` |
| --- | --- | --- | --- | --- | --- |
| 8-bit color | 0.08 ms | 0.09 ms | 0.12 ms | 0.18 ms | 0.14 ms |
| `hdr` | 0.08 ms | not measured | 0.14 ms | 0.25 ms | not measured |

## Limits

- **An outline from depth stays a staircase, and can get a rim.** The color of an edge is a mean, and its depth is that of one shape. An outline that inks only the nearer side leaves the mixed pixels beside it: 87 of them around one turned square, and 0 with one sample. If it inks both sides of the step, all are covered, and the line is two pixels wide. The `outline` of our own tests inks the nearer side.
- **A cutout with `alphaTest` stays hard**, unless its material has `alphaToCoverage: true`.
- **Very bright `hdr` edges stay hard.** The mean is taken before a shader makes them darker.
- **A Quest headset may lose layers.** With the browser of Oculus and without `WEBGL_multisampled_render_to_texture`, three throws the samples away after each copy. Emulated, a surface with two layers then shows only the upper one. A headset probably has that extension, but none was tried. Try one before a game for Quest is told to use `samples` on a surface with layers.

## How it was chosen

Three designs were made apart from each other, each with a prototype. All three came to the same public API. A fourth run, which had made none of them, scored them by questions written down before, and looked for what all three missed. All runs used models of one vendor, so a mistake that they share would not show.

| Design | Verdict |
| --- | --- |
| **C** | **The base.** The strongest tests, with resize, lost context and exact edge colors, and a plain rule for an empty drawing |
| **A** | From it comes the least count that the card has. It also turned `antialias` off for a surface graph, see below |
| **B** | From it comes the rim of an outline. It passed the renderer through three more functions |

The judge found the spread into `shader`, the counts that differ between color and depth, and the lost layers. How to draw an outline without a rim was found while the three were put together.

| Alternative | Why not |
| --- | --- |
| `antialias` also reaches the graph | One switch and no trap. But games that set both today would pay 66 MB without asking, and outlines would get a rim. It can still become the default later |
| `antialias: true` on a source | Nobody could choose 2 on a phone or 8 on a strong card |
| `samples: 4` as the default | The same surprise after an update |
| `samples` in `TargetOptions` | The smallest change, but a shader would take a setting that does nothing |
| `scale: 2`, which works today | It shades four times the pixels |
| A shader that blurs edges, such as FXAA | It softens textures and text too. A game can write one today |

## Left to decide

**Should `Three.configure` turn `antialias` off for a surface graph?** It smooths nothing there and took 5 to 6 ms in software. I would not do it as part of C26. A game that keeps the renderer from `beforeRender` and draws over the finished frame would lose its smooth edges. The guide says to leave `antialias` off instead.

## What was checked

| Check | Result |
| --- | --- |
| Browser tests of the graph | 27 pass, 16 of them new |
| Renderer, resize and other browser tests of `@arcadekit/three` | Pass |
| All 1,727 unit tests, both type checks, the lighting e2e, the docs build | Pass |
| On an RTX 5090, which has 8, 4, 2 and 1 samples for both kinds of color and for the depth: the 94 browser tests of the graph, renderers and resize, the 22 others of `@arcadekit/three`, and the lighting e2e | Pass |
| Six rules broken on purpose: the empty drawing, the counts in three ways, the copy of the depth, and `samples` itself | Each fails at least one new test |

**Not checked:** a phone, a headset, a card that is not from NVIDIA, Firefox and Safari. Cards with fewer samples for one format than for another were only emulated in the tests.
