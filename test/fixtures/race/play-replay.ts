import { Console, Effect } from "effect"
import { Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { CoolingDown, Pad, RaceGame } from "./race.ts"

/** Race to the finish and hand back the recording. Without `resume` the race starts from its seed. */
const run = (firstBoost: number, resume?: string) => Effect.gen(function*() {
  const race = yield* Session.run(
    Session.local(RaceGame, { props: { runId: "practice" }, seed: 9, ...(resume !== undefined && { resume }) }),
    { record: true, checkpointInterval: 15 }
  )
  for (let tick = 1; tick <= 100; tick++) {
    if (tick === firstBoost || tick === 31) race.press("0", Pad.Boost)
    yield* race.tick()
    if (race.read(race => race.now).finished) break
  }
  return race.recording()!
})

const play = Effect.gen(function*() {
  // A recording is data. It holds the seed, the props and what each player did, not what the race made of it.
  const original = yield* Replay.decode(Replay.encode(yield* run(1)))
  const finish = yield* Replay.verify(RaceGame, original)

  // The checkpoint of any tick starts another timeline.
  const start = yield* Replay.run(RaceGame, original, { at: 0 })
  const delayed = yield* run(3, start.checkpoint)
  const alternate = yield* Replay.verify(RaceGame, delayed)

  const before = yield* Replay.run(RaceGame, original, { at: 31, seek: true })
  const after = yield* Replay.run(RaceGame, delayed, { at: 31, seek: true })
  const cooldown = after.facts.find(fact => fact.tag === CoolingDown.tag)

  yield* Console.log("First difference at tick", Replay.diff(original, delayed)?.tick)
  yield* Console.log("Distance at tick 31", before.read(race => race.now).distance,
    "vs", after.read(race => race.now).distance)
  if (cooldown) {
    const { remaining } = cooldown.message as CoolingDown
    yield* Console.log("Second boost refused with", remaining, "ticks of cooldown left")
  }
  yield* Console.log("Finish ticks", finish.tick, "vs", alternate.tick)
})

await Effect.runPromise(play)
