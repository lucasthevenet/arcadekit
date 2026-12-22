/**
 * Coral Loop headless: the garage loads the course, the sprint runs on it, and the store's books are read out.
 *
 * `Story.run` evaluates every view for the children it places and paints nothing, so no surface holds a lease here:
 * the only one in the books is the garage's hold on the course.
 */
import { Effect } from "effect"
import { Asset } from "arcadekit/assets"
import { Story } from "arcadekit/testing"
import { Art, Garage, Sprint } from "./assets.ts"
import { screen } from "./assets-canvas.ts"

const play = Effect.gen(function*() {
  yield* Asset.prefetch([Art.course])
  const game = yield* Story.run(screen, { seats: 1 })

  // The course arrives outside the tick, so the sprint is selected a frame or two after the garage asks for it.
  while ((yield* game.model(Sprint)) === undefined) yield* game.tick()
  const course = (yield* game.model(Garage))!.course!
  console.log("Starting", course.name, "at", (yield* game.model(Sprint))!.x)
  console.log("Assets in use", (yield* Asset.stats).leases)

  while ((yield* game.model(Sprint))!.x < course.finish) yield* game.tick(30)
  console.log("Finished on tick", game.state.tick, "with", (yield* Asset.stats).resident, "cached assets")

  // A session in a running tree can be saved. Restoring one into a running tree is not in the kernel yet.
  const saved = yield* game.checkpoint(Sprint)
  console.log("The sprint's checkpoint is", saved?.length, "bytes")
})

await Effect.runPromise(Effect.scoped(play).pipe(Effect.provide(Asset.layer())))
