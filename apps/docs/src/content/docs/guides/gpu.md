---
title: "Draw a world with WebGPU"
topics: [gpu, browser]
---

`@arcadekit/gpu` draws a game from three answers: what there is, who looks at it, and what it looks like. The nodes of your page say what there is now. The renderer finds out what has changed, leaves out what nobody sees, and takes only the memory that this needs.

It is made for worlds with many things in them and for looks of your own. For lit boxes, glTF models or 2D shapes without a shader, [PixiJS and Three.js](/guides/renderers/) get you there sooner. This is its first version, and [some things are still missing](#what-it-cannot-do-yet).

```sh
pnpm add arcadekit@alpha @arcadekit/gpu@alpha effect
```

## A whole first game

This page shows a yard of crates that turn, with the shadow of a sun, smooth edges and glow:

```ts
import { Effect } from "effect"
import { Node, Node3D, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"

// The game
class Crate extends Node.Service<Crate>()("Crate", {
  make: Effect.fnUntraced(function*({ x, z, hot }: { readonly x: number; readonly z: number; readonly hot: boolean }) {
    const place = yield* Node3D.place({ x, y: 1, z })
    const turn = Quat.fromAxisAngle(Vec3.unitY, 0.02)
    yield* Node.process(place.update(pose => ({ ...pose, rotation: Quat.multiply(turn, pose.rotation) })))
    return { hot }
  })
}) {}
class Yard extends Node.Service<Yard>()("Yard", {
  make: Effect.fnUntraced(function*() {
    for (let i = 0; i < 40; i++) {
      yield* Crate.add(`Crate ${i}`, { x: (i % 8) * 2 - 7, z: Math.floor(i / 8) * 2 - 4, hot: i % 7 === 0 })
    }
  })
}) {}

// What it looks like
const world = Gpu.given({
  camera: Gpu.eye(),
  sun: Gpu.eye({ size: [2048, 2048] }),
  crates: Gpu.list({ at: "vec3f", turn: "angle", color: "color", heat: "f32" })
})
const crates = Gpu.thing({
  each: world.crates,
  shape: Gpu.box(),
  color: ({ each, at, normal }) => Gpu.wgsl`
    let facing = max(dot(${normal}, ${world.sun.toward}(${at})), 0.);
    let light = .15 + facing * ${world.sun.lit}(${at}, ${normal});
    return ${each.color} * (light + 6. * ${each.heat});`
})
const floor = Gpu.thing({
  shape: Gpu.box([24, 1, 18]),
  color: ({ at, normal }) => Gpu.wgsl`vec3f(.3) * (.15 + ${world.sun.lit}(${at}, ${normal}))`
})
const picture = Gpu.picture({
  given: world,
  sees: { camera: [floor, crates], sun: [floor, crates] },
  show: Gpu.glow(world.camera)
})

// The page
class CrateView extends Node.Service<CrateView>()("CrateView", {
  make: ({ hot }: Node.Observed<typeof Crate>) =>
    Gpu.row(world.crates, { color: hot ? 0xff801a : 0x3380e6, heat: hot ? 1 : 0 })
}) {}
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 9, z: 14 })
    yield* Gpu.look(world.camera, {
      target: [0, 0, 0], near: 1, far: 100, projection: { kind: "perspective", fov: 0.9 }
    })
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*({ yard }: { readonly yard: Gpu.Loaded<typeof world> }) {
    const match = yield* Session.add("Match", Session.local(Node.simulation(Yard)))
    yield* Gpu.show(yard, {
      camera: Gpu.fromNodes,
      crates: Gpu.fromNodes,
      sun: { sun: [0.5, 1, 0.3], around: [0, 0, 0], reach: 12 }
    })
    yield* Node.follow(Crate, CrateView, { in: match })
    yield* Eye.add("Eye")
  })
}) {}

Effect.gen(function*() {
  const yard = yield* Gpu.load(picture)
  yield* Browser.run(Gpu.surface(Page, { size: "fill" }), document.body, { props: { yard } })
}).pipe(Effect.provide(Gpu.layer), Effect.scoped, Effect.runFork)
```

- `given` declares all that the page hands over. Nothing else of the game can get into a shader.
- `thing` says what the rows of a list look like. `at`, `turn` and `size` put each one in its place.
- `picture` says which eye sees which things, and which image goes to the screen. An eye that is asked for `lit` is a map of shadows.
- `load` compiles every shader before the first picture. It fails with a `Renderer.Unavailable` where there is no WebGPU, and for a shader that the browser refuses, with the line in your file.
- `show` puts the picture on the canvas for as long as its node is there. TypeScript refuses one that was not loaded, or something that is left out.
- `row` gives a list a row, and `look` gives an eye its place. Both are where their node is, and go when it goes.
- `surface` makes the view of the page, and `layer` is what paints it.

## Write a shader

`Gpu.wgsl` holds a piece of [WGSL](https://www.w3.org/TR/WGSL/): an expression, or statements that end in a `return`. What comes from TypeScript stands in `${}`. A field that a row does not have is a type error, and there is nothing to bind or lay out.

A piece that starts with `fn` is a function, for what several things share:

```ts
const lit = Gpu.wgsl`fn lit(albedo: vec3f, p: vec3f, n: vec3f) -> vec3f {
  let facing = max(dot(n, ${world.sun.toward}(p)), 0.);
  return albedo * (.15 + facing * ${world.sun.lit}(p, n));
}`
const stones = Gpu.thing({
  each: world.crates,
  shape: Gpu.ball(),
  color: ({ each, at, normal }) => Gpu.wgsl`${lit}(${each.color}, ${at}, ${normal})`
})
```

A number of the game belongs into `given`, where it is sent again when it changes. TypeScript refuses `${seconds}`, because the text of a shader is written once. Use `Gpu.constant(0.5)` for a number that never changes.

Colors are linear light. `"color"` turns `0x3380e6` or `"#3380e6"` into it, and the renderer turns the last image back into what the screen expects. A color above 1 is brighter than white, which is what `glow` looks for.

`corner` moves the corners of a mesh, for grass in the wind or water. Shadows use the same corners. `moves` says how far it takes them at most, so that nothing is left out too early:

```ts
const grass = Gpu.thing({
  each: world.crates,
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

Each entry of `Gpu.show` is a value, or an Effect that is asked for one before each displayed frame. A list or an eye can also be `Gpu.fromNodes`, and then the nodes below the same canvas give it.

**A node for each thing.** `Gpu.row` takes the fields of a row, each a value or an Effect again. The row stands where the [`Node3D` pose](/guides/nodes/#draw-it) of its node is and turns with it, so `at` and `turn` can be left out. If you give them, they are as seen from the node. With [`Node.follow`](/guides/page/), every crate of a match has such a node.

**An eye in a node.** `Gpu.look` looks along -z of its node, or at a `target`. In a node that follows a car, the camera goes with the car. A sun with `{ sun, reach }` keeps its shadows around its node. If several nodes look for one eye, the first one is used, and the next one when that is gone.

**A whole list at once.** A node for each of thousands of equal things costs more than the picture. Give their list to `Gpu.show`. This node follows the game to do that, and gets the loaded picture from [a service](/guides/page/#use-a-service-and-wait-for-it):

```ts
import { Context, Layer } from "effect"

class Rain extends Node.Service<Rain>()("Rain", {
  make: Effect.fnUntraced(function*() {
    const drops = yield* Node.state(Array.from({ length: 5000 }, (_, i) => ({ id: i, at: [i % 100, i % 37, i / 100] as const })))
    return { drops: drops.get }
  })
}) {}
const weather = Gpu.given({ camera: Gpu.eye(), drops: Gpu.list({ at: "vec3f" }) })
const drops = Gpu.thing({ each: weather.drops, shape: Gpu.ball(0.05), color: () => Gpu.wgsl`vec3f(.6, .8, 1.)` })
const shower = Gpu.picture({ given: weather, sees: { camera: [drops] }, show: weather.camera })
class Weather extends Context.Service<Weather>()("Weather", { make: Gpu.load(shower) }) {
  static readonly layer = Layer.effect(Weather, Weather.make)
}

class RainView extends Node.Service<RainView>()("RainView", {
  make: ({ drops }: Node.Observed<typeof Rain>) =>
    Effect.flatMap(Weather, weather => Gpu.show(weather, { camera: Gpu.fromNodes, drops }))
}) {}
```

A list takes the things as the game has them, with a function that turns one into a row:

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

The function runs when a thing is another object than before. A game keeps the objects that did not change, so a list of chunks costs next to nothing while the player walks. A thing with an `id` is known by it, also when the order changes. Any other is known by its place in the list.

No list has a size to declare. Its memory doubles when it is full and goes back after a while when most of it is empty. The same holds for meshes and images: they go up when they first appear and leave when nothing uses them. `null` switches something off. A list has no rows then, an eye sees nothing and throws no shadow, and a row without a mesh is not drawn.

## Emit sparks and smoke

`Gpu.particles` lets a node emit [particles](/guides/particles/), and gives a list a row for each of them. They are born where the node is and stay behind in the world while it moves on. `row` turns a particle into a row, so your shader decides what it looks like. Here `corner` turns each square to the camera:

```ts
const harbour = Gpu.given({
  camera: Gpu.eye(),
  fumes: Gpu.list({ at: "vec3f", size: "f32", shade: "color", cover: "f32" })
})
const fumes = Gpu.thing({
  each: harbour.fumes,
  shape: Gpu.square(),
  blend: "over",
  moves: 0,
  corner: ({ each, mesh }) => Gpu.wgsl`
    let way = ${harbour.camera.toward}(${each.at});
    let right = normalize(cross(vec3f(0., 1., 0.), way));
    return ${each.at} + (right * ${mesh.position}.x + cross(way, right) * ${mesh.position}.y) * ${each.size};`,
  color: ({ each, mesh }) => Gpu.wgsl`vec4f(${each.shade}, ${each.cover} * smoothstep(.5, .1, length(${mesh.uv} - .5)))`
})

class Chimney extends Node.Service<Chimney>()("Chimney", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 3, z: 0 })
    const smoke = yield* Gpu.particles(harbour.fumes, {
      capacity: 400, rate: 2, lifetime: [60, 120], speed: [0.01, 0.03], spread: 0.5,
      size: [0.4, 2], opacity: [0.5, 0], colors: [0x777777, 0x999999],
      row: ({ size, tint, alpha, ...at }) => ({ at, size, shade: tint, cover: alpha })
    })
    yield* Node.ending(smoke.drain)
  })
}) {}
```

`rate`, `burst`, `drain` and the other settings are those of `Draw3D.Particles`. Several nodes can emit into one list, and rows from `Gpu.row` can be in it too.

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

`Gpu.image()` in `given` takes a texture, or pixels that the game has made. Load a file with `Node.load(Asset.texture("/crate.png"))`, and give another image until it is there. In a list it needs a `size`, and each row has its own: `skin: Gpu.image({ size: [256, 256] })` is read as `${each.skin}(${mesh.uv})`. Rows that give the same one share it. An image of the game is another one when its array is, so make a new array to change it. Pass `pixels: true` for pixel art, `tiles: true` to repeat an image, and `numbers: true` for heights and normals.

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

## What it takes care of

- **Nothing is painted twice.** A picture in which nothing has changed is not drawn again. A shadow map is painted when something moves in it, and what stands still is kept apart, so one walker does not paint a town again.
- **Nothing is compiled while you play.** `load` has made every pipeline.
- **Nothing out of sight is drawn.** The graphics card sorts out what an eye does not see.
- **A lost device comes back.** Everything goes up again from what the nodes give.
- **One device for all.** All canvases and pictures of one `Gpu.configure` share it, with their meshes and shaders.
- **Fewer pixels when it gets slow.** `Gpu.configure(Quality.adaptive())` measures the processor and the graphics card, and lowers the [resolution](/guides/quality/) for the slower one.

`Gpu.configure` gives a `layer` and a `load` that belong together. It takes `background`, `pixelRatio`, `resolution`, and `onError` for what the graphics card refuses while the game runs, such as an image for which there is no memory.

## What it cannot do yet

- Text, flat shapes and sprites on the canvas. Put [an HTML view](/guides/first-node/#put-html-around-the-canvas) around it for a score or a menu.
- 2D cameras, split screen in one picture, skinned characters and levels of detail.
- Particles that live on the graphics card. Those of `Gpu.particles` are stepped by the processor.
- Sorting see-through things of different kinds between each other. They are painted in the order of `sees`.
- Browsers without WebGPU or without its feature `indirect-first-instance`.
