// Compile-only consumer. Every expected error must still be diagnosed by tsc.
import { Effect, Schema, type Scope } from "effect"
import { Action, Event, Simulation, Session, Policy, Scene, Tick } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Boost, Finished, Race } from "../examples/race.ts"
import { Ranked, Scores, type Unavailable } from "../examples/ranked.ts"

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
type D = typeof Race.spec
type Rules = Scene.Rules<D>
const session = Session.open(Ranked, { runId: "type" })
const story = Story.make(Race, { runId: "type" })
export type Checks = [
  Check<Equal<Effect.Services<typeof session>, Scores | Scope.Scope>>,
  Check<Equal<Effect.Error<Effect.Success<typeof session>["awaitExit"]>, Unavailable | Simulation.TickFailed>>,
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
// @ts-expect-error actions cannot provide outcomes
new Boost({ distance: 999 })
// @ts-expect-error a decision cannot emit an unrelated event
export const illegal: Rules["decide"]["Boost"] = () => [new Finished({ ticks: 1 })]
// @ts-expect-error undeclared rejection
export const badRefusal: Rules["decide"]["Boost"] = () => ({ _tag: "Other" })
// @ts-expect-error omitted decision
export const missing: Rules["decide"] = {}
// @ts-expect-error omitted event
export const missingFold: Rules["evolve"] = { Boosted: m => m }
// @ts-expect-error no promises in step
export const suspended: Rules["step"] = async $ => $.model
// @ts-expect-error no effects in step
export const io: Rules["step"] = $ => Effect.succeed($.model)
declare const step: Scene.Step<D>
// @ts-expect-error immutable state
step.model.charges = 3
// @ts-expect-error wrong field type
step.evolve({ charges: "3" })
// @ts-expect-error unknown field
step.evolve({ fuel: 88 })
// @ts-expect-error wrong discriminant
step.record(new Boost())

const empty = Scene.define({ name: "Empty", clock: Tick.fixed(60), model: Schema.Struct({}) })
empty.logic({ init: () => ({}), step: () => ({}) })
// @ts-expect-error even an empty model must reject promises
empty.logic({ init: () => ({}), step: async () => ({}) })
// @ts-expect-error even an empty model must reject effects
empty.logic({ init: () => ({}), step: () => Effect.void })

class Changed extends Event.make("Changed", { value: Schema.Int }) {}
class Change extends Action.make("Change", { input: { value: Schema.Int }, events: [Changed] }) {}
// @ts-expect-error event is not in this scene
Policy.on(Race, Changed)
const counter = Scene.define({
  name: "Counter", model: Schema.Struct({ value: Schema.Int }),
  actions: [Change, Boost], clock: Tick.fixed(30)
}).logic({
  init: () => ({ value: 0 }),
  decide: { Change: (_, a) => [new Changed({ value: a.value })], Boost: () => [] },
  evolve: { Changed: (_, event) => ({ value: event.value }), Boosted: model => model }
})
declare const opened: Session.Session<typeof counter.spec>
const ticket = opened.send(new Change({ value: 4 }))
type Receipt = Effect.Success<Effect.Success<typeof ticket>["awaitConfirmed"]>
export type Narrowed = Check<Equal<Extract<Receipt, { _tag: "Accepted" }>["events"][number], Changed>>
// @ts-expect-error input required
new Change()
// @ts-expect-error another scene's action
Story.start(Race, { runId: "one" }).send(new Change({ value: 0 }))

const solo = Session.start(Race, { runId: "type" })
const auto = Session.start(Ranked, { runId: "type" }, { input: Effect.fail("device" as const) })
export type ManagedChecks = [
  Check<Equal<Effect.Services<typeof solo>, Scope.Scope>>,
  Check<Equal<Effect.Services<typeof auto>, Scope.Scope | Scores>>,
  Check<Equal<Effect.Error<Effect.Success<typeof auto>["awaitExit"]>, Unavailable | Simulation.TickFailed | "device">>
]
// @ts-expect-error required props on direct scenes
Session.open(Race, {})
// @ts-expect-error the managed handle cannot be manually stepped
Effect.map(solo, handle => handle.step())

type Program = Scene.Program<D>
// @ts-expect-error Boost cannot report a finish directly
export const wrongOutput: Program["update"]["Boost"] = $ => $.emit(new Finished({ ticks: 42 }))
// @ts-expect-error Boost is a system action
export const noSender: Program["update"]["Boost"] = $ => $.player
// @ts-expect-error actions are exhaustive
export const missingUpdate: Program["update"] = {}
// @ts-expect-error update cannot suspend
export const asyncUpdate: Program["update"]["Boost"] = async $ => $.model
// @ts-expect-error models require an initializer
counter.spec.model && Scene.define({ name: "Missing", model: Schema.Int }).make({})
