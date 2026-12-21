import { Context, Effect, Ref, Schema } from "effect"
import { Rpc } from "effect/rpc"
import { Input, Player as Id } from "arcadekit"
import * as Player from "../src/Player.ts"
import * as Scene from "../src/Scene.ts"
import * as State from "../src/State.ts"

// The 64-player relay from examples/players/arena.ts, written in the shape of an Effect Cluster entity.

export class Resting extends Schema.TaggedError<Resting>()("Resting", { ticks: Schema.Int }) {}
export class NoRunner extends Schema.TaggedError<NoRunner>()("NoRunner", {}) {}
const Lap = Schema.Struct({ slot: Schema.Int, member: Id.Id })
const Runner = Schema.Struct({ owner: Id.Id, distance: Schema.Finite, cooldown: Schema.Int })
const Standings = Schema.Struct({ laps: Schema.Int, runners: Schema.Array(Runner) })

// 1. The protocol. Every request declares its answer and the ways it can be refused.
export const Sprint = Rpc.make("Sprint", {
  success: Schema.Finite, error: Schema.Union([Resting, NoRunner])
}).middleware(Player.Authenticated)
export const Laps = Rpc.make("Laps", { success: Lap, stream: true })
export const GetStandings = Rpc.make("GetStandings", { success: Standings })

// 2. The definition. It has a name and a protocol. The model, props and children are gone.
export const layout = Input.layout({ move: Input.axis({ steps: 127 }) })
export const Relay = Scene.make("Relay", [Sprint, Laps, GetStandings]).annotate(Player.Controls, layout)

// Entities have no props. Configuration arrives as a service or as a first request.
export class Course extends Context.Service<Course, { readonly length: number }>()("Relay/Course") {}

const start = (owner: Id.Id) => ({ owner, distance: 0, cooldown: 0 })

// 3. The behavior, built once per instance.
export const RelayLayer = Relay.toLayer(Effect.gen(function*() {
  const { length } = yield* Course
  const roster = yield* Player.roster
  const controls = yield* Player.controls(layout)
  const laps = yield* Scene.feed<typeof Lap.Type>()
  const state = yield* State.make("standings", {
    schema: Standings, initial: { laps: 0, runners: roster.members.map(start) }
  })

  yield* Scene.onRoster(Effect.gen(function*() {
    const { members } = yield* Player.roster
    yield* Ref.update(state, ({ laps, runners }) => ({
      laps, runners: members.map(id => runners.find(runner => runner.owner === id) ?? start(id))
    }))
  }))

  yield* Scene.onTick(Effect.gen(function*() {
    const roster = yield* Player.roster
    const current = yield* Ref.get(state)
    let finished = 0
    const runners: typeof Runner.Type[] = []
    for (const runner of current.runners) {
      const player = roster.get(runner.owner)
      if (!player?.present) {
        runners.push(runner)
        continue
      }
      const { move } = yield* controls(runner.owner)
      const distance = Math.max(0, runner.distance + move)
      const crossed = distance >= length
      if (crossed) {
        finished++
        yield* laps.emit({ slot: player.slot, member: runner.owner })
      }
      runners.push({ ...runner, distance: crossed ? 0 : distance, cooldown: Math.max(0, runner.cooldown - 1) })
    }
    yield* Ref.set(state, { laps: current.laps + finished, runners })
  }))

  return Relay.of({
    Sprint: Effect.fnUntraced(function*() {
      const { member } = yield* Player.Sender
      const { laps, runners } = yield* Ref.get(state)
      const index = runners.findIndex(runner => runner.owner === member)
      const runner = runners[index]
      if (!runner) return yield* new NoRunner()
      if (runner.cooldown > 0) return yield* new Resting({ ticks: runner.cooldown })
      const distance = runner.distance + 5
      yield* Ref.set(state, { laps, runners: runners.with(index, { ...runner, distance, cooldown: 12 }) })
      return distance
    }),
    Laps: () => laps.stream,
    GetStandings: () => Ref.get(state)
  })
}))
