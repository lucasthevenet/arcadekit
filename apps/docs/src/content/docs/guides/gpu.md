---
title: "Draw a world with WebGPU"
topics: [gpu, browser]
---

`@arcadekit/gpu` draws a game from three answers: what there is, who looks at it, and what it looks like. The nodes of your page say what there is now. The renderer finds out what has changed, leaves out what nobody sees, and takes only the memory that this needs.

It is made for worlds with many things in them and for looks of your own. For lit boxes or glTF models without a shader, [Three.js](/guides/renderers/) gets you there sooner. This is its first version, and [some things are still missing](#what-it-cannot-do-yet).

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
  make: Effect.fn(function*({ x, z, hot }: { readonly x: number; readonly z: number; readonly hot: boolean }) {
    const place = yield* Node3D.place({ x, y: 1, z })
    yield* Node.process(Effect.gen(function*() {
      const turn = Quat.fromAxisAngle(Vec3.unitY, 1.2 * (yield* Node.delta))
      yield* place.update(pose => ({ ...pose, rotation: Quat.multiply(turn, pose.rotation) }))
    }))
    return { hot }
  })
}) {}
class Yard extends Node.Service<Yard>()("Yard", {
  make: Effect.gen(function*() {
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
  make: Effect.gen(function*() {
    yield* Node3D.place({ x: 0, y: 9, z: 14 })
    yield* Gpu.look(world.camera, {
      target: [0, 0, 0], near: 1, far: 100, projection: { kind: "perspective", fov: 0.9 }
    })
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fn(function*({ yard }: { readonly yard: Gpu.Loaded<typeof world> }) {
    const match = yield* Session.add("Match", Node.simulation(Yard))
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
  yield* Browser.run(Browser.surface(Page, { size: "fill" }), document.body, { props: { yard } })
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
  make: Effect.gen(function*() {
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
  make: Effect.gen(function*() {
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

## Put a score over the world

`Gpu.layer` also draws the nodes of [`Draw2D`](/api/browser/draw2d/): text, rectangles, circles, images, sprites and particles in the plane. They lie over the world on the same canvas, in units of the surface from its upper left corner, and nothing in the world moves them.

```ts
import { Draw2D } from "arcadekit/browser"

class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fn(function*({ score, health }: { readonly score: Effect.Effect<number>; readonly health: Effect.Effect<number> }) {
    yield* Draw2D.Text.add("Score", { x: 16, y: 36, value: Effect.map(score, String), font: "bold 24px sans-serif", fill: "white" })
    yield* Draw2D.Rect.add("Empty", { x: 16, y: 48, width: 120, height: 8, fill: "black", opacity: 0.5 })
    yield* Draw2D.Rect.add("Health", { x: 16, y: 48, width: Effect.map(health, part => 120 * part), height: 8, fill: "tomato" })
  })
}) {}
```

Add it to the page with `Hud.add`, next to the node that shows the picture. A HUD that changes does not paint the world again. Buttons and text for a screen reader belong in [HTML around the canvas](/guides/first-node/#put-html-around-the-canvas).

A game without a world shows the same nodes with the same `Browser.surface`, and needs no picture and no `load`. For pixel art, `Gpu.configure({ pixels: true })` keeps the pixels of its images and sprites hard.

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

`blend: "over"` lets through what is behind, and `color` then returns a `vec4f` whose last number is how much it covers. `"add"` shines and `"multiply"` darkens. `holes` cuts a leaf out of a square, in its shadow too.

An eye paints all rows that let light through far to near, whatever thing they belong to. So smoke between two panes looks right from both sides, and a pane covers the spark behind it. What counts is the `at` of a row and not where its corners are. Cut something large, such as a lake, into tiles with a row for each, and smoke can stand before and behind it.

A thing without `each`, a list without `at` and rows that a shader makes have no place that the renderer knows. They are painted where `sees` has them, after all that is listed before them and before all that is listed after them. So put a lake of one piece first and a haze last.

A list inside of `sees` asks for the same. With `camera: [[tracks], [stains], smoke, panes]` tracks and stains keep their order on the ground, and smoke and panes are sorted between each other. Do this for every wide mark on the ground. It is sorted by its middle otherwise, and covers the smoke above its far half. Give each mark its own list, because things that share one are sorted between each other.

Sorting is work for the page. As soon as an eye sees something with `"over"`, its sparks are sorted too. With very many of them, write `[sparks]`. The graphics card then finds out alone which ones are seen, and they are painted all before or all after the rest.

What lies on something else at the same place needs `above`, or the two of them flicker. Give the ground nothing, its stripes `above: 1` and the stains on them `2`. It works for every kind of thing and moves nothing, also not its shadow. It counts steps and is no length. Give no more than it needs, because a thing with 5 also shows through what is less than about 5 pixels in front of it. What is a little apart needs none: a centimeter is enough at 50 meters, and 30 centimeters are enough at a kilometer.

A ground of one square that is many kilometers wide has rough depths near the camera, because the graphics card works them out from its far corners. Cut it into tiles of up to 200 meters.

A marker that is seen through walls gets an eye of its own that sees nothing else. Give it the look of the camera, and paint its image over that of the camera.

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

- **Nothing is painted twice.** A picture in which nothing has changed is not drawn again. A shadow map is painted when something moves in it, and what stands still is kept apart, so one walker does not paint a town again. Only `before` and `"shifting"` ask for a new picture in every frame, and so does an image of `Draw2D` that is a video or a canvas. Make an `ImageBitmap` of a canvas that stays as it is.
- **Nothing is compiled while you play.** `load` has made every pipeline.
- **Nothing out of sight is drawn.** The graphics card sorts out what an eye does not see.
- **A lost device comes back.** Everything goes up again from what the nodes give.
- **One device for all.** All canvases and pictures of one `Gpu.configure` share it, with their meshes and shaders.
- **Fewer pixels when it gets slow.** `Gpu.configure(Quality.adaptive())` measures the processor and the graphics card, and lowers the [resolution](/guides/quality/) for the slower one.

`Gpu.configure` gives a `layer` and a `load` that belong together. It takes `background`, `pixelRatio`, `resolution`, and `onError` for what the graphics card refuses while the game runs, such as an image for which there is no memory.

The canvas is black where a picture covers nothing. `background` is another color, or `"transparent"` to show what is behind the canvas: the page, or a world of [`Three.layer`](/guides/renderers/#put-a-hud-or-a-weapon-over-a-3d-world) below the shapes of `Draw2D`. Glass and smoke of a picture mix a little differently with the page than with a color, because the browser does not mix them as light.

## What it cannot do yet

- Shapes of `Draw2D` that stand in the world, such as a name over a head. They lie over the whole picture.
- Split screen in one picture and levels of detail.
- Render passes and compute passes of your own, storage textures and 3D textures. `Gpu.paint` and `Gpu.rows` are what a shader of yours can fill.
- Loading and playing animated characters. A `corner` can read bones out of a table, and the game has to work them out.
- Sorting rows that a shader makes, because only the graphics card knows which is in front. They can have `"add"` and `"multiply"`, and stand where `sees` has them.
- See-through things that cut through each other. Each row is painted whole, before or after another.
- A `make` that reads an image of the same picture. All rows are made before anything is painted.
- Browsers without WebGPU.
- Rows with meshes of their own on a graphics card without the WebGPU feature `indirect-first-instance`. `load` fails there with a `Renderer.Unavailable` that names the thing. Everything else works on such a card.
