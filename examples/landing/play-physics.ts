import { Effect, Option } from "effect"
import { Session } from "arcadekit"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Landing, LandingLogic, physics } from "./landing.ts"

const play = Effect.gen(function*() {
  let game = yield* Session.run(Session.local(LandingLogic))
  for (let tick = 1; tick <= 90; tick++) {
    yield* game.tick()
    for (const contact of game.world(Landing)!.resource(physics.frame).contacts) {
      if (contact.phase !== "stay") console.log(`Tick ${tick} · ${contact.sensor ? "gate" : "floor"} · ${contact.phase}`)
    }
    if (tick === 42) {
      // A checkpoint taken while the ball is inside the sensor restores the contact along with the pose.
      game = yield* Session.run(Session.local(LandingLogic, { resume: game.checkpoint() }))
      console.log("Restored while crossing the gate")
    }
  }
  const frame = game.world(Landing)!.resource(physics.frame)
  const hit = Option.getOrThrow(frame.raycast({ x: 0, y: 4 }, { x: 0, y: -1 }, 8, { sensors: "exclude" }))
  console.log(game.model(Landing), "Top of ball", hit.point.y.toFixed(2), "m")
})

await Effect.runPromise(play.pipe(Effect.provide(Rapier2D.layer)))
