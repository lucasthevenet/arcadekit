# Depth: far surfaces keep apart, and a mark says that it lies on top

Status: **built.** This is I19 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973), and the guides teach it [for gpu](../../apps/docs/src/content/docs/guides/gpu.md) and [for three.js](../../apps/docs/src/content/docs/guides/renderers.md#lay-a-mark-on-the-ground). "Before" below is fe83f91. Numbers are measured unless they are marked as cited or *inferred*. The card is SwiftShader, a card in software, unless a number names the RTX 5090. That one ran in Chrome 159 on Windows.

## In short

1. `@arcadekit/gpu` keeps depth the other way round: 1 where an eye begins to see and 0 where it ends. It is always so. There is no option, and no public type shows it. A game changes nothing.
2. `Gpu.thing` takes `above`, and so do `Draw3D.Box`, `Sphere` and `Plane`. The ground has none, its stripes have 1 and the stains on them have 2.
3. `above` counts steps, from 0 to 8, and is no length. The renderer knows how large a step has to be at each distance. A game cannot know that.
4. `above` decides only what is seen. Places, sorting and shadows stay as they are.
5. Neither adds a pass or a buffer to a frame. A step is a setting of the pipeline and one addition for each corner of a thing that has `above`. The turn changes the sign in two functions of the shaders.

## The cause

Three errors add up, and each needs its own answer.

| Error | How large it is | What helps |
| --- | --- | --- |
| Depth is a float just below 1 for all that is far away. Floats there are 6e-8 apart | `distance² · 6e-8 / near`. That is 60 cm at 1000 m with `near` at 0.1 | The other way round, far things lie near 0, where floats are finest |
| The card moves each corner to a place that it can draw, and keeps the depth of the old place. SwiftShader has 16 such places along a pixel, and Vulkan [asks for no more](https://docs.vulkan.org/refpages/latest/refpages/source/Required_Limits.html) | A part of what the depth changes from one pixel to the next. It is large at a flat angle and with a wide lens | `above` |
| Two sheets in one plane have other corners, so their depths are rounded in other ways | A few steps of a float | `above` |

The second one is easy to miss. The first measurements used a lens of 0.05, which is a telescope, and with it reversed depth alone looks almost perfect. With a lens of 0.9 it does not:

| Two walls, image 960 by 640, lens 0.9 | Before | Reversed | Reversed, and `above: 1` on the front one |
| --- | --- | --- | --- |
| 1 cm apart, 50 m away | 0 | 0 | 0 |
| 3 cm apart, 200 m away | 14.0% | 0 | 0 |
| 1 cm apart, 200 m away | 56.9% | 0.2% | 0 |
| 30 cm apart, 1000 m away | 31.7% | 0 | 0 |
| 10 cm apart, 1000 m away | 48.1% | 0 | 0 |
| 3 cm apart, 1000 m away | 65.8% | 1.9% | 0 |
| 1 cm apart, 1000 m away | 59.2% | 17.1% | 0 |

The numbers are the share of pixels of the front wall that show the one behind it, over 12 views from up to 70° to the side. The last column was run at 240 by 160, where the errors are larger.

The same walls on the RTX 5090:

| Two walls, image 960 by 640, lens 0.9 | Before | Reversed | Reversed, and `above: 1`, at 240 by 160 |
| --- | --- | --- | --- |
| 1 cm apart, 200 m away | 52.9% | 0 | 0 |
| 10 cm apart, 1000 m away | 60.3% | 0 | 0 |
| 1 cm apart, 1000 m away | 74.6% | 0 | 0 |
| 1 mm apart, 1000 m away | 81.2% | 4.9% | 0 |

That the rest comes from the corners is tested. An image that is four times as large has pixels that are four times as small. After the turn, 10 cm in the small image loses 2.7% and 3 cm in the large one 1.9%. Before the turn the size of the image makes no difference. The RTX 5090 loses less after the turn, as a card with finer places would.

## The API

```ts
// @arcadekit/gpu, ThingOptions
/**
 * For what lies on something else at the same place, such as a mark on the ground: what has more is seen, wherever the eye
 * is. A whole number of steps from 0 to 8, and 0 is the default. So give the ground nothing, its stripes 1 and the stains on
 * them 2.
 *
 * Only which one is seen changes, and not where a thing is, how it is sorted or what shadow it throws. It also shows
 * through what is in front of it by less than about so many pixels of the image, so give no more than it needs.
 */
readonly above?: number

// @arcadekit/three, Three.Shape, which Draw3D.Box, Sphere and Plane take
readonly above?: number
```

Anything else is a `RangeError` in both packages: `` `above` counts steps, a whole number from 0 to 8, and this is 0.01. It is no length ``. Somebody who thinks that it is a length finds out at once.

In three.js it can be bound like any other prop. In gpu it is fixed when the thing is made, as `blend` is, because it belongs to the pipeline.

## What a game writes

| A game wants | It writes |
| --- | --- |
| Walls and fences far away | Nothing |
| Stripes on a road, and stains on them | `Gpu.thing({ each: world.stripes, shape, above: 1, color })`, and `above: 2` for the stains |
| Tracks that let the ground through | `Gpu.thing({ each: world.tracks, shape, blend: "multiply", above: 1, color })` |
| The same in three.js | `Draw3D.Plane.add("Mark", { rotation: [-Math.PI / 2, 0, 0], above: 1 })` |
| A poster 1 cm before a wall that is seen from a kilometer | `above: 1` on the poster |
| A marker that is seen through walls | A second eye, see "What is left out" |

## Which shapes

The issue says "a depth offset on shapes". In three.js `Shape` is the name of the props of a box, a sphere and a plane. In gpu a shape is what every `Gpu.thing` has.

| | Has it | Why |
| --- | --- | --- |
| Every `Gpu.thing`, also with rows of a shader, given meshes, `corner` and `blend` | Yes | A game cannot reach the pipeline |
| `Draw3D.Box`, `Sphere`, `Plane` | Yes | A game cannot reach their material |
| `Draw3D.Mesh`, `Instances`, `Model` | No | The material belongs to the game, which can set `polygonOffset` on it. Nodes can share a material, so writing into it would change the others |
| `Draw3D.Particles` | No | They face the camera and lie on nothing |
| `Draw2D` | No | It has no depth |

## How it behaves

1. **Two things with the same number** in one plane flicker, as before. Give each layer its own.
2. **From everywhere.** Straight on, from the side and along the ground, with and without perspective, with hard, smooth and shifting edges.
3. **What lets light through** is held against the depth of solid things, so a stain on the ground needs a step. Between each other such things go by sorting, and `above` has no say in that.
4. **What stands on a mark** loses pixels at its foot. With perspective that is about one row for each step:

   | `above` | From 1.7 m high | From 30 m high | Without perspective, `far` 2000 | Without perspective, `far` 20000 |
   | --- | --- | --- | --- | --- |
   | 1 | 1 row | 1 | 1 | 1 |
   | 2 | 2 | 2 | 2 | 2 |
   | 8 | 8 | 6 | 7 | 7 |

   The RTX 5090 gives the same table. A mark that runs on below the eye as one piece costs up to 9 rows with 8 steps there, and 3 with 2.

   Without perspective a part of the step is a share of `far`, one millionth of it. With `far` at 5000 that is 5 mm.
5. **Shadows.** The map of a sun has the true places. With the steps in the map too, boxes under a low sun put themselves in the shade. A test keeps that out.
6. **A sun and then a camera for one eye.** `Look` may change from one to the other while the pipeline stays. So all eyes are reversed, suns too, and there is no exception.
7. **`away`, `point` and `behind`** give distances as before. Of a thing with `above` they read a place that is nearer by the size of its steps.
8. **`far` without an end.** Rows are sorted by the near plane of the eye and no longer by the depth in its matrix. That depth becomes 0 for every row when `far` is more than about 1e16 times `near`. A test goes to 1e20.
9. **A wireframe in three.js** does not change with `above`, because WebGL has no offset for lines.
10. **`Mat4.perspective`** still goes from 0 to 1. It is public, and other renderers use it. The gpu package turns it around for itself.

## State

`ThingNode` has one more field, `above: number`. The numbers of an eye have a place that was always 0, `at.w`. It now holds how large the constant part of a step is for that eye. No buffer or bind group changes.

| State | Owner | Written |
| --- | --- | --- |
| Which layer a thing is | The game | In gpu when the thing is made. In three.js whenever a prop changes |
| What a step means to a card | `lifts` in `eyes.ts`, `depthBiasSlopeScale` in `device.ts`, and two lines in `materials.ts` | In the code |
| Which way depth runs | `eyes.ts`. The clear value, the comparisons and the sampler follow it | In the code |

## What changes in each file

| File | Change |
| --- | --- |
| `gpu/eyes.ts` | `reversed` turns the lens of a camera around, `sunNumbers` has the other sign, and the far end in `backOf` is 0. The near plane comes first in `planes`. `lifts` is the constant part of a step |
| `gpu/device.ts` | `greater` and `greater-equal`. The slope part of a step, for each thing in an eye with colors |
| `gpu/plan.ts` | The vertex shader of a thing with `above` adds the constant part to the depth, in an eye with colors |
| `gpu/memory.ts` | Depth is cleared to 0. The sampler compares with `greater-equal` |
| `gpu/declare.ts` | `seenIn` reads 0 as "nothing there". `lit` adds its margin instead of taking it off. `above` is checked |
| `gpu/sorted.ts` | How far away a row is comes from the near plane |
| `gpu/types.ts`, `three/materials.ts` | `above`, in three.js as `polygonOffset` |
| Both guides, README of three, changeset | How to use `above` |
| Tests | `gpu-depth.test.ts` and `above.test.ts` are new. No old test had to change |

## How large a step is

In gpu it has two parts, and each answers one of the errors in "The cause":

- **The slope part** is `depthBiasSlopeScale: 1`, as much as the depth changes to the next pixel.
- **The constant part** is added in the vertex shader. With perspective it is 1/16,384 of how far away something is, so 6 cm at 1000 m. Without perspective it is a millionth of how far the eye sees.

In three.js `polygonOffset` gets -1 and -2 for each step. Those are other numbers, because its depth has steps that are equally large everywhere.

The slope part comes from 240 random scenes:

| Slope part | Lost in scenes seen from the side |
| --- | --- |
| 1/4 | 2 of 96, up to 67% of the mark |
| 1/2 | 1 of 96, 14% |
| **1** | 0 of 96, and 0 of 120 in each of two later runs |

The constant part comes from 300 more. They ran on the prototype of design C, which has the same two parts:

| Constant part, at slope 1 | Lost | Pixels that show through a box on the mark, without perspective |
| --- | --- | --- |
| None, and no slope part | 254 of 300 | 8 |
| **1/16,384 and 2^-20** | 2 of 300 | 1249 |
| Four times that | 2 of 300 | 1578 |

One of the two is far from the origin, see "Limits". The other loses less than 0.05% of its mark.

**Why not `depthBias`.** The first version of this design used `depthBias: 256` for the constant part, and on SwiftShader nothing was wrong with it. For a float format [it counts](https://gpuweb.github.io/gpuweb/#abstract-opdef-biased-fragment-depth) in steps of a float at the nearest depth of the triangle. Direct3D [adds it after it cuts triangles at the near plane](https://learn.microsoft.com/en-us/windows/win32/direct3d11/d3d10-graphics-programming-guide-output-merger-stage-depth-bias). A long mark that passes below the eye then has its nearest depth close to 1, and all of it gets the step of that depth. On the RTX 5090 it showed through the foot of a wall that stands on it:

| One long mark, on the RTX 5090 | `depthBias: 256` | In the vertex shader |
| --- | --- | --- |
| 1 step, eye 10 m high, wall 200 m away | 3 rows | 1 |
| 1 step, eye 30 m high, wall 1000 m away | 31 | 2 |
| 2 steps, eye 30 m high, wall 1000 m away | 49 | 3 |
| 8 steps, eye 10 m high, wall 200 m away | 20 | 8 |
| 8 steps, eye 30 m high, wall 1000 m away | 49 | 9 |

SwiftShader gives 1, 1, 2, 8 and 8 rows for both. So CI cannot see this error. The test "Gpu shows a long mark that passes below the eye through no more than the foot of a wall" is there for a run on a real card, with `CARD=real`.

## Limits

- **A ground of one large square.** The card works out depth from the corners of a triangle, and a corner that is far away or behind the eye makes that rough. For an eye 1.7 m high, one step held on squares of up to 400 m, in 24 of 24 places. At 700 m it failed in 6, and two steps in 1. That is SwiftShader. On the RTX 5090 one step held up to 2000 m, the largest that was tried. Cut the ground into tiles of up to 200 m. The guide says so.
- **Far from the origin.** The places of rows are floats, so two sheets that should share a plane do not quite. A road 10 km away held. One random scene at 2.8 km lost 55% with every size of a step.
- **Rows of one thing** share its steps. Cards that lie on each other in one list have to be a little apart.
- **`@arcadekit/three` keeps its depth as it was.** Surfaces that are only close still flicker there far away. A larger `near` helps, and so does `above`.
- **three.js still has a constant part from the card**, because `polygonOffset` is all that a material can set. Its depth has steps that are equally large everywhere, so where a triangle is cut should make no difference (*inferred*).

## What is left out

- **Reversed depth in three.js.** The issue asks for it in the gpu renderer. `WebGLRenderer` has [`reversedDepthBuffer`](https://threejs.org/docs/pages/WebGLRenderer.html), which needs `EXT_clip_control`. But `RenderGraph` hands the raw depth to a game, and shaders of a game can write their own. Both would turn around without a word. It could be a setting that is off by default, as an item of its own.
- **pixi and vgpu.** pixi draws no depth here, and with vgpu a game makes its own pipelines.
- **A marker over solid things**, which the design of transparency left to this item. A game can do it from outside, with an eye that sees only the marker and `Gpu.paint` that lays its image over that of the camera. A test shows it. It costs one more image.
- **Steps below 0.** They are not needed when the ground has none, and with depth reversed a ground could fall below the value that means "nothing there" at its far end (*inferred*). They can be allowed later without breaking a game.
- **Steps for each row, or from a number in `given`.** They belong to the pipeline.

## How it was chosen

Three designs were made apart from each other, each with a prototype and tests. The questions they were compared by were written down before. Then all three painted the same 33 scenes, and random scenes were run with other sizes of a step. A fourth run, which had made none of them, read all the code. It picked the same base. All runs used models of one vendor, so a mistake that they share would not show. One came out only at the end: all three said that walls 1 cm apart hold at 1000 m, because the test that they were given had a lens of 0.05.

| Design | What it did | Verdict |
| --- | --- | --- |
| **B** | `depthOffset`, any number, with a constant of 1024 and slope 1 | **The base.** The smallest change, no shader code, and the only one that sorts with an endless `far` |
| **A** | `nearer`, whole numbers from 0 to 8, with 16 and slope 1/4 | From it come the whole numbers, the limit, the message, and tests for `lit`, for `backOf` and for `blend` at the same depth. Its step is too small for some views from the side |
| **C** | `above`, a number or `"solid"` for a marker over everything. The constant part is a share of the distance in the vertex shader | From it come the name, the road with cars in the tests, and later its constant part, a fourth as large. `"solid"` is left out, because a second eye does it |

Changed after that: the constant part, from `depthBias` to the vertex shader, after the run on a real card. Also the claims about far walls.

Also not taken:

| Alternative | Why not |
| --- | --- |
| A distance in meters | The easiest to explain. But 1 cm lost nothing at 50 m, 62% at 300 m and 89% at 1000 m. A game would have to know how far away it is seen from |
| The order in `sees` decides for solid things too | A game would write nothing. But the 40th thing took 29 rows of pixels from a man in front of it, and a list that never mattered for solid things would matter in every game |
| The two raw numbers of the card, as in [three.js](https://threejs.org/docs/pages/Material.html) | They mean something else for each format of depth. Every game would look for them alone, and find them on one card |
| Only a constant, or only a slope | Each loses marks in the tests, see "What was checked" |
| Depth as a logarithm, written for each pixel | The card can no longer skip hidden pixels before it shades them |
| An option to turn the reversal off, or only for cameras | Nobody would want it off. A map of shadows takes both kinds of `Look` |
| Reversing `Mat4` | It is public, and other renderers use it |

## What was checked

| Check | Result |
| --- | --- |
| All of `browser-gpu` and `browser-gpu-weak`, with 19 new tests | 97 of 97 pass on each. No old test had to change |
| The same on the RTX 5090, without the test of the long mark, which came later | 189 of 192 pass, all new ones among them. The 3 that fail also fail without this change, see below |
| `above.test.ts` of three.js on the RTX 5090 | 2 of 2 pass |
| All browser tests of `packages/three`, `packages/vgpu` and `packages/pixi` | 147 of 147 pass, 2 of them new |
| All browser tests in `test/browser` | 783 tests. Two in core failed on timing while two other suites ran, and pass when they run alone |
| Unit tests of gpu and three, types, docs build, `sabotage:check` | Pass |
| Which version | The rows above are from what is built, except for the runs on the RTX 5090. Those, and the next two rows, are from prototypes with the same rules. The next two had `depthBias` |
| The new tests on the code before | 9 of 18 fail in gpu. The others guard what a wrong turn could break: shadows, motion, sorting, the marker |
| Twelve rules broken on purpose, see below | Each is caught by at least one new test |
| Four more, on the new constant part | Three are caught: none of it, the wrong sign, and the slope part in the map of shadows. The constant part in that map is not. It is so small there that nothing changes |

The rules were: no constant part, no slope part, a half and a quarter of it, steps in the map of shadows, `lit` with the wrong sign, the far end in `backOf`, `greater` for `blend`, a sun that is not reversed, a camera that is not, sorting by the depth in the matrix, and any number for `above`.

`measure.test.ts` next to this file prints the numbers for walls, for large squares and for the foot of a wall.

"surface tint samples the configured background in linear color" failed once while four suites ran at the same time. It passes alone, with and without this change.

On the RTX 5090 two old tests fail, with and without this change, and one of them on both sets of limits. "Gpu measures what a picture costs the card" expects its long picture to take three times as long as an empty one, and this card is too fast for that. "Gpu names the list that has outgrown the card" expects room for 256 images, and this card probably has more (*inferred*).

**Not checked:** a card of AMD, Intel, Apple or a phone. Also Firefox, Safari, a real game, and the time of a frame, which should hardly change (*inferred*).
