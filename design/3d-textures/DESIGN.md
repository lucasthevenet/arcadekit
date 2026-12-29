# Pictures on 3D shapes: say how large one is, not how often it repeats

Status: **built.** This is C18 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973), and [the guide](../../apps/docs/src/content/docs/guides/renderers.md#put-a-picture-on-a-shape) teaches it. All numbers were measured with three 0.187 in Chromium, which paints on the processor here.

## In short

1. `Draw3D.Box`, `Sphere` and `Plane` take a `map`. `Three.texture("/crate.png")` is an asset for it, as `Three.gltf` is for a model.
2. `tile` says how large one picture is, in the units of `scale`. So one number fits a floor, a wall and every side of a platform.
3. `scroll` says how far the picture has moved, in the same units. It is a distance and no speed, so the game counts it. A crate on a belt moves by the same number, and a frozen match stands still.
4. Clear parts are cut out. `alpha: "blend"` mixes half-clear parts with what is behind them.
5. Without a value, `map` is still loading, and the shape is not drawn. `Draw3D.Particles` does the same.
6. Only `@arcadekit/three` changes. A shape without a `map` looks as before.

![A crate, a floor and a wall, a platform, a belt under water, twenty boxes, and a fence with a clear film](look.png)

Each of these is one of the calls below.

## The cause

A shape had a color and no picture. A game that wanted a crate had to build a geometry and a material for `Draw3D.Mesh`, load the image, and dispose of all three.

That way also has traps. `Asset.texture` loads an `ImageBitmap` for `Draw2D`. In a `T.Texture` it is upside down, and red that is half clear over black comes out as 64 and not 128. three.js can fix neither for a bitmap after it has been decoded. Then `repeat` belongs to the texture, so the three kinds of side of a platform cannot each have their own.

## The API

```ts
// @arcadekit/three: the props of Draw3D.Box, Sphere and Plane, and of h.box, h.sphere and h.plane
export interface Shape extends Transform {
  /** The color of all of it. With a `map` it tints that, so leave it out to see the picture as it is. */
  readonly color?: number
  /**
   * The picture on each face, such as what `Node.load(Three.texture("/crate.png"))` gives. Without a value it is still
   * loading, and the shape is not drawn. A texture that you made stays yours, with its own settings.
   */
  readonly map?: T.Texture | undefined
  /**
   * Repeat the picture over each face, from its lower left corner. This is how large one of them is, in the units of
   * `scale`: how wide, and as high as keeps its proportions, or the width and height. Around a sphere it is made to fit a
   * whole number of times. Without it, one picture is stretched over each face.
   */
  readonly tile?: number | readonly [width: number, height: number]
  /**
   * How far the picture has moved over each face, to the right and up as you look at it, in the units of `scale`. It
   * comes in again on the other side. This is a distance and no speed, so bind it to a state that the game adds to.
   */
  readonly scroll?: readonly [right: number, up: number]
  /**
   * What the clear parts of the `map` do. With `"cut"` a pixel is there or it is not, which is right for leaves and fences,
   * because they then also hide each other. With `"blend"` half-clear parts mix with what is behind them, as an `opacity`
   * below 1 does for all of it. It is `"cut"` unless this says otherwise.
   */
  readonly alpha?: "cut" | "blend"
  // lit, roughness, metalness, emissive, opacity and wireframe as before
}

export interface TextureOptions {
  /** Hard pixels, for pixel art. Otherwise they blend. Smaller sizes are used from afar either way. */
  readonly pixels?: boolean
}
/** A picture for a shape, for `Draw3D.Particles` and for a material of your own. The asset store owns it. */
export function texture(url: string, options?: TextureOptions & Asset.Options): Asset.Ref<T.Texture>
```

These are four props and not one object, because every prop of a node can be bound by itself.

## What a game writes

`planks` and the others are `Three.texture(…)`, made outside of the nodes. `map` is `yield* Node.load(…)` of one.

| A game wants | It writes |
| --- | --- |
| A crate | `Draw3D.Box.add("Crate", { map, lit: true })` |
| A floor | `Draw3D.Plane.add("Floor", { map, tile: 2, scale: 40, rotation: flat })` |
| A wall with the same tiles | `Draw3D.Plane.add("Wall", { map, tile: 2, scale: [12, 3, 1] })` |
| A platform | `Draw3D.Box.add("Platform", { map, tile: 1, scale: [8, 0.5, 3] })` |
| A belt | `scroll: Effect.map(Node.between(belt.moved), x => [x, 0])`, with `moved` a state that the game adds to in `Node.process` |
| Pixel art | `Three.texture("/grass.png", { pixels: true })`, once |
| A fence | Only a `map`. To see it from both sides, add a second plane that is turned by `Math.PI` |
| A film on a window | `{ map, alpha: "blend" }` |
| Another picture at night | `map: Effect.flatMap(night, night => night ? dark : bright)`, with both loaded |
| Another file when one fails | `Three.texture("/hero.webp", { fallback: "/hero.png" })` |
| A canvas | Its own `T.CanvasTexture`, with the color space and wrap modes that it wants |

These do not compile: a bitmap of `Asset.texture`, a ref that is not loaded, and a single number for `scroll`.

## How it behaves

1. **Size.** `tile: 2` with a picture of 128 by 64 is 2 wide and 1 high. On a box each face goes by its own two sides. When `scale` changes, the tiles keep their size and more of them come in. A cut tile is at the top or the right.
2. **A sphere.** Its face is as wide as the way around it. The width of a tile is rounded so that a whole number fits, which leaves no seam. On a flat one the way from pole to pole leads over the rim, and counts as about that long. The picture gets narrow at the poles.
3. **Scrolling.** Do not wrap the number, because `Node.between` would run back through the wrap. The shape takes whole tiles off by itself, and is still exact at 2^40 units. No move uploads anything or compiles a shader, and neither does the first.
4. **Direction.** Plus is right and up as you look at a face. `offset` of three.js goes the other way and counts pictures, so this prop has another name. On a box each face has its own right, so give the top of a belt a plane.
5. **Clear parts.** A pixel that is less than half there is not drawn, and all others are solid. So the order does not matter, and a shadow has the holes. When the shape fades, all that is there fades evenly, and what is cut stays cut. Its shadow keeps the same holes.
6. **The rim.** On an axis where the picture fits once, it ends at its rim. Otherwise a line of the grass at the bottom of a fence shows above its top. Each axis goes by itself, because a fence repeats to the side and not up.
7. **Loading and failing.** The shape comes with its picture. If the file cannot be loaded, the page stops with the `Asset.LoadError`, as for every asset that a drawing asks for.
8. **Wrong props.** A `tile` that is not above 0 and a `scroll` that is not finite are a `RangeError`. If your own texture is clamped on an axis that has to go on, a `TypeError` says what to set. With a `scroll` that is both.
9. **From afar.** Smaller sizes are made, also for pixel art, so a floor does not flicker. Fine black and white mixes to 188, as light does.
10. **Lost context.** The pictures come back by themselves.

## Who owns what

| What | Owner | Gone |
| --- | --- | --- |
| The bitmap and texture of `Three.texture` | The asset store. All nodes that load one ref share them | When the store evicts it |
| The same texture with other wrap modes | The first texture | With it |
| A `T.Texture` of the game | The game. The shape never writes to it | When the game disposes of it |
| How far a belt has moved | The game or the page, in a `Node.state` | By their own rules |
| The UVs | The shape, which has its own geometry already | With the shape |

**Why the UVs.** The shape writes `tile` and `scroll` into the corners of its own geometry. So no texture is cloned, and twenty boxes with twenty tilings share one on the card.

**Why more than one texture.** In three.js the wrap mode belongs to the texture. So a loaded picture has up to three more versions: beyond the rim to the sides, up, and both. Each is made when a shape first needs it.

A shape with a `scroll` uses the one for both from the start. If that depended on the number, the first move from 0 would upload the picture again in the middle of the game.

## What changes in each file

| File in `packages/three` | Change |
| --- | --- |
| `src/textures.ts`, new, 80 lines | `texture`, and the versions of a loaded picture. It decodes with `imageOrientation: "flipY"` and `premultiplyAlpha: "none"` |
| `src/shapes.ts`, new, 78 lines | The geometry, UVs and material of a shape. It takes over the case `Box`, `Sphere`, `Plane` of `item` |
| `src/materials.ts` | The new props, `map`, `alphaTest`, and when a shader has to be compiled again. A cut shape fades by a blend with a constant alpha |
| `src/Three.ts` | `item` calls `shapeOf`, and the module exports the new names |
| `src/Draw3D.ts` | Only the doc of `Particles.map`, which says how to load one |
| `test/browser/textures.test.ts`, new | 16 tests that read pixels, uploads and what is on the card |
| README, the guides `renderers`, `assets` and `particles` | How to use it. For leaves, the README no longer needs a material of the game's own |

## Limits

- **A dark rim.** Many tools save clear pixels as black. The rim of a leaf then gets dark over white: 188 when cut and 221 when blended, where 255 is right. The loader can fix that later without a change of the API. Giving clear pixels the color next to them brought all four cases to 255. It took 53 ms and not 10 for a picture of 1024 by 1024, on the main thread, so it is not in the first version.
- **Thin things vanish from afar.** A wire that takes one pixel in four of the picture was gone when seen from far away. The smaller sizes mix it with what is clear beside it, and that is less than half there. With `alpha: "blend"` it should only get faint, which was not measured.
- **A blended picture** casts the shadow of its whole face, also where it is clear.
- **Memory.** A picture is on the card once for each way in which it goes on, so up to four times. The store counts it once. A `scale` that grows past one tile uploads one more.
- **A blended picture that scrolls** goes on beyond its rim on both axes. If its lower edge has another color than its upper one, a faint line can show.
- **Two decodes.** A file that `Draw2D` and a shape both show has two refs.
- **Units.** `tile` goes by the `scale` of the shape. A group around it with a scale enlarges the tiles too.
- **One side.** A plane is not seen from behind, as before. A prop for that is a change of its own.
- **One picture for all faces** of a box. Use planes for others.
- **Colors only.** There are no normal or roughness maps. They can share the UVs later.
- **`Draw3D.Mesh` and `Draw3D.Instances`** have UVs of your own, so `tile` and `scroll` do not reach them. `Three.texture` works in their materials.
- **`tile` without a `map`** compiles and does nothing.
- **Cost.** The script for a frame with 1000 boxes took 6.5 to 6.6 ms when they stood still and 7.5 to 8.4 ms when all scrolled. These are the medians of three runs of the prototype.
- **Phones.** Cutting out may be slower there than a solid picture, because the card cannot skip hidden pixels as early. This is a guess.

## What others do

- **Godot** multiplies and adds to the UVs with [`uv1_scale` and `uv1_offset`](https://docs.godotengine.org/en/stable/tutorials/3d/standard_material_3d.html). Tiles of one size on every side need `uv1_triplanar`, which reads the texture more often.
- **Babylon.js** counts repeats with `uScale` and `vScale`. For tiles of one size it has a mesh of its own, [`CreateTiledBox`](https://doc.babylonjs.com/features/featuresDeepDive/mesh/creation/set/tiled_box/) with a `tileSize`.

Both need a second way for a platform. Here the size of a tile is the only way.

## How it was chosen

| Design | Why not |
| --- | --- |
| **`map` takes what `Asset.texture` loads** | Built once, and the strongest one. A game knows that asset already. But the colors have been multiplied by alpha, so the shader of three.js has to be patched. Fine patterns are then too dark from afar, 128 and not 188 |
| **`repeat` and `offset`, as in three.js** | A game divides the size of each wall by hand, and a platform needs three numbers |
| **A speed, such as `scroll: { speed: 2 }`** | Then the renderer has a clock. It goes on while the match is frozen, and what lies on the belt slips |
| **`scroll` in pictures** | Built once. The belt then has to divide its units by its `tile` |
| **A clone of the texture for each shape** | Built once. A texture of a render target came out black, and a canvas made a new texture for each repaint |
| **One object, `map: { texture, tile, scroll }`** | It rules out a `tile` without a `map`. But then a scroll cannot be bound by itself |
| **Blending by default** | Leaves then never hide what is behind them, and their order shows |
| **`Three.canvasTexture(canvas)`** | Built once, and left out. A game can make a `T.CanvasTexture` in two lines. It can come later |

### Where the parts come from

Three designs were made apart from each other, each with a prototype. The questions they were compared by were written down before. A fourth run, which had made none of them, ran the same probe on all three and gave 18, 26 and 22 points of 30. Its base was mine too. All runs used models of one vendor, so a mistake that they share would not show.

| Part | From |
| --- | --- |
| `Three.texture`, tiles in the UVs, each axis by itself | The second, which is the base |
| `scroll` decides by being there, so no first move uploads | The first |
| The name `scroll`, and that a cut stays while the shape fades | The third |
| `alpha: "cut" \| "blend"` | The first and the third. The base had `transparent: true` |

All three came to `tile` as a size, a counted scroll, cutting by default and `undefined` as loading, each by itself.

### What the build changed

A fresh reader went through the prototype before it was merged, and found four faults. Each has a test now.

| Fault | Now |
| --- | --- |
| The limit of the cut went down with `opacity`. A part that is 0.6 there jumped from 255 to 150 at the first step of a fade | The limit stays, and the shape fades by a constant alpha |
| For the same reason the shadow of a fading fence filled up | It keeps its holes |
| A video after a still was too bright, 188 and not 128 | Every new picture asks for its own shader. three.js keeps those that it has |
| On a flat sphere the way from pole to pole was far too short, 1.57 and not 4.29 | 3.93 |

## What was checked

| Check | Result |
| --- | --- |
| Browser tests of `packages/three` | 54 of 54 pass, 16 of them new |
| `test/browser/renderers.test.ts` | 12 of 12 pass |
| Unit tests, and the types of tests and adapters | 1738 of 1738 pass, and no error |
| The probe of the judge, again on what was built | The first move of a scroll uploads nothing, and a part that is 0.3 there stays away while the shape fades. The base failed both. Of the rest only the dark rim is off |
| The calls in the table, and the example of the guide | They compile, and four wrong calls do not |
| 18 faults put into the prototype on purpose | Its tests caught 14. The four others are caught now |

**Not checked:** a real graphics card, phones, Firefox and Safari.
