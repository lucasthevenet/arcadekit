---
"arcadekit": minor
---

Give a scene two places for its rules. `step` runs every tick, and `on` runs when something happens. That can be something a player does, a message to the scene, or a message another scene emits.

```ts
const Table = Input.actions("Table", { Play: Input.choice({ card: Schema.Int }) })
class Played extends Message.make("Played", { card: Schema.Int }) {}

const Match = Scene.simulation({
  name: "Match", model: Schema.Struct({ pile: Schema.Array(Schema.Int) }), input: Table, emits: [Played]
})
const MatchLogic = Match.logic({
  init: () => ({ pile: [] }),
  on: { Play: ($, { card }) => $.evolve({ pile: pile => [...pile, card] }).emit(new Played({ card })) }
})
```

**Input.** Everything a player does is input. A request with data is an `Input.choice`. A button on the page raises the same input as a key, with `.on("click", Pad.Boost)` or `.on("click", Table.Play({ card }))`, and a local scene does it with `$.press(input)`. It is recorded and replayed, and an online session sends it to the authority. Names are written in PascalCase.

**Messages.** What scenes tell each other is a message. A contract lists what the scene `accepts` and what it `emits`. `Message.make(tag, fields)` defines both and replaces `Action.make` and `Event.make`. Policies and statecharts receive messages too. `Message.authority` is what only the authority may submit.

**Order.** A scene handles due timers first, then messages, then input, then its ECS systems from the `decisions` phase on, then `step`.

**Sessions and tests.** `session.press(player, input)` acts for a player and `session.submit(Scene, message)` for the authority. A host ignores any message in the frame of a peer. `Replica.define` lists the choices a view may make in `input`. A story has `press`, `raise` and `emitted`, and `Property` generates choices from the contracts.

[Handle input and messages](https://arcadekit.dev/guides/messages/) explains the model, and [the upgrade guide](https://arcadekit.dev/guides/migration/) lists each old name beside its replacement.
