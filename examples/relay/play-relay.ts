import { Console, Effect } from "effect"
import { Session } from "arcadekit"
import { Boost, Race } from "../race/race.ts"
import { Continue, PauseRun, WindRelay, ReturnHome, Start } from "./relay.ts"

const play = Effect.gen(function*() {
  const match = yield* Session.open(WindRelay, {})
  const show = Effect.gen(function*() {
    const { tick, scenes } = yield* match.read(s => s)
    yield* Console.log(`Match tick ${tick} · ` + scenes.map(s =>
      `${s.name} (${s.status}, tick ${s.state.tick})`).join(" + "))
  })

  yield* show
  yield* match.send(WindRelay, new Start({ runId: "practice" }))
  yield* match.step()
  yield* show

  for (let tick = 1; tick <= 100; tick++) {
    if (tick === 1 || tick === 31) yield* match.send(Race, new Boost())
    if (tick === 12) yield* match.send(WindRelay, new PauseRun())
    const { current } = (yield* match.step()).state
    if (current.name === "Pause") {
      yield* show
      for (let i = 0; i < 19; i++) yield* match.step()
      yield* match.send(WindRelay, new Continue())
      yield* match.step()
      yield* show
    } else if (current.name === "Results") {
      yield* show
      yield* Console.log(`${current.state.props.runId} finished in ${current.state.props.ticks} race ticks`)
      break
    }
  }
  yield* match.send(WindRelay, new ReturnHome())
  yield* match.step()
  yield* show
})

await Effect.runPromise(Effect.scoped(play))
