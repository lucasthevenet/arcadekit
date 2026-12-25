/**
 * What the simulation API must refuse. Every case is a compile error, so `pnpm run typecheck` is the test: an
 * `@ts-expect-error` over a line that starts compiling fails the build.
 */
import { Effect, Schema, type Scope } from "effect"
import { Input, Message, Player, Policy, Scene, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Quat, Scalar, Vec2, Vec3 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import {
  App, AppView, Boat, BoatLogic, BoatView, Course, CourseView, Finish, HudLogic, HudView, LapCompleted, MenuView, RaceLogic,
  RaceView, Sail, Scoreboard, ScoreboardLogic, SettingsLogic, SettingsView, System, TitleLogic
} from "./fixtures/harbor/index.ts"
import { CourseLogic } from "./fixtures/harbor/course.ts"

const player = Player.Id.make("0")
const Probe = Scene.simulation({ name: "Probe" })
const Nested = Scene.simulation({ name: "Nested", shares: () => 0 })

export class ToTitle extends Message.make("ToTitle") {}

const Panel = Scene.local({ name: "Panel" })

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

// 6. Hearing or telling what no contract lists.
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
// @ts-expect-error Probe does not list LapCompleted in `emits`.
Probe.logic({ step: $ => $.emit(new LapCompleted({ lap: 1 })) })

// 7. The tiers. A simulation starts no effects and belongs to no seat.
// @ts-expect-error A simulation starts no effects. Every peer re-runs it, so it can only be told a result.
Probe.logic({ step: $ => $.run() })
// @ts-expect-error Only a local scene is opened by a seat, so only a local scene can be shared.
Probe.logic({ owner: "shared" })
Effect.map(Story.simulate(CourseLogic, { props: { laps: 1 } }), story =>
  // @ts-expect-error A player gives input, never a message, so there is no way to submit one for them.
  story.submit(player, Course, new Finish({ player })))

// 9. Input.
// @ts-expect-error A button source cannot drive an axis.
Input.bind(Sail.Steer, Input.key("KeyB"))
// @ts-expect-error Nor can an axis source be a button's default.
Input.button([Input.keys("KeyA", "KeyD")])
Scene.simulation({ name: "Pilot", input: Sail }).logic({
  // @ts-expect-error An axis has no press.
  on: { Steer: $ => $ }
})
Scene.simulation({ name: "Pilot", input: Sail }).logic({
  // @ts-expect-error Horn is not an input of this scene.
  step: $ => ($.input.Horn, $)
})
const Bids = Input.actions("Bids", { Raise: Input.choice({ by: Schema.Int }) })
Scene.simulation({ name: "Pilot", input: { ...Sail, ...Bids } }).logic({
  step: $ => {
    for (const { slot, player, input } of $.seats) {
      void ([slot, player, input.Steer, input.Boost] satisfies [number, Player.Id, number, boolean])
      // @ts-expect-error Horn is not an input of this scene for one member either.
      void input.Horn
      // @ts-expect-error A choice is handled in `on`, not read.
      void input.Raise
    }
    return $
  }
})
// @ts-expect-error Nothing can hold back a global action.
Scene.simulation({ name: "Jail", captures: [System.Pause] })
// @ts-expect-error Nor a group that contains one.
Scene.simulation({ name: "Jail", captures: [Sail, System] })
Scene.simulation({ name: "Modal", captures: "all" })
Input.map(Sail, ({ Steer, Boost }) => ({ Steer: Boost ? 0 : -Steer }))
// @ts-expect-error A press belongs to the device that made it, so a mapping reads a button and never sets one.
Input.map(Sail, () => ({ Boost: true }))

// 10. Handlers.
class Tilt extends Message.make("Tilt", { by: Schema.Int }) {}
class Tilted extends Message.make("Tilted", {}) {}
const Table = Scene.simulation({
  name: "Table", model: Schema.Struct({ angle: Schema.Int }), accepts: [Tilt], emits: [Tilted]
})
// @ts-expect-error Tilt has no handler.
Table.logic({ init: () => ({ angle: 0 }) })
// @ts-expect-error Table does not accept Spin.
Table.logic({ init: () => ({ angle: 0 }), on: { Tilt: $ => $, Spin: () => ({ angle: 1 }) } })
// @ts-expect-error A button and a message of one scene cannot both be Tilt.
Scene.simulation({ name: "Pilot", input: Input.actions("Pilot", { Tilt: Input.button() }), accepts: [Tilt] })
Scene.simulation({ name: "Pilot", input: Input.actions("Pilot", { Boat: Input.button() }) }).logic({
  uses: [Boat],
  // @ts-expect-error Boat is a button here and a scene in `uses`, so `on` could mean either.
  on: { Boat: $ => $ }
})
// @ts-expect-error A model needs init.
Table.logic({ on: { Tilt: $ => $ } })
// @ts-expect-error The model has the wrong type.
Table.logic({ init: () => ({ angle: "0" }), on: { Tilt: $ => $ } })
// @ts-expect-error A rule answers in the same tick, so it cannot be async.
Table.logic({ init: () => ({ angle: 0 }), on: { Tilt: async $ => $ } })
// @ts-expect-error Nor can it return an Effect.
Table.logic({ init: () => ({ angle: 0 }), on: { Tilt: $ => $ }, step: () => Effect.void })
// @ts-expect-error A model is replaced, never changed in place.
Table.logic({ init: () => ({ angle: 0 }), on: { Tilt: $ => ($.model.angle = 3, $) } })
// @ts-expect-error A transition keeps the types of the model.
Table.logic({ init: () => ({ angle: 0 }), on: { Tilt: $ => $.evolve({ angle: "3" }) } })
// @ts-expect-error And its fields.
Table.logic({ init: () => ({ angle: 0 }), on: { Tilt: $ => $.evolve({ fuel: 88 }) } })
// @ts-expect-error The message says how far.
new Tilt()
// @ts-expect-error A policy can only watch a message its scene emits.
Policy.onConfirmed(Table, LapCompleted)

// 11. The two tiers. A local scene may see the simulation; the simulation may never see a local scene.
Panel.logic({ children: () => ({ race: Session.local(RaceLogic, { key: 1, props: { laps: 3 }, seats: 2 }) }) })
Panel.logic({ step: $ => $.run(Effect.void) })
Scene.local({ name: "Modal", captures: "all" })
// @ts-expect-error A simulation cannot depend on a local scene.
Probe.logic({ uses: [App] })
// @ts-expect-error Nor select one as a child.
Probe.logic({ children: () => ({ settings: Scene.child(SettingsLogic) }) })
// @ts-expect-error A local scene cannot select a simulation scene as a child: a session is how it holds one.
Panel.logic({ children: () => ({ race: Scene.child(RaceLogic, { key: 1, props: { laps: 3 } }) }) })
// @ts-expect-error A local scene cannot message a simulation scene it does not host.
Panel.logic({ uses: [Course], step: $ => $.send(Course, new Finish({ player })) })
// @ts-expect-error A timer carries a message, not an Effect.
Panel.logic({ step: $ => $.after("tick", 1, Effect.void) })
// A local scene reads what a session has confirmed, and what the player sees of it by name.
Panel.logic({ uses: [Course, Boat], step: $ => ($.predicted.get(Course)?.laps, $.predicted.all(Boat).size, $) })
// @ts-expect-error A panel reads no boats, whichever state it asks for.
Panel.logic({ uses: [Scene.optional(Course)], step: $ => ($.predicted.all(Boat), $) })
// @ts-expect-error A scene may be confirmed and no longer predicted.
Panel.logic({ uses: [Course], step: $ => ($.predicted.get(Course).laps, $) })
// @ts-expect-error Nothing of this machine alone is predicted.
Panel.logic({ uses: [App], step: $ => ($.predicted.get(App), $) })
// @ts-expect-error Every machine runs a simulation again, so it cannot ask which of its ticks were predicted.
Probe.logic({ uses: [Course], step: $ => ($.predicted.get(Course), $) })
// @ts-expect-error A scene keyed by a player belongs to that player, so nothing can share it.
Scene.local({ name: "Mine", key: Player.Id }).logic({ owner: "shared" })

// 12. Views. A view adds local children and sends messages; it never changes a model.
Browser.scene(TitleLogic).make({
  // @ts-expect-error Countdown is not a slot of Title.
  view: h => h.children.countdown(MenuView)
})
Browser.scene(TitleLogic).make({
  // @ts-expect-error A slot is drawn with the view of the logic it selected.
  view: h => h.children.menu(SettingsView)
})
Browser.scene(TitleLogic).make({
  // @ts-expect-error Logic already selects Settings, so the view draws it with h.children.
  view: h => h.place(SettingsView)
})
Browser.scene(RaceView.logic).make({
  // @ts-expect-error Hud is keyed, so a placement needs its key.
  view: h => h.place(HudView)
})
Browser.scene(HudLogic).make({
  // @ts-expect-error A model is read-only in a view.
  view: (h, model) => (model.banner = 100, h.aside())
})
Browser.scene(HudLogic).make({
  // @ts-expect-error A view of a local scene sends its own messages, not another scene's.
  view: h => h.button.on("click", new Finish({ player })).children("Boost")
})
// A view may read what its logic does not, and since nothing promises that scene is mounted, the read may be missing.
const Eye = Scene.local({ name: "Eye", shares: () => ({ overhead: true }) })
Browser.scene(CourseView.logic).make({
  uses: [Eye],
  view: h => h.aside(h.get(Eye)?.overhead ? "Above" : "Behind")
})
Browser.scene(CourseView.logic).make({
  uses: [Eye],
  // @ts-expect-error Eye may be absent.
  view: h => h.aside(h.get(Eye).overhead ? "Above" : "Behind")
})
Browser.scene(CourseView.logic).make({
  // @ts-expect-error The view did not say it reads Eye.
  view: h => h.aside(h.get(Eye)?.overhead ? "Above" : "Behind")
})
Canvas.scene(CourseView.logic).make({
  uses: [Eye],
  // @ts-expect-error Eye may be absent for a renderer view too.
  view: h => h.rect("sky", { x: h.get(Eye).overhead ? 0 : 1, y: 0, width: 1, height: 1, fill: "teal" })
})
// The view of a simulation draws what is predicted, and may draw what is confirmed beside it.
Browser.scene(CourseView.logic).make({ view: h => h.p(String(h.confirmed.model?.finished.length ?? 0)) })
Browser.scene(BoatLogic).make({ view: h => h.p(String(h.confirmed.get(Course)?.laps)) })
// @ts-expect-error The player may see a course that nobody has confirmed yet.
Browser.scene(CourseView.logic).make({ view: h => h.p(String(h.confirmed.model.finished.length)) })
// @ts-expect-error What it draws by itself is the prediction, so it has no second name for it.
Browser.scene(BoatLogic).make({ view: h => h.p(String(h.predicted.get(Course)?.laps)) })
// @ts-expect-error A local scene is never predicted, so its model is the confirmed one.
Browser.scene(HudLogic).make({ view: h => h.p(String(h.confirmed.model)) })

// A renderer view blends its own model, and every scene it reads by naming it as `get` does.
const Lane = Scene.simulation({ name: "Lane", model: Schema.Struct({ x: Schema.Finite }), shares: ({ model }) => model })
const Car = Scene.simulation({
  name: "Car", key: Player.Id, model: Schema.Struct({ x: Schema.Finite }), shares: ({ model }) => ({ at: model.x })
})
const LaneLogic = Lane.logic({ uses: [Course, Car], init: () => ({ x: 0 }) })
const Booth = Scene.local({ name: "Booth", model: Schema.Struct({ pan: Schema.Finite }) })
const BoothLogic = Booth.logic({
  uses: [Scene.optional(Lane), Scene.optional(Car), Scene.optional(Eye)], init: () => ({ pan: 0 })
})
Canvas.scene(LaneLogic).make({
  view: h => {
    const sure: number[] = [h.lerp(m => m.x), h.lerp(Course, c => c.laps)]
    const maybe: (number | undefined)[] = [
      h.lerp(Car, player, c => c.at), h.confirmed.lerp(m => m.x), h.confirmed.lerp(Course, c => c.laps),
      h.confirmed.lerp(Car, player, c => c.at)
    ]
    return void [sure, maybe], null
  }
})
Canvas.scene(BoothLogic).make({
  view: h => {
    const own: number = h.lerp(m => m.pan)
    const maybe: (number | undefined)[] = [
      h.lerp(Lane, l => l.x), h.lerp(Car, player, c => c.at),
      h.predicted.lerp(Lane, l => l.x), h.predicted.lerp(Car, player, c => c.at)
    ]
    return void [own, maybe], null
  }
})
// @ts-expect-error The session may not be there, so there may be nothing to blend.
Canvas.scene(BoothLogic).make({ view: h => (h.lerp(Lane, l => l.x).toFixed(), null) })
// @ts-expect-error Nothing may be confirmed yet.
Canvas.scene(LaneLogic).make({ view: h => (h.confirmed.lerp(m => m.x).toFixed(), null) })
// @ts-expect-error Which car?
Canvas.scene(BoothLogic).make({ view: h => (h.lerp(Car, c => c.at), null) })
// @ts-expect-error A lane is no collection, so it has no key.
Canvas.scene(BoothLogic).make({ view: h => (h.lerp(Lane, player, l => l.x), null) })
// @ts-expect-error The model of a car has an x, and what it shares has none.
Canvas.scene(BoothLogic).make({ view: h => (h.lerp(Car, player, c => c.x), null) })
// @ts-expect-error The view did not say it reads Course.
Canvas.scene(BoothLogic).make({ view: h => (h.lerp(Course, c => c.laps), null) })
// @ts-expect-error A local scene is never predicted.
Canvas.scene(BoothLogic).make({ view: h => (h.predicted.lerp(Eye, e => Number(e.overhead)), null) })
// @ts-expect-error An HTML view is drawn once per commit, so it has nothing to blend.
Browser.scene(BoothLogic).make({ view: h => h.p(String(h.lerp(m => m.pan))) })

// `between` reads as `lerp` does, and its type is what the function that blends returns.
Canvas.scene(LaneLogic).make({
  view: h => {
    const sure: string[] = [
      h.between(m => m, (was, now, alpha) => (now.x - was.x + alpha).toFixed()),
      h.between(Course, c => c.laps, (was, now) => `${was}/${now}`)
    ]
    const maybe: (Vec3.Vec3 | undefined)[] = [
      h.between(Car, player, c => Vec3.make(c.at, 0, 0), Vec3.lerp),
      h.confirmed.between(m => Vec3.make(m.x, 0, 0), Vec3.lerp),
      h.confirmed.between(Course, c => Vec3.make(c.laps, 0, 0), Vec3.lerp),
      h.confirmed.between(Car, player, c => Vec3.make(c.at, 0, 0), Vec3.lerp)
    ]
    return void [sure, maybe], null
  }
})
Canvas.scene(BoothLogic).make({
  view: h => {
    const own: number = h.between(m => m.pan, Scalar.lerpAngle)
    const maybe: (number | undefined)[] = [
      h.between(Lane, l => l.x, Scalar.lerpAngle), h.between(Car, player, c => c.at, Scalar.lerpAngle),
      h.predicted.between(Lane, l => l.x, Scalar.lerpAngle),
      h.predicted.between(Car, player, c => c.at, Scalar.lerpAngle)
    ]
    return void [own, maybe], null
  }
})
const Note = Scene.local({
  name: "Note", model: Schema.Struct({ at: Schema.optionalKey(Vec2.schema) }), shares: ({ model }) => model.at
})
const Wall = Scene.local({ name: "Wall" }).logic({ uses: [Note] })
// @ts-expect-error The note is there, and may share that it has no place.
Canvas.scene(Wall).make({ view: h => (h.between(Note, at => at?.x ?? 0, Scalar.lerp).toFixed(), null) })
// @ts-expect-error The note is there, and may share that it has no place.
Canvas.scene(Wall).make({ view: h => (h.lerp(Note, at => at?.x ?? 0).toFixed(), null) })
// @ts-expect-error A rotation is blended from rotations, and this reads a number.
Canvas.scene(BoothLogic).make({ view: h => (h.between(m => m.pan, Quat.slerp), null) })
// @ts-expect-error The session may not be there, so there may be nothing to blend.
Canvas.scene(BoothLogic).make({ view: h => (h.between(Lane, l => l.x, Scalar.lerp).toFixed(), null) })
// @ts-expect-error That member may not be there.
Canvas.scene(LaneLogic).make({ view: h => (h.between(Car, player, c => c.at, Scalar.lerp).toFixed(), null) })
// @ts-expect-error Nothing may be confirmed yet.
Canvas.scene(LaneLogic).make({ view: h => (h.confirmed.between(m => m.x, Scalar.lerp).toFixed(), null) })
// @ts-expect-error The session may not predict it.
Canvas.scene(BoothLogic).make({ view: h => (h.predicted.between(Lane, l => l.x, Scalar.lerp).toFixed(), null) })
// @ts-expect-error Which car?
Canvas.scene(BoothLogic).make({ view: h => (h.between(Car, c => c.at, Scalar.lerp), null) })
// @ts-expect-error A local scene is never predicted.
Canvas.scene(BoothLogic).make({ view: h => (h.predicted.between(Eye, e => e.overhead, was => was), null) })
// @ts-expect-error An HTML view is drawn once per commit, so it has nothing to blend.
Browser.scene(BoothLogic).make({ view: h => h.p(String(h.between(m => m.pan, Scalar.lerp))) })
// @ts-expect-error A view of a simulation scene cannot be a tree's root.
Story.run(CourseView)
Story.run(AppView)

// A collection has many members, so a view names one by its key or draws them all with `each`.
Browser.scene(RaceLogic).make({ view: h => h.div(...h.children.boats.each(BoatView)) })
Browser.scene(RaceLogic).make({ view: h => h.div(h.children.boats(BoatView, { key: player })) })
// @ts-expect-error Which boat?
Browser.scene(RaceLogic).make({ view: h => h.div(h.children.boats(BoatView)) })
// @ts-expect-error A child that is not a collection has no `each`.
Browser.scene(RaceLogic).make({ view: h => h.div(...h.children.course.each(CourseView)) })

// 13. A scene that only selects children requires nothing, so it runs without a cast.
const Plain = Scene.simulation({ name: "Plain", model: Schema.Struct({ n: Schema.Int }) })
const PlainLogic = Plain.logic({ init: () => ({ n: 0 }) })
const Holder = Scene.simulation({ name: "Holder" })
Story.simulate(Holder.logic({ children: () => ({ plain: Scene.child(PlainLogic) }) }))
const Frame = Scene.local({ name: "Frame" })
const FrameView = Browser.scene(Frame.logic({ children: () => ({ plain: Session.local(PlainLogic) }) })).make({
  view: h => h.div.children("frame")
})
void (Story.run(FrameView) satisfies Effect.Effect<unknown, never, Scope.Scope>)

// 14. A session is never certain: its room may not have answered, or its checkpoint may be refused.
const Tally = Scene.simulation({ name: "Tally", model: Schema.Struct({ n: Schema.Int }), shares: ({ model }) => model })
const TallyLogic = Tally.logic({ init: () => ({ n: 0 }) })
const Watcher = Scene.local({ name: "Watcher", model: Schema.Struct({ n: Schema.Int }) })
const Sure = Browser.scene(Watcher.logic({
  uses: [Tally], init: () => ({ n: 0 }), children: () => ({ tally: Session.local(TallyLogic) }),
  step: $ => $.evolve({ n: $.get(Tally).n })
})).make({ view: h => h.div.children("watching") })
// @ts-expect-error Watcher counts on a session that may not be there.
void (Story.run(Sure) satisfies Effect.Effect<unknown, never, Scope.Scope>)
const Unsure = Browser.scene(Watcher.logic({
  uses: [Scene.optional(Tally)], init: () => ({ n: 0 }), children: () => ({ tally: Session.local(TallyLogic) }),
  step: $ => $.evolve({ n: $.get(Tally)?.n ?? 0 })
})).make({ view: h => h.div.children("watching") })
void (Story.run(Unsure) satisfies Effect.Effect<unknown, never, Scope.Scope>)
