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

Register `components`, `resources`, `relations` and `systems` with the plugins and [give `plan.world` to a node](/guides/ecs/) with `World.add`. The ECS scheduler still enforces system access and ordering. Keep all state that the plugins change in that world. To test that it survives a save, tick a `Story` of the game and pass its `checkpoint()` to `restore`. A capability declaration is a claim to test against gameplay, including replay and rollback.

Declare exact plugin dependencies in `requires`, exclusive responsibilities in `owns` and host requirements in `needs`. Pass available host features as `host` to assembly. If a plugin contributes an Effect `layer`, declare dependencies on its providers. Supply `plan.layer` to the host with `Effect.provide`. External service requirements and errors remain in the type. Layers own external resources, which are outside checkpoints.

`plan.manifest` lists resolved plugins and deterministic configuration. `plan.build` is a fingerprint of that list. Bump a version when behavior changes and use the fingerprint in the `signature` of a match, so two builds that disagree never play together. `plan.world` carries it as well, so a checkpoint from another build fails with `InvalidCheckpoint`. Run `pnpm run test:plugins` for configuration changes and `pnpm run bench:plugins` for dependency assembly.

## Use a node as a plugin

Most games need no plugin API, because the tree of nodes already is one. A plugin is then a module that exports a node with its own state, input and children. `yield*` names the nodes it needs from above, so a missing one is a type error where a session opens the game. Here the kite needs somebody above it who knows the weather, and the `kite` option decides whether it flies.

```ts
import { Effect, Schema } from "effect"
import { Node } from "arcadekit"

class Weather extends Node.Contract<Weather, { readonly wind: Effect.Effect<number> }>()("Weather") {}

class Kite extends Node.Service<Kite>()("Kite", {
  make: Effect.fnUntraced(function*() {
    const height = yield* Node.state(140)
    yield* Node.process(Effect.gen(function*() {
      const wind = yield* (yield* Weather).wind
      yield* height.update(h => h + (155 - h) * 0.045 - wind)
    }))
    return { height: height.get }
  })
}) {}

export const festival = (options: { readonly kite: boolean }) => Node.simulation(Node.implement(Weather, {
  props: Schema.Struct({ strength: Schema.Finite }),
  make: Effect.fnUntraced(function*({ strength }: { readonly strength: number }) {
    const wind = yield* Node.state(0)
    yield* Node.every("5 seconds", wind.update(now => now > 0 ? 0 : strength))
    if (options.kite) yield* Kite.add("Kite")
    return { wind: wind.get }
  })
}))
```

A checkpoint describes the tree it came from. A build without the kite refuses a save that has one, and the error names the node it could not place. A page saves a match with `match.checkpoint` and restores it with `resume` on the next `Session.local`. When the save does not fit, `match.link` has the status `rejected` and the reason.

Reach for `Plugin.assemble` when you need what the tree does not do: exact dependency versions, `owns` conflicts between packages that never meet, declared capabilities and host features, or one ECS schedule assembled from several packages.
