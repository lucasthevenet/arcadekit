---
title: "Add a HUD"
topics: [core, browser]
---

A HUD is a local scene. It reads what the game shares, and its buttons press the game's controls for the player who uses it. Its own state, such as an open panel, never enters the game, a save or a replay.

```ts
import { Schema } from "effect"
import { Input, Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"

const Pad = Input.actions("Race", { Boost: Input.button([Input.key("Space")]) })
const Race = Scene.simulation({
  name: "Race",
  model: Schema.Struct({ distance: Schema.Int, charges: Schema.Int }),
  input: Pad,
  shares: ({ model }) => ({ charges: model.charges, finished: model.distance >= 100 })
})
const RaceLogic = Race.logic({
  init: () => ({ distance: 0, charges: 3 }),
  on: {
    Boost: $ => $.model.charges === 0 ? $
      : $.evolve({ charges: n => n - 1, distance: n => n + 12 })
  },
  step: $ => $.evolve({ distance: n => Math.min(100, n + 1) })
})

const Keys = Input.actions("Hud", { Help: Input.button([Input.key("KeyH")]) })
const Hud = Scene.local({
  name: "Hud", model: Schema.Struct({ help: Schema.Boolean }), input: Keys
})
const HudLogic = Hud.logic({
  uses: [Race],
  init: () => ({ help: false }),
  on: { Help: $ => $.evolve({ help: open => !open }) }
})

const HudView = Browser.scene(HudLogic).make({
  view: (h, model) => {
    const { charges, finished } = h.get(Race)
    return h.aside(
      h.span.attr("role", "status").children(finished ? "Finished!" : `${charges} boosts left`),
      h.button.disabled(finished || charges === 0).on("click", Pad.Boost).children("Boost"),
      h.button.on("click", Keys.Help).children("Controls"),
      model.help && h.p("Press Space or the button to accelerate.")
    )
  }
})

const RaceScreen = Browser.scene(RaceLogic).make({
  view: h => h.main(h.place(HudView))
})
```

`h.place` adds the HUD to the view that needs it. The race does not know the HUD exists, so a server runs the same rules without it. `uses: [Race]` makes the reads typed, and the HUD compiles only in a tree that has a race.

- **Only shared values are visible.** `shares` picks what other scenes may read. The rest of the model can change without touching the HUD.
- **A HUD reads what is confirmed.** In an online match a score is never taken back. `h.predicted.get(Race)` reads [what the player sees](/guides/multiplayer/#show-what-is-confirmed-or-predicted), for a value that has to keep up with the picture.
- **A click is input, like a key.** Both buttons press a control. `Pad.Boost` belongs to the race, so the race handles it and the HUD has no part in it. `Keys.Help` belongs to the HUD. See [put a button on the page](/guides/input/#put-a-button-on-the-page).
- **A HUD needs a scene only for state of its own.** A view of the race itself can hold a button that presses `Pad.Boost`.
- **Announce changes, not ticks.** The status text above changes with the boost count, so a screen reader stays quiet while the distance grows.
- **The view redraws after a commit.** Effect UI compares the result and updates only the elements that changed.

## One HUD per player

Give a local scene the key `Player.Id` and it belongs to that player. It receives only that seat's controls, and a click in its view counts as that player's.

```ts
import { Player } from "arcadekit"

const Panel = Scene.local({ name: "Panel", key: Player.Id })
const PanelView = Browser.scene(Panel.logic({})).make({
  view: h => h.button.on("click", Pad.Boost).children(`Boost player ${h.key}`)
})

const SplitScreen = Browser.scene(RaceLogic).make({
  view: h => h.main(...h.seats.map(({ player }) => h.place(PanelView, { key: player })))
})
```

`h.seats` lists the players at this machine, so an online match draws panels for the people here and none for the others.

## Use your own component

Any `Html.component` from `effect/ui/html` works inside a view. Use one for markup that takes props and emits events, such as a slider. Use a scene for anything that reads the game, listens to controls or has to be tested with it.

The Effect UI API is experimental in Effect 4.2.1. This checkout uses TypeScript 7.0.2. TypeScript 5.9.3 reports declaration errors even for a standalone `effect/ui/html` import. Projects using 5.9 can use `skipLibCheck` for that dependency check.
