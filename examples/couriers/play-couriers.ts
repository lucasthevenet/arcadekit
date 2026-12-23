import { Console, Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Couriers, CouriersLogic, Dispatch, Packages } from "./couriers.ts"

const you = Player.Id.make("0")

const play = Effect.gen(function*() {
  const story = yield* Story.simulate(CouriersLogic, { props: { distance: 12 }, roster: [you] })
  story.submit(you, Couriers, new Dispatch({ parcel: "blue", speed: 2 }))
  story.submit(you, Couriers, new Dispatch({ parcel: "gold", speed: 3 }))
  for (let tick = 1; tick <= 6; tick++) {
    story.tick()
    const positions = story.world(Couriers)!.rows(Packages).map(row => `${row.cargo.parcel} at ${row.at.x}`)
    yield* Console.log(`Tick ${tick} · ${[...positions, `${story.model(Couriers)!.delivered} delivered`].join(" · ")}`)
    if (tick === 3) {
      story.restore(story.checkpoint())
      yield* Console.log("Restored the halfway checkpoint")
    }
  }
})

await Effect.runPromise(play)
