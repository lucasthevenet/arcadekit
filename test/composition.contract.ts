import { Effect, type Scope } from "effect"
import { Simulation, Session, Policy, Route, Scene } from "arcadekit"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { RelayScreen } from "../examples/relay-canvas.ts"
import { Boost, Finished, Race } from "../examples/race.ts"
import { Lobby, Pause, Relay, Results, RunRequested, Start } from "../examples/relay.ts"
import { Scores, type Unavailable } from "../examples/ranked.ts"
import { Rink } from "../examples/rink.ts"

const prepare = Scene.prepare(Race, state => state.props.runId
  ? Effect.void : Effect.fail("no run" as const))
const submit = Policy.on(Race, Finished).make(({ event, props }) => Effect.gen(function*() {
  const scores = yield* Scores
  yield* scores.submit({ runId: props.runId, ticks: event.ticks, key: props.runId })
}))
const program = Relay.pipe(Simulation.withPolicy(submit), Simulation.withPreparation(prepare))
const opening = Session.open(program, {})
const restoring = Session.restore(program, "json")
type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
export type Checks = [
  Check<Equal<Effect.Services<typeof opening>, Scope.Scope | Scores>>,
  Check<Equal<Effect.Error<typeof opening>, "no run">>,
  Check<Equal<Effect.Services<typeof restoring>, Scope.Scope | Scores>>,
  Check<Equal<Effect.Error<typeof restoring>, Session.InvalidCheckpoint | "no run">>,
  Check<Equal<Effect.Success<typeof restoring>, Effect.Success<typeof opening>>>,
  Check<Equal<Effect.Error<Effect.Success<typeof opening>["awaitExit"]>, Simulation.TickFailed | Unavailable>>
]

declare const match: Effect.Success<typeof opening>
// @ts-expect-error restored games retain the original seed
Session.restore(program, "json", { seed: 5 })
// @ts-expect-error checkpoints must be serialized
Session.restore(program, { runId: "wrong" })
match.transition(Scene.replace(Race, { runId: "1" }))
match.transition(Scene.pop())
match.send(Race, new Boost())
match.read(({ current: active }) => {
  if (active.name === "Race") return active.state.model.charges
  if (active.name === "Results") return active.state.props.ticks
  // @ts-expect-error a menu has no race state
  return active.state.model.distance
})
// @ts-expect-error the action must belong to the selected scene
match.send(Lobby, new Boost())
// @ts-expect-error the scene must belong to this game
match.send(Rink, new Start({ runId: "other" }))
// @ts-expect-error target props are checked by the scene builder
Scene.replace(Race, { runId: 4 })
// @ts-expect-error required props
Scene.push(Results, { runId: "3" })
// @ts-expect-error unregistered destination
match.transition(Scene.push(Rink, {}))
// @ts-expect-error unregistered initial scene
Simulation.make({ name: "oops", scenes: [Race], initial: Pause })
// @ts-expect-error wrong initial props
Session.open(Relay, { runId: "race" })
// @ts-expect-error cannot route another scene's event
Route.on(Lobby, Finished, () => Scene.pop())
// @ts-expect-error only synchronous plans
Route.on(Lobby, RunRequested, async () => Scene.pop())
// @ts-expect-error invalid route destination
Simulation.make({ name: "oops", scenes: [Lobby], initial: Lobby, routes: [Route.on(Lobby, RunRequested, () => Scene.replace(Race, { runId: "a" }))] })
// @ts-expect-error invalid route source
Simulation.make({ name: "oops", scenes: [Race], initial: Race, routes: [Route.on(Lobby, RunRequested, () => Scene.pop())] })
// @ts-expect-error policy belongs to a scene outside this game
Simulation.make({ name: "lobby", scenes: [Lobby], initial: Lobby }).pipe(Simulation.withPolicy(submit))
// @ts-expect-error preparation belongs to a scene outside this game
Relay.pipe(Simulation.withPreparation(Scene.prepare(Rink, Effect.void)))
// @ts-expect-error missing services
Effect.runPromise(Effect.scoped(opening))

declare const canvas: HTMLCanvasElement
const screen = Canvas.game(program).make({
  size: [480, 160], views: RelayScreen.views
})
const mounted = BrowserHost.mountEffect(screen, {}, canvas)
const resumed = BrowserHost.restore(screen, "json", canvas)
export type BrowserChecks = [
  Check<Equal<Effect.Services<typeof resumed>, Scores | Scope.Scope>>,
  Check<Equal<Effect.Success<typeof resumed>, Effect.Success<typeof mounted>>>,
  Check<Equal<Effect.Error<typeof resumed>, Session.InvalidCheckpoint | BrowserHost.CanvasUnavailable | "no run">>,
  Check<Equal<Effect.Services<typeof mounted>, Scores | Scope.Scope>>,
  Check<Equal<Effect.Error<typeof mounted>, BrowserHost.CanvasUnavailable | "no run">>
]
// @ts-expect-error one required view is missing
Canvas.game(Relay).make({ size: [10, 10], views: { Lobby: RelayScreen.views.Lobby } })
// @ts-expect-error no steer field in the race
match.step({ Race: { steer: 1 } })
// @ts-expect-error the lobby takes no props
BrowserHost.mountEffect(RelayScreen, { runId: "bad" }, canvas)
// @ts-expect-error the host owns the tick driver
Effect.map(mounted, handle => handle.step())
// @ts-expect-error restoring on a canvas still gives the host exclusive control over ticks
Effect.map(resumed, handle => handle.step())

const rinkGame = Simulation.make({ name: "Rinks", initial: Rink, scenes: [Rink, Race] })
const rink = Session.open(rinkGame, {})
Effect.map(rink, handle => handle.step({ Rink: { steer: 0.8 } }))
// @ts-expect-error input must match the selected scene's layout
Effect.map(rink, handle => handle.step({ Rink: { steer: false } }))
