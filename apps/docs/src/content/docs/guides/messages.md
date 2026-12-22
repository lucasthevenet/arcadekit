---
title: "Messages and facts"
topics: [core]
---

A **message** asks a scene to do something. An **event** reports a fact, something that happened. Declare both on the contract.

```ts
import { Schema } from "effect"
import { Event, Message, Scene } from "arcadekit"

class Boosted extends Event.make("Boosted", { readyAt: Schema.Int }) {}
class CoolingDown extends Event.make("CoolingDown", { remaining: Schema.Int }) {}
class Boost extends Message.player("Boost") {}

const Race = Scene.simulation({
  name: "Race",
  model: Schema.Struct({ distance: Schema.Int, readyAt: Schema.Int }),
  messages: [Boost],
  events: [Boosted, CoolingDown]
})
```

Every declared message has one handler. TypeScript reports a missing one. A handler returns the next model, or a transition built from `$`.

```ts
const RaceLogic = Race.logic({
  init: () => ({ distance: 0, readyAt: 0 }),
  update: {
    Boost: $ => {
      if ($.model.readyAt > $.tick) {
        return $.emit(new CoolingDown({ remaining: $.model.readyAt - $.tick }))
      }
      const readyAt = $.tick + 30
      return $.evolve({ distance: n => n + 12, readyAt }).emit(new Boosted({ readyAt }))
    }
  }
})
```

`$.set`, `$.evolve`, `$.emit`, `$.send` and `$.after` each return a new transition. Chain them and return the last one. In development, a handler that returns an earlier one fails with its name, because the later change would be lost. Return `$` to change nothing.

The next message sees the updated model. After the messages of a tick, `step` runs last. The engine checks the model against its schema and the scene's `invariants` before it commits the tick. If either fails, the tick is refused and the commit before it stands.

## Who may send what

| Declared with | Sent by |
| --- | --- |
| `Message.make` | Other scenes, with `$.send`, and a scene's own timers |
| `Message.player` | A player, from a view or a local scene, and other scenes |
| `Message.authority` | The machine that hosts the match, to report a result such as a saved score |

This is how a match stays safe. A player can only submit the messages the scene declared for players.

## Player messages

A player message travels in that player's input frame. It is recorded, replayed, sent to the other machines and rolled back with the rest of the input. The handler knows who sent it.

```ts
import { Player } from "arcadekit"

class Vote extends Message.player("Vote", { input: { map: Schema.String } }) {}
const Lobby = Scene.simulation({
  name: "Lobby", messages: [Vote], model: Schema.Struct({ votes: Schema.Record(Player.Id, Schema.String) })
})
const LobbyLogic = Lobby.logic({
  init: () => ({ votes: {} }),
  update: {
    Vote: ($, { map }) => $.evolve({ votes: votes => ({ ...votes, [$.player]: map }) })
  }
})
```

A scene keyed by `Player.Id` accepts player messages from its owner alone. A message to a scene that is gone, or from a player who may not send it, is dropped. An online game cannot avoid that, since the scene may have ended while the message was on its way.

Prefer a [control](/guides/input/) for anything a player does with a button. It reaches the rules the same way and can be rebound. Use a message when it carries data, such as a map name or a card.

## Listen to events

Name the scene in `uses` and handle its events in `on`. A simulation hears another simulation's events in the same tick. A local scene hears a session's events once they are **confirmed**, each one exactly once, so a sound never plays for a prediction that was wrong.

```ts
const Cues = Scene.local({ name: "Cues", model: Schema.Struct({ boosts: Schema.Int }) })
const CuesLogic = Cues.logic({
  uses: [Race],
  init: () => ({ boosts: 0 }),
  on: { Race: { Boosted: $ => $.evolve({ boosts: n => n + 1 }) } }
})
```

[Audio](/guides/audio/) runs a cue from a handler like this one.

## Ask a service about an event

A simulation cannot wait for a server. When the rules need an answer from one, a **policy** hears the confirmed event, does the work and submits the answer as a `Message.authority`.

```ts
import { Context, Effect } from "effect"
import { Policy } from "arcadekit"

class Judge extends Context.Service<Judge, {
  readonly score: (map: string) => Effect.Effect<number>
}>()("guide/Judge") {}

class Played extends Event.make("Played", { map: Schema.String }) {}
class Scored extends Message.authority("Scored", { input: { points: Schema.Int } }) {}

const Round = Scene.simulation({
  name: "Round", events: [Played], messages: [Scored], model: Schema.Struct({ points: Schema.NullOr(Schema.Int) })
})
const RoundLogic = Round.logic({
  init: () => ({ points: null }),
  update: { Scored: ($, { points }) => $.set({ points }) },
  step: $ => $.tick === 60 ? $.emit(new Played({ map: "dunes" })) : $
})

export const judging = Policy.onConfirmed(Round, Played).make(({ event }) =>
  Effect.gen(function*() {
    const judge = yield* Judge
    return [Policy.submit(Round, new Scored({ points: yield* judge.score(event.map) }))]
  })
)
```

Install it where the game starts, with `Browser.run(view, element, { policies: [judging] })`. The game keeps running while the policy works, and the answer enters the next tick after it is ready. The answer is recorded as input, so a [replay](/guides/replay/) never asks the service again.

In a match with several players, only the machine that hosts it runs policies. They take events one at a time, in order. A policy that fails stops the match, and so does one that falls 64 events behind. Handle an expected failure inside the policy, and return `[]` when there is nothing to submit. Give the service a key such as the run's ID, so that a repeated request changes nothing. [Durable results](/guides/outbox/) covers a result that must survive a crash.

[Compose scenes](/guides/composition/#reach-another-scene) covers which scenes are in scope.
