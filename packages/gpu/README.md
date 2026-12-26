# @arcadekit/gpu

WebGPU nodes for [Arcadekit](https://github.com/lucasthevenet/arcadekit), without another rendering library. Install with the matching version of `arcadekit` and `effect@^4.2.1`. Use a browser with WebGPU on HTTPS or localhost.

A game says what there is, who looks at it and what it looks like. The renderer finds out what has changed, leaves out what nobody sees and takes only the memory that this needs.

```ts
import { Gpu } from "@arcadekit/gpu"

const world = Gpu.given({
  camera: Gpu.eye(),
  sun: Gpu.eye({ size: [2048, 2048] }),
  crates: Gpu.list({ at: "vec3f", turn: "angle", color: "color" })
})
const crates = Gpu.thing({
  each: world.crates,
  shape: Gpu.box(),
  color: ({ each, at, normal }) => Gpu.wgsl`
    let facing = max(dot(${normal}, ${world.sun.toward}(${at})), 0.);
    return ${each.color} * (.15 + facing * ${world.sun.lit}(${at}, ${normal}));`
})
const picture = Gpu.picture({
  given: world,
  sees: { camera: [crates], sun: [crates] },
  show: Gpu.glow(world.camera)
})
```

`yield* Gpu.load(picture)` compiles its shaders. The nodes of a page then say what there is:

- `Gpu.show(loaded, { camera: Gpu.fromNodes, sun, crates: Gpu.fromNodes })` puts the picture on the canvas. Each entry is a value, or an Effect that is asked for one before each displayed frame.
- `Gpu.row(world.crates, { color })` gives a list a row where its node is, for as long as the node is there.
- `Gpu.particles(world.sparks, { capacity, rate, lifetime, speed, size, row })` emits from where its node is, and gives a list a row for each particle.
- `Gpu.look(world.camera, { near, far, projection })` looks from where its node is.
- `Gpu.surface(Page, { size: "fill" })` is the view for `Browser.run`, and `Gpu.layer` paints it.
- `Draw2D.layer` puts text, shapes and sprites over the world, such as a score. `Gpu.layer` also draws a `Draw2D.surface` without a world.

What the renderer takes care of:

- A list has no size to declare. Its memory grows when it is full and goes back when it is mostly empty.
- A row goes up when its thing is another object than before, and a mesh or an image when its arrays are. A picture in which nothing has changed is not painted.
- An eye knows how far away things are, where they are and how they have moved. A paint can read its last picture as `before`.
- `Gpu.rows` makes rows in a shader, such as grass, sparks or a cloth, and `Gpu.table` hands over numbers in bulk, such as bones.
- `Gpu.wgsl` takes numbers, images and functions in `${}`. A name that does not exist is a type error, and a shader that the browser refuses makes `load` fail with the line in your file.
- `Gpu.configure({ background, pixels, pixelRatio, resolution, onError, sample })` gives a `layer` and a `load` with other settings. All of its canvases and pictures share one device.

[The guide](https://arcadekit.dev/guides/gpu/) builds a whole game, and lists what this first version cannot do yet.
