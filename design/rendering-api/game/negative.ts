import { Effect, Schema } from "effect"
import { Browser, Event, Input, Message, Player, Replay, Scene, Session, Story } from "../api/index.ts"
import { ToTitle, App } from "./app/contract.ts"
import { BoatLogic } from "./boat/boat.ts"
import { Boat, LapCompleted } from "./boat/contract.ts"
import { Sail } from "./boat/controls.ts"
import { CountdownLogic, CountdownView } from "./countdown/countdown.ts"
import { Course, Finish } from "./course/contract.ts"
import { CourseLogic, CourseView } from "./course/course.ts"
import { HudView } from "./hud/hud.ts"
import { InventoryView } from "./inventory/inventory.ts"
import { System } from "./controls.ts"
import { PauseView } from "./pause/pause.ts"
import { RaceLogic } from "./race/race.ts"
import { Scoreboard, ScoreboardLogic } from "./scoreboard/scoreboard.ts"
import { SettingsLogic, SettingsView } from "./settings/settings.ts"
import { TitleLogic } from "./title/title.ts"

declare const element: Element
declare const recording: Replay.Recording<"Race">
const player = Player.Id.make("0")
const Probe = Scene.simulation({ name: "Probe" })
const Panel = Scene.local({ name: "Panel" })
const Nested = Scene.simulation({ name: "Nested", shares: () => 0 })

// 1. Sending a message the scene does not accept.
Probe.logic({
  uses: [Course],
  // @ts-expect-error Course accepts Finish, not ToTitle.
  step: $ => $.send(Course, new ToTitle())
})

// 2. Reaching a scene that is not declared in `uses`.
Probe.logic({
  uses: [Course],
  // @ts-expect-error Boat is not a dependency of Probe.
  step: $ => ($.all(Boat), $)
})

// 3. Reading a scene nobody provides above: the HUD is mounted without a Race.
// @ts-expect-error No ancestor provides Boat or Course.
Browser.run(HudView, element)
// @ts-expect-error A boat alone has no Course and no fleet to read.
Replay.run(BoatLogic, { scene: "Boat", ticks: 1 })
// @ts-expect-error The stub is for the wrong scene.
Story.scene(BoatLogic, { key: player, props: { lane: 0 }, stubs: [Story.stub(Probe, undefined as never)] })

// @ts-expect-error A scene never provides itself to itself: the outer Nested would have none to read.
Replay.run(Nested.logic({ uses: [Nested], step: $ => ($.get(Nested), $) }), { scene: "Nested", ticks: 1 })

// 4. A conditional child does not satisfy a mandatory dependency.
const Conditional = Probe.logic({
  children: ({ props }) => ({
    course: Object.keys(props).length > 0 && Scene.child(CourseLogic, { props: { laps: 1 } }),
    scoreboard: Scene.child(ScoreboardLogic),
    boats: [player].map(key => Scene.child(BoatLogic, { key, props: { lane: 0 } }))
  })
})
// @ts-expect-error Course may be absent.
Replay.run(Conditional, { scene: "Probe", ticks: 1 })

// 5. One member of a collection needs its key, and may be missing.
Probe.logic({
  uses: [Boat],
  // @ts-expect-error Which boat?
  step: $ => ($.get(Boat), $)
})
Probe.logic({
  uses: [Boat],
  // @ts-expect-error The boat may have left.
  step: $ => ($.get(Boat, player).speed, $)
})
// @ts-expect-error A boat cannot be selected without a key.
Scene.child(BoatLogic, { props: { lane: 0 } })
// @ts-expect-error Two scoreboards in one scope could not be told apart.
Probe.logic({ children: () => ({ boards: [Scene.child(ScoreboardLogic), Scene.child(ScoreboardLogic)] }) })

// 6. Consuming an event the scene never emits.
Probe.logic({
  uses: [Boat],
  // @ts-expect-error Boats do not sink.
  on: { Boat: { Sunk: $ => $ } }
})
Probe.logic({
  uses: [Scoreboard],
  // @ts-expect-error Scoreboard emits nothing.
  on: { Scoreboard: { LapCompleted: $ => $ } }
})
// @ts-expect-error Emitting an event the contract does not declare.
Probe.logic({ step: $ => $.emit(new LapCompleted({ lap: 1 })) })

