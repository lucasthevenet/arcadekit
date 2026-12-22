---
title: "Add a HUD"
topics: [ui]
---

`RaceHud` below is a standard `Html.component` from `effect/ui/html`. It displays two props and emits a tagged request when the player clicks a native button. The component's status text announces changes to the boost count and the finish without reading every tick aloud.

```ts
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Select, Ui } from "arcadekit/ui"
import { Boost, Race } from "./examples/race/race.ts"

const Click = UiSchema.TaggedEnum({ Boost: {} })
const Requests = UiSchema.TaggedEnum({ RequestedBoost: {} })

const RaceHud = Html.component({
  name: "RaceHud",
  props: Schema.Struct({ charges: Schema.Int, finished: Schema.Boolean }),
  model: Schema.Struct({}),
  message: Click,
  events: Requests
}).make({
  init: () => ({}),
  update: { Boost: $ => $.emit(Requests.RequestedBoost()) },
  view: h => h.div(
    h.span.attr("role", "status").children(h.props.finished ? "Finished!" : `${h.props.charges} boosts left`),
    h.button.disabled(h.props.finished || h.props.charges === 0).on("click", Click.Boost()).children("Boost")
  )
})

const Hud = Ui.overlay(Race, RaceHud, {
  props: Select.struct({
    charges: m => m.charges,
    finished: m => m.finished
  }),
  messages: { RequestedBoost: () => new Boost() }
})
```

Use `const hud = yield* Ui.mount(game, Hud, panel)` with a session, match or browser handle and a dedicated DOM element. The overlay observes the current state and subsequent changes on the game's clock. It reuses the same component while the instance is active, setting props only when the selection changes. Use `props: (model, state) => ...` for selectors that need the tick or scene props, or provide `equals` for a custom comparison.

Each event handler returns a scene message or `undefined`. Messages enter the same bounded queue as other gameplay input. The bridge also buffers up to 64 pending emissions. Overflow fails `hud.awaitExit` with `Session.InputFull`. The caller can stop the overlay with `hud.stop` or close its scope. Pausing, sleeping or replacing the scene unmounts its HUD. An old button cannot submit to a new instance. Custom UI toolkits can implement `Ui.custom` with a scoped mount that returns a prop setter.

The Effect UI API is experimental in Effect 4.2.1. This checkout uses TypeScript 7.0.2. TypeScript 5.9.3 reports declaration errors even for a standalone `effect/ui/html` import. Projects using 5.9 can use `skipLibCheck` for that dependency check.

## Keep controls local to a mounted screen

Register extra screen messages with ArcadeKit’s `Message.make`. The model uses Effect Schema. Effect UI runs the host update and supplies the HTML helpers.

```ts
import { Schema } from "effect"
import { Message } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Race, Boost } from "./examples/race/race.ts"

class Toggle extends Message.make("Toggle") {}
const Panel = Browser.scene(Race, {
  model: Schema.Struct({ open: Schema.Boolean }), messages: [Toggle]
}).make({
  init: () => ({ open: false }),
  update: { Toggle: $ => $.evolve({ open: value => !value }) },
  view: (h, model) => h.div(
    h.button.on("click", new Toggle()).children("Controls"),
    h.local.open && h.p("Press Boost to accelerate."),
    h.button.on("click", new Boost()).children("Boost " + model.charges)
  )
})
```

Each mount owns `h.local`. It survives game state updates and resets on remount. Only `Boost` enters the game queue. The screen's `Toggle` creates no game ticket or replay entry. Use distinct tags for the two registries.
