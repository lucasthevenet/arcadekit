import { Node } from "arcadekit"
import { Context, Effect } from "effect"
import { LastLight } from "../game/game.ts"
import type { Run } from "../game/run.ts"
import { Ride, type Rider } from "../ride/contract.ts"
import { carAt, propsAt, riderAt } from "../ride/moment.ts"
import { Player } from "../ride/player.ts"
import { Rival } from "../ride/rival.ts"
import { Driver } from "../ride/traffic.ts"
import { Works } from "../ride/works.ts"
import { courses, type Course } from "../road/courses.ts"
import { carView } from "../world/cars.ts"
import type { Frame } from "../world/engine.ts"
import { show } from "../world/picture.ts"
import { riderView } from "../world/riders.ts"
import type { SceneState } from "../world/scene.ts"
import type { World } from "../world/world.ts"

type Opened = Context.Service.Shape<typeof Run>
interface PageProps { readonly world: Pick<World, "stage"> }
interface Active extends PageProps { readonly run: Opened }

class Picture extends Context.Service<Picture, {
  readonly frame: Node.Reading<Frame>
  readonly course: Course
}>()("LastLight/Picture") {}

/** Keep the two observations until a rendering node reads them with the display's interpolation factor. */
const between = <A>(read: Effect.Effect<A>) => Node.between(
  Effect.map(read, now => ({ then: now, now, t: 1 })),
  (from, { now }, t) => ({ then: from.now, now, t })
)

const skater = Effect.fnUntraced(function* (who: 0 | 1, rider: Effect.Effect<Rider>) {
  const { frame } = yield* Picture
  yield* riderView(who, Effect.map(frame, f => f.riders))
  const pair = between(rider)
  return { at: (clock: number) => Effect.map(pair, ({ then, now, t }) => riderAt(then, now, t, clock)) }
})

class PlayerView extends Node.Service<PlayerView>()("PlayerView", {
  make: ({ rider }: Node.Observed<typeof Player>) => skater(0, rider)
}) {}

class RivalView extends Node.Service<RivalView>()("RivalView", {
  make: ({ rider }: Node.Observed<typeof Rival>) => skater(1, rider)
}) {}

class CarView extends Node.Service<CarView>()("CarView", {
  make: Effect.fnUntraced(function* ({ state }: Node.Observed<typeof Driver>) {
    const { course, frame } = yield* Picture
    const { car: { id } } = yield* state
    yield* carView(course, Effect.map(frame, ({ state, dt, cut }) => {
      const car = state.cars.find(car => car.id === id)
      return car && { car, dt, cut }
    }))
    return { car: Effect.map(between(state), ({ then, now, t }) => carAt(then.car, now.car, t)) }
  })
}) {}

class WorksView extends Node.Service<WorksView>()("WorksView", {
  make: ({ props, event }: Node.Observed<typeof Works>) => Effect.succeed({
    props: Effect.map(between(props), ({ then, now, t }) => propsAt(then, now, t)),
    works: Effect.map(event, e => e?.kind === "works" ? e.start : null)
  })
}) {}

/** A rider can fall against another rider, a car or a cone. The bodies and camera need the same places as the rows. */
class RideView extends Node.Service<RideView>()("RideView", {
  make: Effect.fnUntraced(function* ({ moment }: Node.Observed<typeof Ride>) {
    const { node } = yield* Node.self
    const { course } = yield* Picture
    yield* Node.follow(Player, PlayerView)
    yield* Node.follow(Rival, RivalView)
    yield* Node.follow(Driver, CarView)
    yield* Node.follow(Works, WorksView)
    const clock = Node.between(Effect.map(moment, m => m.from + m.dt))
    const pace = Node.between(Effect.map(moment, m => m.pace))
    const scene = Effect.gen(function* () {
      const [player] = yield* Node.all(PlayerView)
      const [rival] = yield* Node.all(RivalView)
      const [works] = yield* Node.all(WorksView)
      const time = yield* clock
      return {
        course, ride: String(node), pace: yield* pace,
        player: yield* player!.at(time), rival: yield* rival!.at(time),
        cars: yield* Effect.forEach(yield* Node.all(CarView), view => view.car),
        props: yield* works!.props, works: yield* works!.works
      } satisfies SceneState
    })
    return { scene }
  })
}) {}

class Seat extends Node.Service<Seat>()("Seat", {
  make: (run: Node.Reading<Opened>) =>
    Effect.flatMap(run, ({ match }) => Node.follow(Ride, RideView, { in: match }))
}) {}

/** Keep the course and its GPU resources while the demo gives way to a ride, or a rider tries again. */
class Scenery extends Node.Service<Scenery>()("Scenery", {
  make: Effect.fnUntraced(function* (active: Node.Reading<Active>) {
    const { world, run } = yield* active
    const course = courses[run.course]
    const stage = yield* world.stage(course)
    if (!stage) return
    const scene = Effect.flatMap(Node.all(RideView), ([view]) => view!.scene)
    const frame = yield* show(stage, scene)
    yield* Node.each("Runs", Seat, Effect.map(active, ({ run }) => [run]), run => String(run.id)).pipe(
      Effect.provideService(Picture, { course, frame })
    )
  })
}) {}

export class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function* ({ world }: PageProps) {
    const game = yield* LastLight.add("LastLight")
    const active = Effect.map(game.run, run => run ? [{ world, run }] : [])
    yield* Node.each("Courses", Scenery, active, ({ run }) => run.course)
    return game
  })
}) {}
