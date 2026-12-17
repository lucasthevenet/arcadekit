import { Effect, type Scope } from "effect"
import { Simulation, Session, Policy, Scene } from "arcadekit"
import { BrowserHost } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Boost, Finished, Race } from "../examples/race.ts"
import { Lobby, Pause, Relay } from "../examples/relay.ts"
import { Scores } from "../examples/ranked.ts"
import { Rink } from "../examples/rink.ts"

declare const tape: Replay.Recording
declare const screen: BrowserHost.MatchHandle<typeof Relay.definition.scenes[number], never, never>
const recording = Replay.record(screen)
const game = Simulation.fromScene(Race).pipe(Simulation.withPolicy(Policy.on(Race, Finished).make(() => Effect.asVoid(Scores))))
const result = Replay.verify(game, tape)
const branch = Replay.branch(game, tape, 3)
const point = Replay.seek(Relay, tape, 0)
type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
export type Checks = [
  Check<Equal<Effect.Services<typeof recording>, Scope.Scope>>,
  Check<Equal<Effect.Error<typeof result>, Replay.Error>>,
  Check<Equal<Effect.Services<typeof result>, never>>,
  Check<Equal<Effect.Services<typeof branch>, Scope.Scope>>,
  Check<Equal<Effect.Success<typeof branch>, Session.Session<typeof Race.spec>>>,
  Check<Equal<Effect.Success<typeof result>["state"], Scene.State<typeof Race.spec>>>
]
Effect.map(point, ({ state }) => {
  if (state.current.name === "Race") return state.current.state.model.distance
  // @ts-expect-error only a race has distance
  return state.current.state.model.distance
})
Effect.map(Replay.branch(Relay, tape, 1), match => {
  match.transition(Scene.push(Pause, {}))
  // @ts-expect-error branches retain the registered scenes
  match.transition(Scene.push(Rink, {}))
  // @ts-expect-error the lobby cannot accept race actions
  match.send(Lobby, new Boost())
})
// @ts-expect-error branch services do not include a live policy worker's dependencies but still require a scope
Effect.runPromise(branch)
// @ts-expect-error read-only inspection cannot send actions
Effect.map(result, value => value.send(new Boost()))
// @ts-expect-error live handles are required to monitor committed ticks
Replay.record(game)
// @ts-expect-error only scenes declaring prepared data can accept branch fixtures
Replay.branch(Relay, tape, 0, { prepare: { Lobby: () => ({}) } })
