---
title: "Decisions and facts"
topics: [core]
---

[The race](../../../../../../examples/race.ts) declares the facts that each action can emit and the reasons a player can be refused.

```ts
import { Action, Event, Rejection } from "arcadekit"

class Boosted extends Event.make("Boosted", { readyAt: Schema.Int }) {}
class CoolingDown extends Rejection.make("CoolingDown", { remaining: Schema.Int }) {}
class Boost extends Action.make("Boost", {
  events: [Boosted],
  rejects: [CoolingDown]
}) {}
```

1. `decide.Boost` reads the current state and returns an array of facts or one refusal.
2. `evolve.Boosted` applies each fact before the next action is decided. Each action gets its own receipt.
3. `step` advances the world once. It may record additional declared facts such as `Finished`.
4. The scene validates the final model and checks its invariants before publishing a frame. If a check fails, the previous state is still valid.

Use `scene.decodeAction(unknown)` at input boundaries. It checks the tag and rejects unexpected fields. Use `scene.checkpoint(state)` and `yield* scene.restore(json)` to replay from a validated snapshot. Checkpoints contain the scene name, version, frequency, props, tick, model and random state. They exclude pending actions, live services and policy work. Bump the scene version when changing the meaning of saved data.

## Player actions

Use `Action.player` for a request a local or remote player can submit. Include the class once in `Scene.define({ actions: [...] })`. The same declaration supplies input validation, receipt inference and the wire codec. See [Dash](../../../../../../examples/multiplayer.ts) for a cooldown rejection.

```ts
import { Action, Event, Rejection } from "arcadekit"

class Boosted extends Event.make("Boosted") {}
class Empty extends Rejection.make("Empty") {}
class Boost extends Action.player("Boost", { events: [Boosted], rejects: [Empty] }) {}
```

Call `yield* session.player.send(new Boost())` and wait for `ticket.awaitConfirmed`. A refusal is a successful receipt with `_tag: "Rejected"`. The reason is specific to that action. A stopped session fails a pending ticket with `Session.Closed`. An online deadline can fail with `Multiplayer.Expired`.

Decisions receive `player.slot` from the runtime. Local sessions use slot zero. In raw batches use `scene.local(action)` or an explicit `{ player: { slot }, action }` for deterministic replay. Timers can schedule trusted `Action.make` actions. In a composition, bind a handle with `match.player(scene, { instance })` to target a specific live instance.
