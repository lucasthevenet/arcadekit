---
title: "Plugins and compatibility"
topics: [plugins]
---

```ts
import { Plugin } from "arcadekit/plugins"

const wind = Plugin.define({
  id: "wind", version: 1, config: { strength: 2 },
  capabilities: ["headless", "replay", "rollback"]
})
const kite = Plugin.define({
  id: "kite", version: 2, requires: { wind: 1 }, owns: ["altitude"],
  capabilities: ["headless", "replay"]
})
const plan = Plugin.assemble([kite, wind], { require: ["replay"], build: "festival/1" })
```

Register `components`, `resources`, `relations` and `systems` with the plugins and pass `plan.world` to `Scene.define`. The ECS scheduler still enforces system access and ordering. Keep all mutable simulation state in that world. `Plugin.contract(plan, state.world)` verifies a capture, restore and digest round trip. A capability declaration is a claim to test against gameplay, including replay and rollback.

Declare exact plugin dependencies in `requires`, exclusive responsibilities in `owns` and host requirements in `needs`. Pass available host features as `host` to assembly. If a plugin contributes an Effect `layer`, declare dependencies on its providers. Supply `plan.layer` to the host with `Effect.provide`. External service requirements and errors remain in the type. Layers own external resources, which are outside checkpoints.

`plan.manifest` lists resolved plugins and deterministic configuration. Bump the version when behavior changes and pass `plan.build` to replay recording, verification and multiplayer. This diagnostic fingerprint also versions the ECS checkpoint layout. Run `pnpm run test:plugins` for configuration changes and `pnpm run bench:plugins` for dependency assembly.
