// Compile-only consumer. Every expected error must still be diagnosed by tsc.
import { Effect, Schema, type Scope } from "effect"
import { Message, Event, Session, Policy, Scene, Tick } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Boost, Finished, Race } from "../examples/race/race.ts"
import { Ranked, Scores, type Unavailable } from "../examples/race/ranked.ts"

import { ArenaLogic as Arena, RallyLogic as Rally, type Lobby, type Matchmaking, type Party } from "../examples/rally/rally.ts"
import { WebRally } from "../examples/rally/rally-track.ts"
import { Browser, BrowserHost } from "arcadekit/browser"

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
type D = typeof Race.spec
type Rules = Scene.Program<D>
const session = Session.open(Ranked, { runId: "type" })
const story = Story.make(Race, { runId: "type" })
export type Checks = [
  Check<Equal<Effect.Services<typeof session>, Scores | Scope.Scope>>,
  Check<Equal<Effect.Error<Effect.Success<typeof session>["awaitExit"]>, Unavailable | Session.TickFailed>>,
  Check<Equal<Effect.Services<typeof story>, Scope.Scope>>,
  Check<Equal<keyof Scene.Model<D>, "distance" | "charges" | "readyAt" | "finished">>
]

Effect.runPromise(Effect.scoped(session.pipe(Effect.provideService(Scores, { submit: () => Effect.void }))))
// @ts-expect-error required Scores service still missing
Effect.runPromise(Effect.scoped(session))
// @ts-expect-error invalid props
Story.make(Race, { runId: 123 })
// @ts-expect-error missing props
Session.open(Ranked, {})
// @ts-expect-error messages cannot provide outcomes
new Boost({ distance: 999 })
// @ts-expect-error an update cannot emit an unrelated event
export const illegal: Rules["update"]["Boost"] = $ => $.emit({ _tag: "Unknown" })
// @ts-expect-error events belong to the scene
Message.make("Invalid", { events: [Finished] })
// @ts-expect-error outcomes use events
export const badRefusal: Rules["update"]["Boost"] = $ => $.reject({ _tag: "Other" })
// @ts-expect-error omitted update
export const missing: Rules["update"] = {}
// @ts-expect-error no promises in step
export const suspended: Rules["step"] = async $ => $.model
// @ts-expect-error no effects in step
export const io: Rules["step"] = $ => Effect.succeed($.model)
declare const step: Scene.FrameContext<D>
// @ts-expect-error immutable state
step.model.charges = 3
// @ts-expect-error wrong field type
step.evolve({ charges: "3" })
// @ts-expect-error unknown field
step.evolve({ fuel: 88 })
// @ts-expect-error wrong discriminant
step.emit(new Boost())

const empty = Scene.define({ name: "Empty", clock: Tick.fixed(60), model: Schema.Struct({}) })
empty.logic({ init: () => ({}), step: () => ({}) })
// @ts-expect-error even an empty model must reject promises
empty.make({ init: () => ({}), step: async () => ({}) })
// @ts-expect-error even an empty model must reject effects
empty.make({ init: () => ({}), step: () => Effect.void })

class Changed extends Event.make("Changed", { value: Schema.Int }) {}
class Change extends Message.make("Change", { input: { value: Schema.Int } }) {}
// @ts-expect-error event is not in this scene
Policy.on(Race, Changed)
const counter = Scene.define({
  name: "Counter", model: Schema.Struct({ value: Schema.Int }),
  messages: [Change, Boost],
  events: [Changed], clock: Tick.fixed(30)
}).logic({
  init: () => ({ value: 0 }),
  update: {
    Change: ($, { value }) => $.set({ value }).emit(new Changed({ value })),
    Boost: $ => $.model
  }
})
declare const opened: Session.Session<typeof counter.spec>
const ticket = opened.send(new Change({ value: 4 }))
type Receipt = Effect.Success<Effect.Success<typeof ticket>["awaitConfirmed"]>
export type Narrowed = Check<Equal<Receipt["message"], Change>>
// @ts-expect-error input required
new Change()
// @ts-expect-error another scene's message
Story.start(Race, { runId: "one" }).send(new Change({ value: 0 }))

