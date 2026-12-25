---
title: "Handle input and messages"
topics: [core]
---

The rules of a scene go in one of two places. **`step` runs on every tick. `on` runs when something happens.** Speed, gravity and a countdown belong in `step`. A jump, a timer that rings and a lap another scene completed belong in `on`.

`on` handles everything by its name. This table says where each thing goes.

| What happens | List it in | Handle it in |
| --- | --- | --- |
| A tick passes | – | `step` |
| A player does something | `input` | `on: { Boost }` |
| A scene, a timer or an effect tells this scene something | `accepts` | `on: { HideBanner }` |
| Another scene announces something | `uses`, with that scene | `on: { Boat: { LapCompleted } }` |

What this scene announces to others goes in `emits`. The regatta below has one of each.

```ts
import { Schema } from "effect"
import { Input, Message, Scene } from "arcadekit"

const Sail = Input.actions("Sail", { Boost: Input.button([Input.key("Space")]) })
class LapCompleted extends Message.make("LapCompleted", { lap: Schema.Int }) {}
class HideBanner extends Message.make("HideBanner") {}

const Boat = Scene.simulation({
  name: "Boat",
  model: Schema.Struct({ x: Schema.Finite, lap: Schema.Int }),
  input: Sail,
  emits: [LapCompleted]
})
const BoatLogic = Boat.logic({
  init: () => ({ x: 0, lap: 0 }),
  on: {
    Boost: $ => $.evolve({ x: x => x + 12 })
  },
  step: $ => {
    const x = $.model.x + 1
    if (x < 100) return $.evolve({ x })
    const lap = $.model.lap + 1
    return $.set({ x: 0, lap }).emit(new LapCompleted({ lap }))
  }
})

const Regatta = Scene.simulation({
  name: "Regatta",
  model: Schema.Struct({ banner: Schema.String }),
  accepts: [HideBanner]
})
const RegattaLogic = Regatta.logic({
  uses: [Boat],
  children: () => ({ boat: Scene.child(BoatLogic) }),
  init: () => ({ banner: "" }),
  on: {
    Boat: {
      LapCompleted: ($, { lap }) => $.set({ banner: `Lap ${lap}` }).after("banner", 120, new HideBanner())
    },
    HideBanner: $ => $.set({ banner: "" })
  }
})
```

The names in one `on` have to differ. If a button and a scene in `uses` share a name, TypeScript asks you to rename one of them.

A handler returns the next model, or a transition built from `$`. `$.set`, `$.evolve`, `$.emit`, `$.send` and `$.after` each return a new transition. Chain them and return the last one. In development, a handler that returns an earlier one fails with its name, because the later change would be lost. Return `$` to change nothing.

## Input is what a player does

Declare a **button** for something that comes without data and a **choice** for something that carries some, such as a map or a card.

```ts
import { Player } from "arcadekit"

const Ballot = Input.actions("Ballot", {
  Vote: Input.choice({ map: Schema.String }),
  Ready: Input.button([Input.key("Enter")])
})

const Lobby = Scene.simulation({
  name: "Lobby", input: Ballot,
  model: Schema.Struct({ votes: Schema.Record(Player.Id, Schema.String), ready: Schema.Array(Player.Id) })
})
const LobbyLogic = Lobby.logic({
  init: () => ({ votes: {}, ready: [] }),
  on: {
    Vote: ($, { map }) => $.evolve({ votes: votes => ({ ...votes, [$.player]: map }) }),
    Ready: $ => $.model.ready.includes($.player) ? $ : $.evolve({ ready: all => [...all, $.player] })
  }
})
```

A key, a gamepad or a click can press a button. A choice needs its data, so a view makes it. A click in a menu is input like any other. For a button that exists only on the page, write `Input.button()` without a source.

```ts
import { Browser } from "arcadekit/browser"

const LobbyView = Browser.scene(LobbyLogic).make({
  view: h => h.main(
    ...["dunes", "harbor"].map(map => h.button.on("click", Ballot.Vote({ map })).children(map)),
    h.button.on("click", Ballot.Ready).children("Ready")
  )
})
```

Input travels in the frame of the player who gave it. It is recorded, replayed, sent to the other machines and rolled back. In a simulation `$.player` says whose it is, and in a local scene `$.seat` does. A scene keyed by `Player.Id` hears its own player and nobody else.

This is how a match stays safe. From a player, a simulation takes the input its scenes list and nothing more. [Input](/guides/input/) covers devices, on-screen buttons and choices.

## Messages are what scenes tell each other

