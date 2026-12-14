# arcadekit

Write deterministic game scenes in TypeScript. Step them directly in tests, run a headless match with Effect services or mount them in a browser.

This is the **1.0.0-alpha.0** remake. Install it alongside `effect@^4.2.1`.

```ts
import { Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"

const Rink = Scene.define({
  name: "Rink",
  clock: Tick.fixed(60),
  input: { steer: Input.axis() },
  model: Schema.Struct({ x: Schema.Finite })
}).logic({
  init: () => ({ x: 160 }),
  step: $ => $.evolve({ x: x => x + $.input.steer * 120 * $.dt })
})

const start = Rink.initial({})
const next = Rink.step(start, { input: { steer: 1 } })
console.log(next.state.model.x) // 162
```

The core includes `arcadekit/testing`, `arcadekit/ecs`, `arcadekit/assets`, `arcadekit/audio`, `arcadekit/ui` and `arcadekit/browser`. For `arcadekit/physics2d`, add `@dimforge/rapier2d-compat@0.21.0`.

Canvas 2D ships with `arcadekit/browser`. Choose `@arcadekit/pixi`, `@arcadekit/three` or `@arcadekit/vgpu` for a separate GPU renderer.

Capture a single scene or a full match with `yield* handle.checkpoint`. Resume that JSON checkpoint with `yield* Game.restore(game, json)` headlessly or `yield* BrowserHost.restore(screen, json, canvas)` in the browser.

Use `Save.define` from `arcadekit/save` for schema-checked profiles, settings and checkpoints. Provide `IndexedDB.layer("my-game")` in the browser or `Save.memory` for headless tests. Writes check the slot revision and keep the previous value for recovery.

See the [Arcadekit guide and examples](https://github.com/lucasthevenet/arcadekit/tree/remake/effect-core#readme) for scene composition, scoped sessions, rendering and testing.
