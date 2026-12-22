/**
 * What the simulation API must refuse. Every case is a compile error, so `pnpm run typecheck` is the test: an
 * `@ts-expect-error` over a line that starts compiling fails the build.
 *
 * Cases that need the local tier, views or recordings arrive with those phases.
 */
import { Schema } from "effect"
import { Actions, Event, Message, Player, Scene } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Boat, BoatLogic, Course, Finish, LapCompleted, Sail, Scoreboard, ScoreboardLogic, System } from
  "../examples/harbor/index.ts"
import { CourseLogic } from "../examples/harbor/course.ts"

const player = Player.Id.make("0")
const Probe = Scene.simulation({ name: "Probe" })
const Nested = Scene.simulation({ name: "Nested", shares: () => 0 })

export class ToTitle extends Message.make("ToTitle", {}) {}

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

// 3. Reading a scene nobody provides above.
// @ts-expect-error A boat alone has no Course and no fleet to read.
Story.simulate(BoatLogic, { key: player, props: { lane: 0 } })
// @ts-expect-error The stub is for the wrong scene.
Story.scene(BoatLogic, { key: player, props: { lane: 0 }, stubs: [Story.stub(Probe, undefined as never)] })
// @ts-expect-error A scene never provides itself to itself: the outer Nested would have none to read.
Story.simulate(Nested.logic({ uses: [Nested], step: $ => ($.get(Nested), $) }))

// 4. A conditional child does not satisfy a mandatory dependency.
const Conditional = Probe.logic({
  children: ({ props }) => ({
    course: Object.keys(props).length > 0 && Scene.child(CourseLogic, { props: { laps: 1 } }),
    scoreboard: Scene.child(ScoreboardLogic),
    boats: [player].map(key => Scene.child(BoatLogic, { key, props: { lane: 0 } }))
  })
})
// @ts-expect-error Course may be absent.
Story.simulate(Conditional)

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

// 7. The tiers. A simulation starts no effects and belongs to no seat.
// @ts-expect-error A simulation starts no effects. Every peer re-runs it, so it can only be told a result.
Probe.logic({ step: $ => $.run() })
// @ts-expect-error Only a local scene is opened by a seat, so only a local scene can be shared.
Probe.logic({ owner: "shared" })
// @ts-expect-error Finish is not a player message, so no client may submit it.
Story.simulate(CourseLogic, { props: { laps: 1 } }).submit(player, Course, new Finish({ player }))

// 9. Input.
// @ts-expect-error A button source cannot drive an axis.
Actions.bind(Sail.steer, Actions.key("KeyB"))
// @ts-expect-error Nor can an axis source be a button's default.
Actions.button([Actions.keys("KeyA", "KeyD")])
Scene.simulation({ name: "Pilot", input: Sail }).logic({
  // @ts-expect-error An axis has no press.
  press: { steer: $ => $ }
})
Scene.simulation({ name: "Pilot", input: Sail }).logic({
  // @ts-expect-error Horn is not an input of this scene.
  step: $ => ($.input.horn, $)
})
// @ts-expect-error Nothing can hold back a global action.
Scene.simulation({ name: "Jail", captures: [System.pause] })
// @ts-expect-error Nor a group that contains one.
Scene.simulation({ name: "Jail", captures: [Sail, System] })
Scene.simulation({ name: "Modal", captures: "all" })

// 10. Handlers.
class Tilt extends Message.make("Tilt", { input: { by: Schema.Int } }) {}
class Tilted extends Event.make("Tilted", {}) {}
const Table = Scene.simulation({
  name: "Table", model: Schema.Struct({ angle: Schema.Int }), messages: [Tilt], events: [Tilted]
})
// @ts-expect-error Tilt has no handler.
Table.logic({ init: () => ({ angle: 0 }) })
// @ts-expect-error Table has no Spin message.
Table.logic({ init: () => ({ angle: 0 }), update: { Tilt: $ => $, Spin: () => ({ angle: 1 }) } })
// @ts-expect-error A model needs init.
Table.logic({ update: { Tilt: $ => $ } })
// @ts-expect-error The model has the wrong type.
Table.logic({ init: () => ({ angle: "0" }), update: { Tilt: $ => $ } })
