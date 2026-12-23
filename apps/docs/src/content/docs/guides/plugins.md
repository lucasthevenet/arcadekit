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

Register `components`, `resources`, `relations` and `systems` with the plugins and pass `plan.world` to `Scene.simulation`. The ECS scheduler still enforces system access and ordering. Keep all mutable simulation state in that world. `yield* Plugin.contract(plan, plan.world.initial())` verifies a capture, restore and digest round trip. A capability declaration is a claim to test against gameplay, including replay and rollback.

Declare exact plugin dependencies in `requires`, exclusive responsibilities in `owns` and host requirements in `needs`. Pass available host features as `host` to assembly. If a plugin contributes an Effect `layer`, declare dependencies on its providers. Supply `plan.layer` to the host with `Effect.provide`. External service requirements and errors remain in the type. Layers own external resources, which are outside checkpoints.

`plan.manifest` lists resolved plugins and deterministic configuration. `plan.build` is a fingerprint of that list. Bump a version when behavior changes and use the fingerprint in the `signature` of a match, so two builds that disagree never play together. `plan.capture` and `plan.restore` use it as well. `plan.restore` is an Effect that fails with `InvalidCheckpoint` for a capture from another build. If the world has physics, it requires the solver layer. Run `pnpm run test:plugins` for configuration changes and `pnpm run bench:plugins` for dependency assembly.

## Use a scene as a plugin

Most games need no plugin API, because the scene tree already is one. A plugin is then a module that exports a scene with its own model, world, actions and systems. `uses` names the scenes it reads, so a missing dependency is a type error where the tree is built. One build of a game is the logic that selects those scenes. [Kite Festival](../../../../../../examples/plugins/plugins.ts) is a weather scene, a kite scene that uses it, and two builds of a festival that differ by one line.

```ts
export const festival = (options: { readonly kite: boolean }) => Festival.logic({
  uses: [Weather, Scene.optional(Kite)],
  children: ({ props }) => ({
    weather: Scene.child(WeatherLogic, { props: { strength: props.strength } }),
    kite: options.kite && Scene.child(KiteLogic)
  })
})
```

Saving is `$.checkpoint(name)` on the local scene that selected the session, and restoring is `resume` on the next `Session.local`. A checkpoint describes the tree it came from, so a build without the kite refuses a save that has one and names the node it could not place. The link then reads `rejected` and `h.links` carries the reason.

Reach for `Plugin.assemble` when you need what the tree does not do: exact dependency versions, `owns` conflicts between packages that never meet, declared capabilities and host features, or one ECS schedule assembled from several packages.