`Message.make` declares one. Where a contract lists it says which way it goes.

| | `accepts` | `emits` |
| --- | --- | --- |
| Means | What this scene can be told | What this scene announces |
| Who sends it | A scene that uses this one, with `$.send`. The scene itself, with `$.after`, `$.run` and `$.watch`. | The scene itself, with `$.emit` |
| Who handles it | This scene, by the message's name. TypeScript reports a missing handler. | Any scene that lists this one in `uses`, under this scene's name |

Ask who should know whom. A boat that announces a lap does not care who counts it, so the lap is in the boat's `emits`. A boat that a storm slows down is told so, and `Slow` is in its `accepts`.

```ts
class Slow extends Message.make("Slow") {}
const Dinghy = Scene.simulation({
  name: "Dinghy", model: Schema.Struct({ speed: Schema.Finite }), accepts: [Slow]
})
const DinghyLogic = Dinghy.logic({
  init: () => ({ speed: 3 }),
  on: { Slow: $ => $.evolve({ speed: 1 }) }
})

const Storm = Scene.simulation({ name: "Storm" })
const StormLogic = Storm.logic({
  uses: [Dinghy],
  step: $ => $.tick === 300 ? $.send(Dinghy, new Slow()) : $
})
```

A message to a scene that is gone is dropped. [Compose scenes](/guides/composition/#reach-another-scene) covers which scenes are in scope.

## What happens first

In one tick a scene handles what came in since the last one, in this order: what a session confirmed, due timers, messages, input. Then it runs `step`. Each handler sees the model the last one left. What scenes send or announce on the way is delivered after that, in the same tick, and `step` does not run again.

Input is handled player by player, in the order of the contract's `input` list. A button counts once per tick, whoever presses it. Every choice counts.

The engine then checks the model against its schema and the scene's `invariants`. If either fails, the tick is refused and the commit before it stands.

## Listen from a local scene

A simulation hears another simulation in the same tick. A local scene hears a session once the message is **confirmed**, each one exactly once, so a sound never plays for a prediction that was wrong. What it reads with `$.get` is confirmed as well.

```ts
const Cues = Scene.local({ name: "Cues", model: Schema.Struct({ laps: Schema.Int }) })
const CuesLogic = Cues.logic({
  uses: [Boat],
  init: () => ({ laps: 0 }),
  on: { Boat: { LapCompleted: $ => $.evolve({ laps: n => n + 1 }) } }
})
```

[Audio](/guides/audio/) runs a cue from a handler like this one.

## Ask a service

A simulation cannot wait for a server. When the rules need an answer from one, a **policy** hears the confirmed message, does the work and submits the answer. The answer is a `Message.authority`, which only the machine that hosts the match can send.

```ts
import { Context, Effect } from "effect"
import { Policy } from "arcadekit"

class Judge extends Context.Service<Judge, {
  readonly score: (map: string) => Effect.Effect<number>
}>()("guide/Judge") {}

class Played extends Message.make("Played", { map: Schema.String }) {}
class Scored extends Message.authority("Scored", { points: Schema.Int }) {}

const Round = Scene.simulation({
  name: "Round", accepts: [Scored], emits: [Played], model: Schema.Struct({ points: Schema.NullOr(Schema.Int) })
})
const RoundLogic = Round.logic({
  init: () => ({ points: null }),
  on: { Scored: ($, { points }) => $.set({ points }) },
  step: $ => $.tick === 60 ? $.emit(new Played({ map: "dunes" })) : $
})

export const judging = Policy.onConfirmed(Round, Played).make(({ message }) =>
  Effect.gen(function*() {
    const judge = yield* Judge
    return [Policy.submit(Round, new Scored({ points: yield* judge.score(message.map) }))]
  })
)
```

Install it where the game starts, with `Browser.run(view, element, { policies: [judging] })`. The game keeps running while the policy works, and the answer enters the next tick after it is ready. The answer is recorded with the input, so a [replay](/guides/replay/) never asks the service again. To answer a scene that has a key, add the key as the last argument of `Policy.submit`.

`Policy.submit` writes the message as JSON with its schema, so a field can be a `bigint` or a class. It throws when the schema has no JSON form for a value.

In a match with several players, only the machine that hosts it runs policies. They take messages one at a time, in order. A policy that fails stops the match, and so does one that falls 64 messages behind. Handle an expected failure inside the policy, and return `[]` when there is nothing to submit. Give the service a key such as the run's ID, so that a repeated request changes nothing. [Durable results](/guides/outbox/) covers a result that must survive a crash.
