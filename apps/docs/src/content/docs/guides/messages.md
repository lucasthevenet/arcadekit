---
title: "Messages and facts"
topics: [core]
---

[The race](../../../../../../examples/race/race.ts) declares all its outward facts once on the scene. Any update or step can emit them, including cooldown feedback.

```ts
import { Schema } from "effect"
import { Message, Event, Scene } from "arcadekit"

class Boosted extends Event.make("Boosted", { readyAt: Schema.Int }) {}
class CoolingDown extends Event.make("CoolingDown", { remaining: Schema.Int }) {}
class Boost extends Message.make("Boost") {}
const Race = Scene.define({
  name: "Race", model: Schema.Struct({ distance: Schema.Int, readyAt: Schema.Int }),
  messages: [Boost], events: [Boosted, CoolingDown]
})
```

A message has one synchronous handler. Return the new model directly, or use the result helpers when you also want to emit a fact or request work. For instance, an accepted boost can update the model and tell audio when the next boost is available.

```ts
update: {
  Boost($) {
    if ($.model.readyAt > $.tick) {
      return $.emit(new CoolingDown({ remaining: $.model.readyAt - $.tick }))
    }
    const readyAt = $.tick + 30
    return $.evolve({ distance: n => n + 12, readyAt }).emit(new Boosted({ readyAt }))
  }
}
```

The next message sees the updated model. `$.emit` preserves fact order and leaves the model alone. A resume message can return `$.evolve({ paused: false })` and let the parent’s `children` declaration remove the menu. Check eligibility before changing timers or drawing random numbers. Emitting a fact leaves those effects intact. After the messages, `step` advances the world. The runtime validates the model and invariants before publishing the tick.

Use `scene.decodeMessage(unknown)` at input boundaries. It checks the tag and rejects unexpected fields. Use `scene.checkpoint(state)` and `yield* scene.restore(json)` to replay from a validated snapshot. Checkpoints contain the scene name, version, frequency, props, tick, model and random state. They exclude pending messages, live services and policy work. Bump the scene version when changing the meaning of saved data.

## Player messages

Use `Message.player` for a request a local or remote player can submit. Include the class once in `Scene.define({ messages: [...] })`. The same declaration supplies input validation, receipt inference and the wire codec. See [Dash](../../../../../../examples/multiplayer/multiplayer.ts) for cooldown feedback.

```ts
import { Message } from "arcadekit"

class Boost extends Message.player("Boost") {}
```

Call `yield* session.player.send(new Boost())` and wait for `ticket.awaitConfirmed`. The receipt identifies the tick and message. Observe the confirmed stream before sending to see gameplay feedback. Include a request ID in the message and its outcome events if the UI needs an exact match. A stopped session fails a pending ticket with `Session.Closed`. An online deadline can fail with `Multiplayer.Expired`.

Player updates receive `player.slot` from the runtime. Local sessions use slot zero. In raw batches use `scene.local(message)` or an explicit `{ player: { slot }, message }` for deterministic replay. Timers can schedule trusted `Message.make` messages. In a composition, bind a handle with `match.player(scene, { instance })` to target a specific live instance.
