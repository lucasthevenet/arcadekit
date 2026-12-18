---
title: "Actions and facts"
topics: [core]
---

[The race](../../../../../../examples/race/race.ts) declares the facts that each action can emit and the reasons a player can be refused.

```ts
import { Schema } from "effect"
import { Action, Event, Rejection } from "arcadekit"

class Boosted extends Event.make("Boosted", { readyAt: Schema.Int }) {}
class CoolingDown extends Rejection.make("CoolingDown", { remaining: Schema.Int }) {}
class Boost extends Action.make("Boost", {
  events: [Boosted],
  rejects: [CoolingDown]
}) {}
```

An action has one synchronous handler. Return the new model directly, or use the result helpers when you also want to emit a fact or request work. For instance, an accepted boost can update the model and tell audio when the next boost is available.

```ts
update: {
  Boost($) {
    if ($.model.readyAt > $.tick) {
      return $.reject(new CoolingDown({ remaining: $.model.readyAt - $.tick }))
    }
    const readyAt = $.tick + 30
    return $.evolve({ distance: n => n + 12, readyAt }).emit(new Boosted({ readyAt }))
  }
}
```

The next action sees the updated model. `$.emit` preserves fact order and leaves the model alone. A resume action can return `$.evolve({ paused: false })` and let the parent’s `children` declaration remove the menu. Its acceptance has an empty event list. Return `$.reject(reason)` to discard the action's staged changes. After the actions, `step` advances the world. The runtime validates the model and invariants before publishing the tick.

Use `scene.decodeAction(unknown)` at input boundaries. It checks the tag and rejects unexpected fields. Use `scene.checkpoint(state)` and `yield* scene.restore(json)` to replay from a validated snapshot. Checkpoints contain the scene name, version, frequency, props, tick, model and random state. They exclude pending actions, live services and policy work. Bump the scene version when changing the meaning of saved data.

## Player actions

Use `Action.player` for a request a local or remote player can submit. Include the class once in `Scene.define({ actions: [...] })`. The same declaration supplies input validation, receipt inference and the wire codec. See [Dash](../../../../../../examples/multiplayer/multiplayer.ts) for a cooldown rejection.

```ts
import { Schema } from "effect"
import { Action, Event, Rejection } from "arcadekit"

class Boosted extends Event.make("Boosted") {}
class Empty extends Rejection.make("Empty") {}
class Boost extends Action.player("Boost", { events: [Boosted], rejects: [Empty] }) {}
```

Call `yield* session.player.send(new Boost())` and wait for `ticket.awaitConfirmed`. A refusal is a successful receipt with `_tag: "Rejected"`. The reason is specific to that action. A stopped session fails a pending ticket with `Session.Closed`. An online deadline can fail with `Multiplayer.Expired`.

Player updates receive `player.slot` from the runtime. Local sessions use slot zero. In raw batches use `scene.local(action)` or an explicit `{ player: { slot }, action }` for deterministic replay. Timers can schedule trusted `Action.make` actions. In a composition, bind a handle with `match.player(scene, { instance })` to target a specific live instance.
