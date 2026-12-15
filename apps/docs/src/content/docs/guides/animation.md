---
title: "Clips and animation state"
topics: [animation]
---

Use `Animation.sheet` for a grid of sprites. Its `frame(index)` returns a zero-based pixel region as `[x, y, width, height]` for PixiJS, vgpu or a custom view. The sheet accepts optional pixel spacing and margins.

```ts
import { Animation } from "arcadekit/animation"

const sheet = Animation.sheet({ width: 32, height: 48, columns: 4, rows: 2 })
const Bird = Animation.define({
  name: "Bird", sheet, initial: "Idle",
  clips: {
    Idle: { frames: [0, 1], ticks: 8, on: { Jump: { to: "Fly", blend: 3 } } },
    Fly: { frames: [2, 3, { frame: 4, ticks: 6 }], ticks: 3,
      markers: [{ tick: 6, name: "Peak" }], next: "Idle" }
  }
})
const flying = Bird.send(Bird.initial(), "Jump")
const { state, markers } = Bird.step(flying)
const poses = Bird.sample(state).map(p => ({ region: sheet.frame(p.frame), weight: p.weight }))
```

Store `Bird.schema` in a model or ECS value component. Clips loop by default. Set `loop: false` to hold the final frame or specify `next` to transition automatically. `send` follows a named transition on the current clip. `play` selects a clip directly and accepts `blend` in ticks and `restart` to replay the same clip.

Call `step` once per tick. Markers run from tick 1 through the duration, including the final tick before a loop or transition. `completed` names the clip on its last tick. `finished` reports a held final pose. Use `Bird.signal` and `Bird.marker` in typed actions and events.

`sample(state, alpha)` is read-only. It interpolates blend weights between simulation ticks. Interrupting a blend captures the current mixture and fades from those poses. Use the weights for sprite layers or to mix corresponding pose values in a view.

Run `pnpm run test:animation` for cross-runtime replay and `pnpm run bench:animation` to step and sample 512 birds.
