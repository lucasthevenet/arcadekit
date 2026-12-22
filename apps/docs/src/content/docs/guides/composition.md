---
title: "Compose scenes"
topics: [core, browser]
---

A game is a tree of scenes. There are two kinds, and the difference decides where a scene can go.

| | `Scene.simulation` | `Scene.local` |
| --- | --- | --- |
| For | Rules every machine must agree on | Menus, HUDs, dialogs and anything one machine owns |
| Runs | On every peer, and again after a rollback | Once per tick, on this machine |
| Saved and replayed | Yes | No |
| Can start effects | No | Yes, with `$.run` and `$.watch` |
| Can read | Other simulation scenes | Both kinds |

The root is a local scene. It opens a simulation as a **session**, which owns the clock, the random seed, the players and the checkpoint of that part of the tree.

## Build a small game

This runner has a title, a race, a pause menu and a result. Start with the contracts. A contract is what other scenes may know, so none of them has to import another scene's rules.

```ts
import { Effect, Schema } from "effect"
import { Input, Event, Message, Scene, Session } from "arcadekit"

const Pad = Input.actions("relay", {
  boost: Input.button([Input.key("Space")]),
  pause: Input.button([Input.key("KeyP")]),
  confirm: Input.button([Input.key("Enter")])
})

class Finished extends Event.make("Finished", { ticks: Schema.Int }) {}
class Start extends Message.make("Start") {}
class Home extends Message.make("Home") {}

const Race = Scene.simulation({
  name: "Race",
  input: { boost: Pad.boost },
  model: Schema.Struct({ distance: Schema.Int, ticks: Schema.Int }),
  events: [Finished],
  shares: ({ model }) => ({ distance: model.distance })
})

const App = Scene.local({
  name: "App",
  messages: [Start, Home],
  model: Schema.Union([
    Schema.TaggedStruct("Title", {}),
    Schema.TaggedStruct("Racing", { run: Schema.Int }),
    Schema.TaggedStruct("Results", { ticks: Schema.Int })
  ])
})
```

The race reports what happened with an event. It does not know who listens.

```ts
const RaceLogic = Race.logic({
  init: () => ({ distance: 0, ticks: 0 }),
  press: { boost: $ => $.evolve({ distance: n => n + 12 }) },
  step: $ => {
    if ($.model.distance >= 100) return $
    const next = { distance: $.model.distance + 1, ticks: $.model.ticks + 1 }
    return next.distance >= 100 ? $.set(next).emit(new Finished({ ticks: next.ticks })) : $.set(next)
  }
})
```

## Select children from the model

`children` runs on every commit and returns the scenes that should exist. Leave one out by returning `false`. `on` handles the events of a scene named in `uses`.

```ts
const Menu = Scene.local({ name: "Menu", input: { confirm: Pad.confirm } })
const MenuLogic = Menu.logic({
  uses: [App],
  press: { confirm: $ => $.send(App, new Start()) }
})

const Results = Scene.local({
  name: "Results", props: Schema.Struct({ ticks: Schema.Int }), input: { confirm: Pad.confirm }
})
const ResultsLogic = Results.logic({
  uses: [App],
  press: { confirm: $ => $.send(App, new Home()) }
})

const AppLogic = App.logic({
  uses: [Scene.optional(Race)],
  init: () => ({ _tag: "Title" }),
  children: ({ model }) => ({
    menu: model._tag === "Title" && Scene.child(MenuLogic),
    race: model._tag === "Racing" && Session.local(RaceLogic, { key: model.run }),
    results: model._tag === "Results" && Scene.child(ResultsLogic, { props: { ticks: model.ticks } })
  }),
  update: {
    Start: $ => $.set({ _tag: "Racing", run: $.tick }),
    Home: $ => $.set({ _tag: "Title" })
  },
  on: {
    Race: { Finished: ($, { ticks }) => $.set({ _tag: "Results", ticks }) }
  }
})
```

- A child lives while its **name and key** stay the same. A new key starts it over, which is how each run begins fresh. Props can change on any commit without restarting it.
- Give an array of children with different keys for a list, such as one boat per player.
- `Scene.child` adds a child to this tree. `Session.local` opens a simulation. `Session.online` opens one that is [shared with other machines](/guides/rooms/).
- A removed child loses its state, its timers and its running effects.

## Reach another scene

List a scene in `uses` and you can read it, message it and listen to it. It has to be **in scope**, which means it is an ancestor, one of your own children, or a child of an ancestor. No wiring passes through the scenes in between.

| To | Write | Notes |
| --- | --- | --- |
| Read what it shares | `$.get(Race)` | Only the value `shares` returns, never the whole model |
| Read a collection | `$.all(Boat)` | A map from key to shared value |
| Ask it to do something | `$.send(App, new Start())` | Delivered in the same tick, after this round |
| Hear what happened | `on: { Race: { Finished } }` | A local scene hears only confirmed events, each one once |

TypeScript checks the scope. If `MenuLogic` is used in a tree with no `App`, the host refuses to compile it and names the missing scene. Wrap a scene in `Scene.optional` when it may be absent. Reading it can then give `undefined` and messages to it are dropped. A session is always optional to its parent, because an online room may still be connecting.

