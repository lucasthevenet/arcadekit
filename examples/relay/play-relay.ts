import { Console, Effect } from "effect"
import { Story } from "arcadekit/testing"
import { Pad, Race } from "../race/race.ts"
import { RelayScreen } from "./relay-canvas.ts"
import { Keys, Results } from "./relay.ts"

const play = Effect.gen(function*() {
  // The whole tree without a page: real scenes, real keys, and a clock that moves only when told to.
  const story = yield* Story.run(RelayScreen, { actions: [Keys, Pad] })
  const show = Effect.gen(function*() {
    const race = yield* story.model(Race)
    const scenes = story.state.nodes.map(node => node.path.split("/").at(-1))
    yield* Console.log(`Tick ${story.state.tick} · ${scenes.join(" + ")}${race ? ` · race tick ${race.ticks}` : ""}`)
  })

  yield* show
  yield* story.press(0, Keys.Confirm)
  yield* show
  yield* story.press(0, Pad.Boost)
  yield* story.tick(10)

  yield* story.press(0, Keys.Pause)
  yield* show
  yield* story.tick(20)
  yield* show
  yield* story.press(0, Keys.Confirm)

  // The race unmounts itself: `WindRelay` hears `Finished` and moves on.
  for (let race = yield* story.model(Race); race; race = yield* story.model(Race)) {
    if (race.ticks === 40) yield* story.press(0, Pad.Boost)
    else yield* story.tick()
  }
  yield* show
  const results = yield* story.view(Results)
  yield* Console.log(`Finished in ${(results!.props as { ticks: number }).ticks} race ticks`)
  yield* story.press(0, Keys.Confirm)
  yield* show
})

await Effect.runPromise(Effect.scoped(play))
