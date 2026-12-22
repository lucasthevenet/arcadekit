/** Every directive below suppresses an error. An unneeded one fails the build. */
import { Effect, Schema } from "effect"
import { Bind, Browser, Controls, Driver, Event, Message, Player, Scene, Story } from "../api/index.ts"
import { System } from "./app/System.ts"
import { LapCompleted } from "./boat/Boat.ts"
import { BoatLive } from "./boat/BoatLive.ts"
import { BoatScreen } from "./boat/BoatView.ts"
import { Helm } from "./boat/Helm.ts"
import { Countdown, CountdownLive } from "./countdown/Countdown.ts"
import { Course } from "./course/Course.ts"
import { CourseLive } from "./course/CourseLive.ts"
import { HudScreen } from "./hud/Hud.ts"
import { Pause, PauseLive } from "./pause/Pause.ts"
import { RaceLive } from "./race/Race.ts"
import { TitleScreen } from "./title/Title.ts"

class Secret extends Message.make("Secret") {}
class Hello extends Message.player("Hello") {}
class Never extends Event.make("Never") {}

/** A small keyless simulation to break in different ways. */
class Probe extends Scene.Simulation<Probe>()("Probe", {
  model: { count: Schema.Int, hidden: Schema.Int },
  shares: ["count"],
  messages: [Secret, Hello],
  receives: ["Hello"]
}) {}
class Gull extends Scene.Simulation<Gull>()("Gull", {
  key: Schema.String,
  messages: [Hello],
  receives: ["Hello"]
}) {}
const zero = () => ({ count: 0, hidden: 0 })
const idle = { init: zero, update: { Secret: zero, Hello: zero } }
const ProbeLive = Probe.logic(idle)

class Watcher extends Scene.Simulation<Watcher>()("Watcher") {}

// 1. Sending a message the target does not accept.
Watcher.compose({ uses: [Course] }).logic({
  // @ts-expect-error LapCompleted is not a message of Course
  step: $ => $.send(Course, new LapCompleted({ lap: 1 }))
})

// 2. Sending a message the target keeps private.
Watcher.compose({ uses: [Probe] }).logic({
  // @ts-expect-error Secret is not listed in receives
  step: $ => $.send(Probe, new Secret())
})

// 3. Reading a scene that is not declared in `uses`.
Watcher.compose({ uses: [Course] }).logic({
  // @ts-expect-error Countdown is not in scope
  step: $ => $.read(Countdown) ? $.model : $.model
})

// 4. Reading a field the contract does not share.
Watcher.compose({ uses: [Probe] }).logic({
  // @ts-expect-error hidden is private to Probe
  step: $ => $.read(Probe).hidden > 0 ? $.model : $.model
})

// 5. Addressing one of several instances without saying which.
Watcher.compose({ uses: [Scene.many(Gull)] }).logic({
  // @ts-expect-error a keyed scene needs a key before the message
  step: $ => $.send(Gull, new Hello())
})

// 6. Consuming an event the scene never emits.
Watcher.compose({ uses: [Course] }).logic({
  on: {
    Course: {
      // @ts-expect-error Course does not emit LapCompleted
      LapCompleted: $ => $.model
    }
  }
})

// 7. Emitting an undeclared event.
Watcher.compose({}).logic({
  // @ts-expect-error Watcher declares no events
  step: $ => $.emit(new Never())
})

// 8. A simulation depending on a local scene.
// @ts-expect-error Pause lives on one machine
Watcher.compose({ uses: [Pause] })

// 9. A simulation running an effect.
Watcher.compose({}).logic({
  // @ts-expect-error only a local step has run
  step: $ => $.run(Effect.void)
})

// 10. A simulation placing a local child.
// @ts-expect-error PauseLive cannot be part of a checkpoint
Watcher.compose({ children: () => ({ pause: Scene.child(PauseLive) }) })