const solo = Session.start(Race, { runId: "type" })
const auto = Session.start(Ranked, { runId: "type" }, { input: Effect.fail("device" as const) })
export type ManagedChecks = [
  Check<Equal<Effect.Services<typeof solo>, Scope.Scope>>,
  Check<Equal<Effect.Services<typeof auto>, Scope.Scope | Scores>>,
  Check<Equal<Effect.Error<Effect.Success<typeof auto>["awaitExit"]>, Unavailable | Session.TickFailed | "device">>
]
// @ts-expect-error required props on direct scenes
Session.open(Race, {})
// @ts-expect-error the managed handle cannot be manually stepped
Effect.map(solo, handle => handle.step())

type Program = Scene.Program<D>
// Any update can emit a declared scene event.
export const finishFromBoost: Program["update"]["Boost"] = $ => $.emit(new Finished({ ticks: 42 }))
// @ts-expect-error Boost is a system message
export const noSender: Program["update"]["Boost"] = $ => $.player
// @ts-expect-error messages are exhaustive
export const missingUpdate: Program["update"] = {}
// @ts-expect-error update cannot suspend
export const asyncUpdate: Program["update"]["Boost"] = async $ => $.model
// @ts-expect-error models require an initializer
counter.spec.model && Scene.define({ name: "Missing", model: Schema.Int }).logic({})

declare const surface: HTMLCanvasElement
const rally = Session.open(Rally, {})
const hosted = BrowserHost.run(WebRally, {}, surface)
const WebRace = Browser.scene(Race).make({ view: (h, model) => h.div(String(model.distance)) })
const local = BrowserHost.run(WebRace, { runId: "type" }, surface)
export type RootServices = [
  Check<Equal<Effect.Services<typeof rally>, Scope.Scope | Party | Lobby | Matchmaking>>,
  Check<Equal<Effect.Services<typeof hosted>, Party | Lobby | Matchmaking>>,
  Check<Equal<Effect.Error<typeof hosted>, BrowserHost.RuntimeError | Browser.ViewportError | BrowserHost.CanvasUnavailable>>,
  Check<Equal<Effect.Services<typeof local>, never>>,
  Check<Equal<Effect.Error<typeof local>, BrowserHost.RuntimeError | Browser.ViewportError | BrowserHost.CanvasUnavailable>>
]
// @ts-expect-error local props and an independent session are mutually exclusive
Scene.child(Arena, { props: { map: "training" }, session: Effect.never })
// @ts-expect-error a hosted child needs a player, confirmed observations and state of the chosen scene
Scene.child(Arena, { session: Session.open(Race, { runId: "wrong" }) })

const training = Scene.child(Arena, { props: { map: "training" } })
// @ts-expect-error Joining requires a session for this exact arena
training.join(Session.open(Race, { runId: "wrong" }))
// @ts-expect-error A child requires the declared map
Scene.child(Arena, { props: { map: "missing" } })

// @ts-expect-error The host supplies the view after the game logic is complete.
Scene.define({ name: "Pure" }).logic({ view: () => 0 })
// @ts-expect-error A raw simulation has no HTML view.
BrowserHost.run(Race, { runId: "wrong" }, surface)

const bound = Scene.define({ name: "Bound", children: () => ({ training }) })
// @ts-expect-error A bound scene owns its declared children without a manual stack.
bound.logic({ initial: training })
// @ts-expect-error Bindings belong to the definition.
bound.logic({ children: () => ({ training }) })
// @ts-expect-error Recovery is derived from the definition.
bound.logic({ restoreChild: {} })
// @ts-expect-error The scene with this resource hook is not a member of Rally.
Rally.pipe(Scene.withPreparation(Scene.resources(Race, () => Effect.void)))
// @ts-expect-error Policies can only observe the root and its own children.
Rally.pipe(Scene.withPolicy(Policy.on(Race, Finished).make(() => Effect.void)))

// @ts-expect-error report gameplay outcomes with events
Scene.define({ name: "Old", rejections: [] })
// @ts-expect-error outcomes are not declared on a player submission
Message.player("Old", { rejects: [] })