A local scene cannot change a simulation directly. It can send it a [player message](/guides/messages/#player-messages), which travels with that player's input.

## Pause with a scene that captures

A modal is a scene that captures controls. While it exists, nothing outside it receives them. There is no focus to manage and no paused flag to check in the race.

```ts
class Resumed extends Event.make("Resumed") {}

const PauseMenu = Scene.local({
  name: "PauseMenu", captures: "all", input: { confirm: Pad.confirm }, events: [Resumed]
})
const PauseMenuLogic = PauseMenu.logic({ press: { confirm: $ => $.emit(new Resumed()) } })

const Pause = Scene.local({
  name: "Pause", model: Schema.Struct({ open: Schema.Boolean }), input: { pause: Pad.pause }
})
const PauseLogic = Pause.logic({
  uses: [Scene.optional(PauseMenu)],
  init: () => ({ open: false }),
  children: ({ model }) => ({ menu: model.open && Scene.child(PauseMenuLogic) }),
  press: { pause: $ => $.evolve({ open: open => !open }) },
  on: { PauseMenu: { Resumed: $ => $.set({ open: false }) } }
})
```

`captures: "all"` takes every control. List actions or groups to take only those. An action declared `global: true`, such as a screenshot, reaches everyone and cannot be captured.

This menu blocks the controls and lets the race run on behind it, which is the only choice in a match other people are playing. To stop a solo game as well, keep the open flag where the session is selected and pass `frozen` to `Session.local`.

## Place scenes that only a view needs

The pause belongs to the page around the race. Nothing in the rules depends on it. A view can add such a scene itself with `h.place`.

```ts
import { Canvas, Browser } from "arcadekit/browser"

const Track = Canvas.scene(RaceLogic).make({
  size: [480, 160],
  view: h => [
    h.rect("sky", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#102a43" }),
    h.circle("runner", { x: 24 + h.lerp(m => m.distance) * 4.32, y: 80, radius: 9, fill: "#7cedcf" })
  ]
})

const PauseView = Browser.scene(PauseLogic).make({
  view: h => h.div(h.children.menu(
    Browser.scene(PauseMenuLogic).make({ view: h => h.p("Paused. Press Enter to resume.") })
  ))
})

const RaceView = Browser.scene(RaceLogic).make({
  view: h => h.section(
    h.viewport(Track, { label: "The race. Press Space to boost." }),
    h.place(PauseView)
  )
})

const AppView = Browser.scene(AppLogic).make({
  view: h => h.main(
    h.children.menu(Browser.scene(MenuLogic).make({ view: h => h.p("Press Enter to start.") })),
    h.children.race(RaceView),
    h.children.results(Browser.scene(ResultsLogic).make({
      view: h => h.p(`Finished in ${h.props.ticks} ticks. Press Enter to return.`)
    }))
  )
})

const play = (element: Element) => Effect.scoped(Browser.run(AppView, element, { actions: [Pad] }))
```

`h.children.race(RaceView)` draws a child the logic selected and draws nothing while there is none. Not drawing a child leaves it running. For a list, `h.children.boats.each(BoatView)` draws every boat and `h.children.boats(BoatView, { key })` draws one. `h.place(PauseView)` creates a local scene that lives while the view keeps placing it. A view can only place local scenes, so a drawing can never change what a simulation contains.

A view reads the scenes its logic lists in `uses`. It can list more of its own with `make({ uses: [Camera], view })`. The view of a simulation may read a local scene this way, for example to draw from the angle this player chose. The simulation still knows nothing about it. `h.get(Camera)` may be `undefined`, because nothing promises that the camera is mounted. [Domino Run](../../../../../../examples/dominoes/dominoes-three.ts) places its camera button beside the board and reads the angle in the Three.js view.

Define views outside `view` when they hold a renderer, so the canvas survives from one commit to the next. Keep `view` pure. A headless run also calls it, to learn which scenes it places.

## Test the whole tree

`Story.run` plays the same tree without a browser. Controls take the same route as hardware.

```ts
import { Story } from "arcadekit/testing"

const walkthrough = Effect.scoped(Effect.gen(function*() {
  const story = yield* Story.run(AppView, { actions: [Pad] })
  yield* story.press(0, Pad.confirm)
  yield* story.tick(10)
  const before = yield* story.model(Race)
  yield* story.press(0, Pad.pause)
  yield* story.press(0, Pad.boost)
  const paused = yield* story.model(Race)
  yield* story.press(0, Pad.confirm)
  yield* story.press(0, Pad.boost)
  const resumed = yield* story.model(Race)
  return { before, paused, resumed }
}))
```

The boost pressed under the menu never reaches the race. The one after it does.

## Draw several scenes on one canvas

A panel without a `size` draws inside another panel of the same renderer. Children paint where their call appears in the list, so a parent can draw a background behind one and a frame in front of it.

```ts
const Banner = Canvas.scene(PauseMenuLogic).make({
  view: h => h.text("paused", {
    x: 24, y: 48, font: "bold 20px sans-serif", fill: "#fff", value: "Enter to resume"
  })
})
const PauseLayer = Canvas.scene(PauseLogic).make({ view: h => h.children.menu(Banner) })

const Framed = Canvas.scene(RaceLogic).make({
  size: [480, 160],
  view: h => [
    h.rect("sky", { x: 0, y: 0, width: 480, height: 160, fill: "#102a43" }),
    h.place(PauseLayer),
    h.rect("frame", { x: 0, y: 156, width: 480, height: 4, fill: "#fff" })
  ]
})
```

Set `crossfadeMs: 150` beside `size` to blend the old picture over the new one when the scene at the back of the canvas is replaced. Only Canvas 2D can do this. The other renderers switch at once and report `Renderer.Unavailable` if you ask for a fade.

## Load before you switch

Rules never wait. A local scene loads what a simulation needs and passes it as props when it selects the session, so every peer starts from the same data. [Assets](/guides/assets/) shows a course loaded that way. [Save and resume](/guides/save/) shows how a session starts from a checkpoint.

[Harbor Rush](../../../../../../examples/harbor/app.ts) puts all of this together with four players, rebinding, a HUD and settings inside a pause menu.
