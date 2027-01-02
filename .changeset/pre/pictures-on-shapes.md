---
"@arcadekit/three": minor
---

A box, sphere or plane can show a picture:

```ts
const map = yield* Node.load(Three.texture("/bricks.png"))
yield* Draw3D.Box.add("Platform", { map, tile: 1, scale: [8, 0.5, 3], lit: true })
```

- `Three.texture` loads it with the asset store. `pixels: true` keeps pixel art hard. It also fits `Draw3D.Particles` and a material of your own.
- `tile` is how large one picture is, in the units of `scale`, so it looks the same on a floor, a wall and every side of a box.
- `scroll` is how far it has moved in the same units, for water or a belt. The game counts it, so it stops with the match.
- Clear parts are cut out, for leaves and fences. `alpha: "blend"` mixes half-clear parts with what is behind them.

[Put a picture on a shape](https://arcadekit.dev/guides/renderers/#put-a-picture-on-a-shape) shows how.
