import { Effect, Option } from "effect"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { landing, settings } from "./landing.ts"

const play = Effect.gen(function*() {
  const { scene, physics } = yield* landing
  let state = scene.initial({})
  for (let tick = 1; tick <= 90; tick++) {
    const next = scene.step(state)
    state = next.state
    for (const contact of state.world.resource(physics.frame).contacts) {
      if (contact.phase !== "stay") console.log(`Tick ${tick} · ${contact.sensor ? "gate" : "floor"} · ${contact.phase}`)
    }
    if (tick === 42) {
      state = yield* scene.restore(scene.checkpoint(state))
      console.log("Restored while crossing the gate")
    }
  }
  const frame = state.world.resource(physics.frame)
  const hit = Option.getOrThrow(frame.raycast({ x: 0, y: 4 }, { x: 0, y: -1 }, 8, { sensors: "exclude" }))
  console.log(state.model, "Top of ball", hit.point.y.toFixed(2), "m")
})

await Effect.runPromise(Effect.provide(play, Rapier2D.layer(settings)))
