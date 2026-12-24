import { Console, Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Balls, Snowballs, SnowballsLogic, Walls, Yard } from "./snowballs.ts"

const [left, right] = [Player.Id.make("0"), Player.Id.make("1")]

const play = Effect.gen(function*() {
  const story = yield* Story.simulate(SnowballsLogic, { roster: [left, right] })
  story.raise(left, Yard.Toss({ from: "left" }))
  story.raise(right, Yard.Toss({ from: "right" }))
  story.raise(left, Yard.Toss({ from: "left" }))
  for (let tick = 1; tick <= 5; tick++) {
    story.tick()
    const world = story.world(Snowballs)!
    const balls = world.rows(Balls).map(ball => ball.at.x).join(", ")
    const [wall] = world.rows(Walls)
    yield* Console.log(`Tick ${tick} · balls at ${balls} · ${wall ? `wall at ${wall.strength.left}` : "wall down"}`)
    if (tick === 3) {
      story.restore(story.checkpoint())
      yield* Console.log("Restored the checkpoint before the hits")
    }
  }
})

await Effect.runPromise(play)
