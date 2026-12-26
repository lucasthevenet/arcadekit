---
"@arcadekit/gpu": minor
---

Draw a world with WebGPU and no other rendering library, with the new package `@arcadekit/gpu`. A game says what there is, who looks at it and what it looks like:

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
const picture = Gpu.picture({ given: world, sees: { camera: [crates], sun: [crates] }, show: Gpu.glow(world.camera) })
```

The nodes of a page say what there is now. `Gpu.show` puts a loaded picture on the canvas, `Gpu.row` gives a list a row where its node is, `Gpu.particles` emits sparks and smoke from it, and `Gpu.look` lets an eye look from its node. `Gpu.layer` draws the nodes of `Draw2D` too, on their own or over a world on the same canvas. For thousands of equal things, `Gpu.show` takes the whole list.

No list has a size to declare: memory grows and goes back with what the game has. The renderer sends only what changed, leaves out what nobody sees, and paints nothing when nothing has changed. A field that does not exist is a type error in the shader, and a shader that the browser refuses fails in `Gpu.load` with the line in your file.

A shader can also ask an eye how far away something is, where it is and how far it has moved. A paint can read its own last picture. `Gpu.rows` makes rows on the graphics card, such as grass or sparks, and `Gpu.table` hands over numbers in bulk, such as bones. That is enough for soft smoke, smooth edges out of many pictures, streaks and an eye that adapts to the light.

[The guide](https://arcadekit.dev/guides/gpu/) shows a whole game, shadows, lamps, images and these effects, and lists what this first version cannot do yet. `@arcadekit/vgpu` stays as it is.