// 7. The tiers. Nothing local may influence the simulation except through player input.
// @ts-expect-error A simulation scene cannot use a local one.
Probe.logic({ uses: [App] })
// @ts-expect-error A simulation scene cannot select a local child.
Probe.logic({ children: () => ({ settings: Scene.child(SettingsLogic) }) })
// @ts-expect-error A simulation enters a local scene through a Session.
Panel.logic({ children: () => ({ race: Scene.child(RaceLogic, { props: { laps: 1 } }) }) })
Panel.logic({ children: () => ({ race: Session.local(RaceLogic, { props: { laps: 1 }, seats: 1 }) }) })
Panel.logic({
  uses: [Course],
  // @ts-expect-error Finish is not a player message, so no client may submit it.
  step: $ => $.send(Course, new Finish({ player }))
})

// @ts-expect-error A simulation starts no effects. Every peer re-runs it, so it can only be told a result.
Probe.logic({ step: $ => $.run(Effect.void) })
Probe.logic({
  // @ts-expect-error Nor after another transition.
  step: $ => $.after("probe", 1, undefined as never).run(Effect.void)
})
Panel.logic({ step: $ => $.run(Effect.void) })
// @ts-expect-error Only a local scene is opened by a seat, so only a local scene can be shared.
Probe.logic({ owner: "shared" })
// @ts-expect-error A scene keyed by player belongs to that player.
Scene.local({ name: "Mine", key: Player.Id }).logic({ owner: "shared" })

// 8. Views place children and send messages. They own nothing.
Browser.scene(RaceLogic).make({
  view: h => {
    // @ts-expect-error The slot holds a countdown.
    h.children.countdown(InventoryView)
    // @ts-expect-error Race has no such child.
    h.children.pause(PauseView)
    // @ts-expect-error A view cannot add a simulation scene: other peers do not run this view.
    h.place(CountdownView)
    // @ts-expect-error The HUD is keyed by player.
    h.place(HudView)
    return h.div(h.children.countdown(CountdownView))
  }
})
Browser.scene(TitleLogic).make({
  // @ts-expect-error Title's logic already selects Settings. Placing it again would be a second instance.
  view: h => h.place(SettingsView)
})
Browser.scene(BoatLogic).make({
  view: (h, model) => {
    // @ts-expect-error The model is read-only.
    model.speed = 100
    // @ts-expect-error A view sends only what its own scene accepts from a player.
    return h.button.on("click", new Finish({ player })).children("Finish")
  }
})
// @ts-expect-error An application root is local.
Browser.run(CourseView, element)

// 9. Input.
// @ts-expect-error A button source cannot drive an axis.
Input.bind(Sail.steer, Input.key("KeyB"))
// @ts-expect-error Nor can an axis source be a button's default.
Input.button([Input.keys("KeyA", "KeyD")])
Scene.simulation({ name: "Pilot", input: Sail }).logic({
  // @ts-expect-error An axis has no press.
  press: { steer: $ => $ }
})
Scene.simulation({ name: "Pilot", input: Sail }).logic({
  // @ts-expect-error Horn is not an input of this scene.
  step: $ => ($.input.horn, $)
})

// @ts-expect-error Nothing can hold back a global action.
Scene.local({ name: "Jail", captures: [System.pause] })
// @ts-expect-error Nor a group that contains one.
Scene.simulation({ name: "Jail", captures: [Sail, System] })
Scene.local({ name: "Modal", captures: "all" })

// 10. Handlers.
class Tilt extends Message.make("Tilt", { by: Schema.Int }) {}
class Tilted extends Event.make("Tilted") {}
const Table = Scene.simulation({ name: "Table", model: Schema.Struct({ angle: Schema.Int }), messages: [Tilt], events: [Tilted] })
// @ts-expect-error Tilt has no handler.
Table.logic({ init: () => ({ angle: 0 }) })
// @ts-expect-error Table has no Spin message.
Table.logic({ init: () => ({ angle: 0 }), update: { Tilt: $ => $, Spin: () => ({ angle: 1 }) } })
// @ts-expect-error A model needs init.
Table.logic({ update: { Tilt: $ => $ } })
// @ts-expect-error The model has the wrong type.
Table.logic({ init: () => ({ angle: "0" }), update: { Tilt: $ => $ } })

// The recording names its scene.
Replay.run(RaceLogic, recording)
// @ts-expect-error A race recording cannot drive another simulation.
Replay.run(CountdownLogic, recording)
