# Compose a game and own its resources

## Choose how a simulation runs

| Need | Entry point | Who advances it |
| --- | --- | --- |
| A test or tool | `yield* Story.simulate(logic, options)` | The caller |
| A headless run with policies or a recording | `yield* Session.run(Session.local(logic, options))` | The caller, with `yield* session.tick()` |
| Play in a browser | A child `Session.local(logic, options)` of a local scene, under `Browser.run(view, element)` | The browser host |
| Network play | A child `Session.online(logic, options)` | The client, ahead of the server. See [Multiplayer](./multiplayer.md). |
| A dedicated server | `SessionHost` from `arcadekit/server` | The server |

## Derive the scene tree from the model

`children` returns the scenes the current state needs, by name. It runs after every commit. A child that is still returned keeps its state. One that is no longer returned is closed, with its timers and running Effects. There is no push or pop.

- `Scene.child(logic, { props, key })` selects a child of the same tier.
- `Session.local(logic, { props, seats, seed, frozen, resume, key })` selects a simulation from a local scene. `frozen` stops its clock.
- An array selects a collection. Give each a `key`.
- Write `condition && Scene.child(...)`. `false` means no child.
- Change the `key` to start a child again from `init`.

A selected course starts a run. Its `RunEnded` event moves the campaign to results. The parent names no detail of how a run is won.

```ts
// src/game/Campaign.ts
import { Schema } from "effect"
import { Scene, Session } from "arcadekit"
import { Harbor, HarborLogic } from "../harbor/Harbor.ts"
import { recordBest } from "../profile/BestTimes.ts"
import { Menu } from "../run/controls.ts"
import { CourseId } from "../run/Course.ts"
import { Run, RunLogic } from "../run/Run.ts"
import { Pause, PauseLogic } from "./Pause.ts"
import { Results, ResultsLogic } from "./Results.ts"

export const Campaign = Scene.local({
  name: "Campaign",
  model: Schema.Union([
    Schema.TaggedStruct("Harbor", {}),
    Schema.TaggedStruct("Running", { course: CourseId, paused: Schema.Boolean }),
    Schema.TaggedStruct("Results", { course: CourseId, ticks: Schema.Int, cleared: Schema.Boolean })
  ]),
  input: { pause: Menu.pause }
})

export const CampaignLogic = Campaign.logic({
  uses: [
    Scene.optional(Harbor), Scene.optional(Run), Scene.optional(Pause), Scene.optional(Results)
  ],
  init: () => ({ _tag: "Harbor" }),
  children: ({ model }) => ({
    harbor: model._tag === "Harbor" && Scene.child(HarborLogic),
    run: model._tag === "Running" &&
      Session.local(RunLogic, { props: { course: model.course }, frozen: model.paused }),
    pause: model._tag === "Running" && model.paused && Scene.child(PauseLogic),
    results: model._tag === "Results" && Scene.child(ResultsLogic, {
      props: { course: model.course, ticks: model.ticks, cleared: model.cleared }
    })
  }),
  press: {
    pause: $ => $.model._tag === "Running" ? $.set({ ...$.model, paused: true }) : $
  },
  on: {
    Harbor: { Departed: ($, { course }) => $.set({ _tag: "Running", course, paused: false }) },
    Pause: { Resumed: $ => $.model._tag === "Running" ? $.set({ ...$.model, paused: false }) : $ },
    Run: {
      RunEnded: ($, { course, ticks, cleared }) => {
        const over = $.set({ _tag: "Results", course, ticks, cleared })
        return cleared ? over.run(recordBest(course, ticks)) : over
      }
    },
    Results: { Left: $ => $.set({ _tag: "Harbor" }) }
  }
})
```

The harbor and the menus say what happened and let the parent decide what follows. A session starts when its child is selected, so choosing a course is only a change of model.