// 11. Starting a simulation whose scenes need something no one provides.
class Shell extends Scene.Local<Shell>()("Shell") {}
const LonelyLive = Watcher.compose({ uses: [Course] }).logic({ step: $ => $.model })
Shell.compose({
  children: () => ({
    // @ts-expect-error Course is not provided inside the simulation
    lonely: Scene.simulate(LonelyLive, { driver: Driver.local({ seats: [] }) })
  })
})

// 12. A conditional child does not satisfy a scene that always needs it.
const ConditionalLive = Probe.compose({
  children: ({ model }) => ({
    course: model.count > 0 && Scene.child(CourseLive, { props: { laps: 1 } }),
    reader: Scene.child(LonelyLive)
  })
}).logic(idle)
Shell.compose({
  children: () => ({
    // @ts-expect-error Course may be absent while the reader runs
    broken: Scene.simulate(ConditionalLive, { driver: Driver.local({ seats: [] }) })
  })
})

// 13. A scene that reads one player's controls, placed without an owner.
class Crew extends Scene.Simulation<Crew>()("Crew") {}
const CrewLive = Crew.compose({
  children: () => ({
    course: Scene.child(CourseLive, { props: { laps: 1 } }),
    boats: Scene.each(BoatLive, { keys: [], props: () => ({ lane: 0 }) })
  })
}).logic({})
Shell.compose({
  children: () => ({
    // @ts-expect-error Boat reads Helm, so its placement must name an owner
    crew: Scene.simulate(CrewLive, { driver: Driver.local({ seats: [] }) })
  })
})

// 14. Placing a keyed scene as a single child.
// @ts-expect-error Boat has a key, so it is placed with Scene.each
Scene.child(BoatLive, { props: { lane: 0 } })

// 15. Placing a view for a scene the logic never selects.
Browser.view(PauseLive, h =>
  // @ts-expect-error Pause places a Menu and Settings, never a Title
  h.div.children(h.place(TitleScreen)))

// 16. Declaring simulation state from a view.
Browser.view(RaceLive, h =>
  // @ts-expect-error a view can only mount local scenes
  h.div.children(h.mount(BoatScreen, { key: h.viewers[0]!, props: { lane: 0 } })))

// 17. Mounting a HUD where its boats are not in scope.
const OrphanScreen = Browser.view(Shell.logic({}), h =>
  h.div.children(h.mount(HudScreen, { key: Player.Id.make("0") })))
// @ts-expect-error nothing provides Many<Boat>
Effect.runFork(Browser.run(OrphanScreen, { target: document.body, seats: 1 }))

// 18. A view mutating state.
Browser.view(CountdownLive, (h, model) => {
  // @ts-expect-error the model is readonly
  model.ticks = 0
  return h.output
})

// 19. A view sending a message only the simulation may send.
Browser.view(ProbeLive, h =>
  // @ts-expect-error Secret is not a player message
  h.button.on("click", new Secret()))

// 20. Binding a button to an axis.
Helm.layer([{
  // @ts-expect-error steer is an axis
  steer: Bind.key("KeyA"),
  throttle: null, boost: null, inventory: null
}])

// 21. Rebinding a trigger to an axis at runtime.
Controls.Bindings.use(bindings =>
  // @ts-expect-error boost is a trigger
  bindings.rebind(Player.Seat.make(0), Helm.boost, Bind.keys("KeyA", "KeyD")))

// 22. Polling a trigger instead of reacting to its press.
Watcher.compose({ uses: [Scene.many(Helm)] }).logic({
  // @ts-expect-error boost has no readable value
  step: $ => [...$.read(Helm).values()].some(sample => sample.boost) ? $.model : $.model
})

// 23. Capturing a global shortcut.
// @ts-expect-error screenshot is global
Watcher.compose({ captures: [System.screenshot] })

// 24. Pausing a match this machine does not own.
// @ts-expect-error only the local driver owns its clock
Driver.rollback({ room: "harbor", seats: [], paused: true })

// 25. Holding a trigger in a story.
Effect.gen(function*() {
  const story = yield* Story.open(RaceLive, { seats: [], props: { laps: 1 } })
  // @ts-expect-error a trigger is pressed, not held
  yield* story.hold(Player.Seat.make(0), Helm.boost, true)
})
