import { Gpu } from "@arcadekit/gpu"
import { Node } from "arcadekit"
import { type Context, Effect } from "effect"
import { LastLight } from "../game/game.ts"
import type { Run } from "../game/run.ts"
import { Ride } from "../ride/contract.ts"
import { sceneOf } from "../ride/moment.ts"
import { courses } from "../road/courses.ts"
import { mix } from "../road/road.ts"
import { gives, type World as Shown } from "../world/given.ts"
import type { Stage, World } from "../world/world.ts"

type Opened = Context.Service.Shape<typeof Run>

/** One ride as the display shows it, on the way from the last tick to this one. */
class Passing extends Node.Service<Passing>()("Passing", {
  make: Effect.fnUntraced(function* ({ state, course }: Node.Observed<typeof Ride>) {
    const { node } = yield* Node.self
    const both = Node.between(
      Effect.map(state, now => ({ then: now, now, t: 1 })),
      (from, { now }, t) => ({ then: from.now, now, t })
    )
    const on = courses[course.id]
    const moment = Effect.map(both, ({ then, now, t }) => ({
      ...sceneOf(pick => mix(pick(then), pick(now), t), now, on),
      ride: String(node)
    }))
    return { course: on, moment }
  })
}) {}

/** Follows the ride of a match. */
class Seat extends Node.Service<Seat>()("Seat", {
  make: ({ match }: Pick<Opened, "match">) => Effect.as(Node.follow(Ride, Passing, { in: match }), { match })
}) {}

/** A course in the picture. It stays for as long as one ride on it follows the other. */
class Scenery extends Node.Service<Scenery>()("Scenery", {
  make: ({ engine, loaded }: Stage) => {
    const { course } = engine
    let shown: Shown
    const draw = Effect.gen(function* () {
      const passing = (yield* Node.all(Passing)).find(passing => passing.course === course)
      // Between two rides the last picture stays.
      if (!passing) return
      const time = Number(document.timeline.currentTime) / 1000
      shown = engine.draw({ state: yield* passing.moment, time, aspect: innerWidth / innerHeight })
    })
    // They are asked for one after the other, so the first one draws the moment that all of them show.
    const show = Gpu.show(loaded, { ...gives(() => shown), camera: Effect.map(draw, () => shown.camera) })
    return Effect.as(show, { course })
  }
}) {}

/** The game, and the picture of the ride that it has open. */
export class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function* ({ world }: { readonly world: World }) {
    const game = yield* LastLight.add("LastLight")
    const seats = yield* Node.group("Seats", Seat)
    const sceneries = yield* Node.group("Sceneries", Scenery)
    yield* Node.process(
      Effect.gen(function* () {
        const match = (yield* game.run)?.match
        const [seat] = yield* seats.all
        if (seat?.match !== match) {
          yield* seats.free()
          if (match) yield* seats.spawn({ match })
        }
        const [passing] = yield* Node.all(Passing)
        const [scenery] = yield* sceneries.all
        if (!passing || scenery?.course === passing.course) return
        yield* sceneries.free()
        const stage = yield* world.stage(passing.course)
        if (stage) yield* sceneries.spawn(stage)
      })
    )
    return game
  })
}) {}