```ts
// src/harbor/Harbor.ts
import { Schema } from "effect"
import { Event, Scene, Session } from "arcadekit"
import { Menu } from "../run/controls.ts"
import { CourseId } from "../run/Course.ts"
import { TrafficLogic } from "./Traffic.ts"

export class Departed extends Event.make("Departed", { course: CourseId }) {}

export const Harbor = Scene.local({
  name: "Harbor",
  model: Schema.Struct({ course: CourseId }),
  input: { confirm: Menu.confirm, switch: Menu.switch },
  events: [Departed]
})

export const HarborLogic = Harbor.logic({
  init: () => ({ course: "cove" }),
  children: () => ({ traffic: Session.local(TrafficLogic) }),
  press: {
    confirm: $ => $.emit(new Departed({ course: $.model.course })),
    switch: $ => $.evolve({ course: course => course === "cove" ? "strait" : "cove" })
  }
})
```

## Reach another scene

List a contract in `uses` to read it with `$.get`, message it with `$.send` or listen to it under `on`. The nearest one is found first, among this scene's children, then its ancestors' children, then the root. Nothing is passed down by hand.

- A scene that must be there is a plain entry. TypeScript refuses a tree that lacks it.
- A scene that may be missing is `Scene.optional(Other)`. Reads return `undefined`, and messages to it are dropped. A session's scenes are always optional to the scene that selects it.
- `$.get(Other)` returns what `Other` declares in `shares`. A collection takes a key, and `$.all(Other)` returns every member except the reader.
- A local scene can send a simulation only `Message.player` messages. A simulation cannot use a local scene, so a menu never affects a replay.
- Prefer an event when the emitter should not know who listens, and a message when the sender wants something done.

Read [Compose scenes](https://arcadekit.dev/guides/composition/).

## Open a modal

A scene with `captures` takes those actions away from every scene outside its subtree while it exists. `"all"` takes everything. The scenes below it keep running and read neutral input. Nobody asks whether a menu is open.

```ts
// src/game/Pause.ts
import { Event, Scene } from "arcadekit"
import { Menu } from "../run/controls.ts"

export class Resumed extends Event.make("Resumed") {}

export const Pause = Scene.local({
  name: "Pause",
  input: { confirm: Menu.confirm, pause: Menu.pause },
  captures: "all",
  events: [Resumed]
})

export const PauseLogic = Pause.logic({
  press: { confirm: $ => $.emit(new Resumed()), pause: $ => $.emit(new Resumed()) }
})
```

The capture is one rule and `frozen` is another. A chat box captures and lets the race go on. In an online match nobody may stop the clock, so the pause menu only captures. A key that was down when a capture began has to be released before it counts again.

## Call services

Call a service from a local scene with `$.run(effect)`. Events of a session reach local scenes once they are confirmed, so a request made there is made once, even if the network rolled the simulation back.

In Beacon Run a clear tries to [save a personal best](./persistence.md). Only a clear counts. The results appear at once, and a failed write leaves the player free to play again.

- An Effect that succeeds with one of the scene's messages sends it back to the scene. Map success and failure to messages when the screen should show them. Avoid claiming a record was saved until the write succeeds.
- An Effect that fails is logged and the game goes on. Handle the errors the player should know about.
- For cancellation, queues or a stream, use `Command` from `arcadekit/commands` and `$.watch`. Read [Commands](https://arcadekit.dev/guides/commands/).
- When the rules themselves need an answer, such as a server's approval, use a policy that submits a `Message.authority`. Read [Ask a service about an event](https://arcadekit.dev/guides/messages/).

A service a scene needs appears in the type of the finished program. Provide its Layer once, [at the entry](./layout.md).

## Bind resources to the right lifetime

- **Data required by the rules.** Load it in a local scene, keep it in the model and pass it to the simulation as `props`. Select the session only when the data is there.
- **Art and sound.** The view that draws them declares them. See [Load art and play sounds](./browser.md).
- **The whole application.** Acquire it in the scope around `Browser.run`.
