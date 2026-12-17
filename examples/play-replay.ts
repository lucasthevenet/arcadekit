import { Console, Effect } from "effect"
import { Simulation, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Boost, Race } from "./race.ts"

const game = Simulation.fromScene(Race)

function run(session: Session.Session<typeof Race.spec>, firstBoost: number) {
  return Effect.gen(function*() {
    const recorder = yield* Replay.record(session, { checkpointInterval: 15 })
    for (let tick = 1; tick <= 100; tick++) {
      if (tick === firstBoost || tick === 31) yield* session.send(new Boost())
      if ((yield* session.step()).state.model.finished) break
    }
    return yield* recorder.stop
  })
}

const play = Effect.gen(function*() {
  const live = yield* Session.open(game, { runId: "practice" }, { seed: 9 })
  const json = Replay.encode(yield* run(live, 1))
  yield* live.stop

  const original = yield* Replay.decode(json)
  const finish = yield* Replay.verify(game, original)
  const fork = yield* Replay.branch(game, original, 0)
  const delayed = yield* run(fork, 3)
  const alternate = yield* Replay.verify(game, delayed)
  const before = yield* Replay.seek(game, original, 31)
  const after = yield* Replay.seek(game, delayed, 31)
  const receipt = after.frame?.receipts[0]

  yield* Console.log("First difference at tick", Replay.diff(original, delayed)?.tick)
  yield* Console.log("Distance at tick 31", before.state.model.distance, "vs", after.state.model.distance)
  if (receipt?._tag === "Rejected" && receipt.reason._tag === "CoolingDown") {
    yield* Console.log("Second boost refused with", receipt.reason.remaining, "ticks of cooldown left")
  }
  yield* Console.log("Finish ticks", finish.tick, "vs", alternate.tick)
})

await Effect.runPromise(Effect.scoped(play))
