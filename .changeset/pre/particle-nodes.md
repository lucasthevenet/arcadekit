---
"arcadekit": minor
"@arcadekit/pixi": minor
"@arcadekit/three": minor
"@arcadekit/vgpu": minor
---

Emit sparks and smoke from a node of the page with `Draw2D.Particles` and `Draw3D.Particles`. They are born where the node is and stay behind in the picture while it moves on. The page steps them once per tick and draws them on their way between two.

```ts
const smoke = yield* Draw2D.Particles.add("Smoke", {
  capacity: 300, rate: Effect.map(kart.speed, speed => speed / 4), lifetime: [20, 40], speed: [0.2, 1], size: [4, 12]
})
yield* Node.connect(kart.crashed, () => smoke.burst(60))
yield* Node.ending(smoke.drain)
```

`rate` can be bound, `burst` emits many at once, and `drain` waits until the last one is gone. A picture can replace the plain square, and `blend: "add"` lets them glow. The 2D ones look the same on a canvas, in PixiJS and in vgpu. [The guide](https://arcadekit.dev/guides/particles/) shows a kart with both.

`arcadekit/particles` gains `Particles3D`, whose particles leave in a cone. For both kinds, `write` takes how far the display is between two ticks, a place can turn what is born there, and `step` takes the rate of that tick. `Three.paint` has `h.billboards` for many small squares that face the camera.

A renderer of your own for `Draw2D` now needs `quads` in its vocabulary.
