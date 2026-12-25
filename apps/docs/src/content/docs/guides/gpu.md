---
title: "Draw a world with WebGPU"
topics: [gpu, browser]
---

`@arcadekit/gpu` draws a game from three answers: what there is, who looks at it, and what it looks like. You hand over everything that exists now, in every picture. The renderer finds out what has changed, leaves out what nobody sees, and takes only the memory that this needs.

It is made for worlds with many things in them and for looks of your own. For lit boxes, glTF models or 2D shapes without a shader, [PixiJS and Three.js](/guides/renderers/) get you there sooner. This is its first version, and [some things are still missing](#what-it-cannot-do-yet).

```sh
pnpm add arcadekit@alpha @arcadekit/gpu@alpha effect
```

## A whole first game

This page shows 200 cubes that bob and turn, with the shadow of a sun, smooth edges and glow:

```ts
import { Effect, Schema } from "effect"
import { Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Camera3D, Viewport } from "arcadekit/camera"
import { Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"

const Cubes = Scene.simulation({ name: "Cubes", model: Schema.Struct({ time: Schema.Finite }) })
const CubesLogic = Cubes.logic({ init: () => ({ time: 0 }), step: $ => $.evolve({ time: t => t + $.dt }) })

const world = Gpu.given({
  camera: Gpu.eye(),
  sun: Gpu.eye({ size: [2048, 2048] }),
  cubes: Gpu.list({ at: "vec3f", turn: "angle", color: "color", heat: "f32" })
})

const cubes = Gpu.thing({
  each: world.cubes,
  shape: Gpu.box(),
  color: ({ each, at, normal }) => Gpu.wgsl`
    let facing = max(dot(${normal}, ${world.sun.toward}(${at})), 0.);
    let light = .15 + facing * ${world.sun.lit}(${at}, ${normal});
    return ${each.color} * (light + 6. * ${each.heat});`
})

const picture = Gpu.picture({
  given: world,
  sees: { camera: [cubes], sun: [cubes] },
  show: Gpu.glow(world.camera)
})

const cubesView = (loaded: Gpu.Loaded<typeof world>) => Gpu.scene(CubesLogic).make({
  size: "fill",
  view: h => h.show("cubes", loaded.with(({ screen }) => {
    const time = h.lerp(model => model.time)
    return {
      camera: Camera3D.make({
        viewport: Viewport.make(...screen), eye: Vec3.make(0, 13, 21), target: Vec3.zero, near: 1, far: 100,
        projection: { kind: "perspective", fov: 0.9 }
      }),
      sun: { sun: [0.5, 1, 0.3], around: [0, 0, 0], reach: 17 },
      cubes: Array.from({ length: 200 }, (_, i) => ({
        at: [(i % 20) - 9.5, 1 + Math.sin(time * 2 + i), Math.floor(i / 20) * 2 - 9] as const,
        turn: time + i,
        color: i % 7 ? 0x3380e6 : 0xff801a,
        heat: i % 7 ? 0 : 1
      }))
    }
  }))
})

Effect.gen(function*() {
  const loaded = yield* Gpu.load(picture)
  yield* Browser.run(Browser.game(cubesView(loaded)), document.body, { actions: [] })
}).pipe(Effect.scoped, Effect.runFork)
```

- `given` declares all that the view hands over. Nothing else of the game can get into a shader.
- `thing` says what the rows of a list look like. `at`, `turn` and `size` put each one in its place.
- `picture` says which eye sees which things, and which image goes to the screen. An eye that is asked for `lit` is a map of shadows.
- `load` compiles every shader before the first picture. It fails with a `Renderer.Unavailable` where there is no WebGPU, and for a shader that the browser refuses, with the line in your file.
- `h.show` hands over what there is now. TypeScript refuses a picture that was not loaded, and data that lacks something.

## Write a shader

`Gpu.wgsl` holds a piece of [WGSL](https://www.w3.org/TR/WGSL/): an expression, or statements that end in a `return`. What comes from TypeScript stands in `${}`. A field that a row does not have is a type error, and there is nothing to bind or lay out.

A piece that starts with `fn` is a function, for what several things share:

```ts
const lit = Gpu.wgsl`fn lit(albedo: vec3f, p: vec3f, n: vec3f) -> vec3f {
  let facing = max(dot(n, ${world.sun.toward}(p)), 0.);
  return albedo * (.15 + facing * ${world.sun.lit}(p, n));
}`
const stones = Gpu.thing({
  each: world.cubes,
  shape: Gpu.ball(),
  color: ({ each, at, normal }) => Gpu.wgsl`${lit}(${each.color}, ${at}, ${normal})`
})
```

A number of the game belongs into `given`, where it is sent again when it changes. TypeScript refuses `${seconds}`, because the text of a shader is written once. Use `Gpu.constant(0.5)` for a number that never changes.

Colors are linear light. `"color"` turns `0x3380e6` or `"#3380e6"` into it, and the renderer turns the last image back into what the screen expects. A color above 1 is brighter than white, which is what `glow` looks for.

`corner` moves the corners of a mesh, for grass in the wind or water. Shadows use the same corners. `moves` says how far it takes them at most, so that nothing is left out too early:

```ts
const grass = Gpu.thing({
  each: world.cubes,
  shape: Gpu.square(1, 4),
  sides: "both",
  moves: 0.3,
  corner: ({ mesh, place }) => Gpu.wgsl`
    let p = ${place}(${mesh.position});
    return p + vec3f(sin(p.x + p.z) * .3 * (1. - ${mesh.uv}.y), 0., 0.);`,
  color: ({ at, normal }) => Gpu.wgsl`${lit}(vec3f(.2, .6, .1), ${at}, ${normal})`
})
```

## Hand over a world

Give a list the things as the model has them, and a function that turns one into a row:

```ts
interface Chunk {
  readonly id: string
  readonly corner: Vec3.Vec3
  readonly ground: { readonly position: Float32Array; readonly shade: Float32Array; readonly indices: Uint32Array }
}
const land = Gpu.given({
  camera: Gpu.eye(),
  chunks: Gpu.list(
    { at: "vec3f", ground: Gpu.mesh({ position: "vec3f", shade: "f32" }) },
    ({ corner, ground }: Chunk) => ({ at: corner, ground })
  )
})
const ground = Gpu.thing({
  each: land.chunks,
  shape: "ground",
  color: ({ mesh }) => Gpu.wgsl`vec3f(.3, .6, .2) * ${mesh.shade}`
})
```

The function runs when a thing is another object than before. The model of a scene keeps the objects that did not change, so `chunks: model.chunks` costs next to nothing while the player walks. A thing with an `id` is known by it, also when the order changes. Any other is known by its place in the list.

No list has a size to declare. Its memory doubles when it is full and goes back after a while when most of it is empty. The same holds for meshes and images: they go up when they first appear and leave when nothing uses them. `null` switches something off. A list has no rows then, an eye sees nothing and throws no shadow, and a row without a mesh is not drawn.

## Light a place with many lamps

`sum` adds up what the rows of a list do at a point, wherever their `reach` covers it. It looks only at rows nearby, so a thousand lamps cost about what the few cost that shine there:

```ts
const town = Gpu.given({
  camera: Gpu.eye(),
  houses: Gpu.list({ at: "vec3f", size: "vec3f" }),
  lamps: Gpu.list({ at: "vec3f", reach: "f32", color: "color" })
})
const lamps = Gpu.sum(town.lamps, { normal: "vec3f" }, ({ each, at, normal }) => Gpu.wgsl`
  let way = ${each.at} - ${at};
  let near = max(1. - length(way) / ${each.reach}, 0.);
  return ${each.color} * near * near * max(dot(normalize(way), ${normal}), 0.);`)
const houses = Gpu.thing({
  each: town.houses,
  shape: Gpu.box(),
  color: ({ at, normal }) => Gpu.wgsl`vec3f(.6) * (.05 + ${lamps}(${at}, ${normal}))`
})
```

## Use images

`Gpu.image()` in `given` takes a texture from `h.assets`, or pixels that the game has made. In a list it needs a `size`, and each row has its own: `skin: Gpu.image({ size: [256, 256] })` is read as `${each.skin}(${mesh.uv})`. Rows that give the same one share it. An image of the game is another one when its array is, so make a new array to change it. Pass `pixels: true` for pixel art, `tiles: true` to repeat an image, and `numbers: true` for heights and normals.

`blend: "over"` lets through what is behind, and `color` then returns a `vec4f` whose last number is how much it covers. Rows are painted far to near. `"add"` shines and `"multiply"` darkens. `holes` cuts a leaf out of a square, in its shadow too.

`paint` makes an image out of others. This one puts a sky behind the world:

```ts
const sky = Gpu.paint({
  name: "sky",
  color: ({ uv }) => Gpu.wgsl`
    let seen = ${town.camera}(${uv});
    return vec4f(seen.rgb + (1. - seen.a) * mix(vec3f(.2, .4, .8), vec3f(.02, .05, .2), ${uv}.y), 1.);`
})
const night = Gpu.picture({ given: town, sees: { camera: [houses] }, show: Gpu.glow(sky) })
```

## Soften, blur and remember

An eye knows more than light. `away` is how far something is that it sees, `point` is where that is in the world, and `moved` is how far it has moved over the image since the last picture. All three take a place on the image, and the renderer keeps them only when a shader asks.

Smoke that is cut off by the ground looks like paper. `behind` says how far away the next solid thing is, so smoke can fade before it gets there. Here `corner` also turns every puff to the camera:

```ts
const yard = Gpu.given({
  camera: Gpu.eye({ edges: "shifting" }),
  time: "f32",
  wind: "vec3f",
  tries: "u32",
  heights: Gpu.table({ height: "f32" }),
  puffs: Gpu.list({ at: "vec3f", size: "f32" })
})
const smoke = Gpu.thing({
  each: yard.puffs,
  shape: Gpu.square(),
  blend: "over",
  moves: 0,
  corner: ({ each, mesh }) => Gpu.wgsl`
    let way = ${yard.camera.toward}(${each.at});
    let right = normalize(cross(vec3f(0., 1., 0.), way));
    return ${each.at} + (right * ${mesh.position}.x + cross(way, right) * ${mesh.position}.y) * ${each.size};`,
  color: ({ behind }) => Gpu.wgsl`vec4f(vec3f(.6), .5 * saturate(${behind} / .4))`
})
```

A paint can read its own image of the last picture, `before`. With it, an eye with `"shifting"` edges gets smoother than four samples make it: it looks at another place inside of each pixel in every picture, and the paint blends them. `moved` finds the same thing in the last picture, wherever it was then:

```ts
const smooth = Gpu.paint({
  name: "smooth",
  color: ({ uv, before }) => Gpu.wgsl`
    let now = ${yard.camera}(${uv} + ${yard.camera.shift}).rgb;
    let was = ${uv} - ${yard.camera.moved}(${uv});
    let old = ${before}(was);
    if (old.a == 0. || any(was != saturate(was))) { return vec4f(now, 1.); }
    return vec4f(mix(old.rgb, now, .1), 1.);`
})
```

This one leaves a trail where something was hidden a moment ago. Keep `old` between the darkest and the brightest pixel around `now` to get rid of it.

`before` is all 0 in the first picture, after another size, and after a lost device. When the camera jumps, hand over a number that says so and start again from `now`. What uses `before` or a `"shifting"` image is painted again in every frame, also while the game stands still.

## Make rows on the graphics card

A meadow has more tufts than a game wants to keep. `Gpu.rows` makes them in a shader, which runs `many` times and returns whether there is a row:

```ts
const tufts = Gpu.rows({
  name: "tufts",
  many: yard.tries,
  fields: { at: "vec3f", turn: "angle" },
  make: ({ index, row }) => Gpu.wgsl`
    let luck = fract(f32(${index}) * .7548776662);
    if (luck < .3) { return false; }
    ${row.at} = vec3f(luck * 40., ${yard.heights.read.height}(${index} / 100u), f32(${index} / 100u));
    ${row.turn} = luck * 40.;
    return true;`
})
const meadow = Gpu.thing({
  each: tufts,
  shape: Gpu.square(1, 3),
  sides: "both",
  moves: 0.3,
  corner: ({ mesh, place }) => Gpu.wgsl`
    let p = ${place}(${mesh.position});
    return p + ${yard.wind} * sin(${yard.time} + p.x) * (1. - ${mesh.uv}.y);`,
  color: () => Gpu.wgsl`vec3f(.2, .5, .1)`
})
```

`Gpu.table` hands over numbers in bulk, such as heights or bones: one array for each field, with the numbers of all rows behind each other. Any shader reads it by the number of the row. Another array is another table, so make a new one to change it. Rows that a shader makes are read the same way, as `${tufts.read.at}(3u)`. Past the end, all is 0.

`make` also gets `before`, all rows as they were in the last picture. That makes sparks that fly on, or a cloth that swings. The rows are made again when something changes that `make` reads, and in every picture when it reads `before`. Keep the same `index` for the same thing, or `moved` and `before` mix them up. A row that is new has only the way of the camera behind it, in a list too.

## What it takes care of

- **Nothing is painted twice.** A picture in which nothing has changed is not drawn again. A shadow map is painted when something moves in it, and what stands still is kept apart, so one walker does not paint a town again. Only `before` and `"shifting"` ask for a new picture in every frame.
- **Nothing is compiled while you play.** `load` has made every pipeline.
- **Nothing out of sight is drawn.** The graphics card sorts out what an eye does not see.
- **A lost device comes back.** Everything goes up again from what the view gives.
- **One device for all.** All panels and pictures of one `Gpu.configure` share it, with their meshes and shaders. `h.gpuCost` measures its work for [`Quality.adaptive`](/guides/quality/).

`Gpu.configure` takes `background`, `pixelRatio`, `resolution`, and `onError` for what the graphics card refuses while the game runs, such as an image for which there is no memory.

## What it cannot do yet

- Text, flat shapes and sprites on the panel. Put [an HTML view](/guides/scene/#put-html-around-the-canvas) around it for a score or a menu.
- 2D cameras, split screen in one picture and levels of detail.
- Loading and playing animated characters. A `corner` can read bones out of a table, and the game has to work them out.
- Sorting see-through things of different kinds between each other. They are painted in the order of `sees`.
- `"over"` for rows that a shader makes, because only the graphics card knows which is in front. `"add"` and `"multiply"` need no order.
- A `make` that reads an image of the same picture. All rows are made before anything is painted.
- Browsers without WebGPU or without its feature `indirect-first-instance`.
