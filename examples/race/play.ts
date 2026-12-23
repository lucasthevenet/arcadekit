import { Console, Effect } from "effect"
import { Pad, Race } from "./race.ts"
import { ranked, Scores } from "./ranked.ts"

const play = Effect.gen(function*() {
  const race = yield* ranked("practice")
  for (let tick = 1; tick <= 100; tick++) {
    const boosting = tick === 1 || tick === 2 || tick === 31
    if (boosting) race.press("0", Pad.Boost)
    yield* race.tick()
    const [fact] = race.drain()
    const { distance, finished } = race.model(Race)!
    if (boosting) yield* Console.log(`Tick ${tick} · ${fact!.tag} · ${distance} m`)
    if (finished) break
  }
})

await Effect.runPromise(play.pipe(Effect.provideService(Scores, {
  submit: result => Console.log("Score", result)
})))
