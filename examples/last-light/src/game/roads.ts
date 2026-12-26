import { Node } from "arcadekit"
import { Effect, Stream } from "effect"
import { courseIds, type CourseId } from "../road/courses.ts"
import { Menu } from "./menu.ts"
import { Platform, type Trouble } from "./platform.ts"

/** Somebody who leafs through the roads should not set off a load with every step, so a road is asked for this late. */
export const patience = 20

/** The road `step` places further in the list, which starts again after its end. */
const beside = (road: CourseId, step: number) =>
  courseIds[(courseIds.indexOf(road) + step + courseIds.length) % courseIds.length]!

/** One road on its way. Whoever ends this node gives the road up. */
class Load extends Node.Service<Load>()("Load", {
  make: Effect.fnUntraced(function* ({ road }: { readonly road: CourseId }) {
    const share = yield* Node.state(0)
    const done = yield* Node.signal()
    const failed = yield* Node.signal<Trouble>()
    yield* Node.fork(
      Effect.flatMap(Platform, ({ load }) => Stream.runForEach(load(road), share.set)).pipe(
        Effect.matchEffect({ onSuccess: () => done.emit(), onFailure: failed.emit })
      )
    )
    return { share: share.get, done, failed }
  })
}) {}

/** The road that is picked, and the one that can be ridden now. They differ while a road is on its way. */
export class Roads extends Node.Service<Roads>()("Roads", {
  make: Effect.fnUntraced(function* ({ open }: { readonly open: Effect.Effect<boolean> }) {
    const picked = yield* Node.state((yield* Platform).road)
    const ready = yield* Node.state<CourseId | null>(null)
    const trouble = yield* Node.state<Trouble | null>(null)
    /** The side the stick of a gamepad leans to. */
    const lean = yield* Node.state(0)
    const changed = yield* Node.signal<CourseId>()
    const arrived = yield* Node.signal()
    const failed = yield* Node.signal()

    const loads = yield* Node.group("Loads", Load, load =>
      Effect.gen(function* () {
        yield* Node.connect(load.done, () => Effect.andThen(Effect.flatMap(picked.get, ready.set), arrived.emit()))
        yield* Node.connect(load.failed, why => Effect.andThen(trouble.set(why), failed.emit()))
      })
    )
    const load = Effect.gen(function* () {
      const road = yield* picked.get
      yield* loads.free()
      if (road !== (yield* ready.get)) yield* loads.spawn({ road })
    })
    const wait = yield* Node.after(`${(patience * 1000) / 60} millis`, load)
    yield* wait.stop
    yield* loads.spawn({ road: yield* picked.get })

    const leaf = (step: number) =>
      Effect.flatMap(picked.get, road => Node.press(Menu.Choose({ road: beside(road, step) })))
    yield* Node.connect(Node.pressed(Menu.Previous), () => leaf(-1))
    yield* Node.connect(Node.pressed(Menu.Next), () => leaf(1))
    yield* Node.connect(
      Node.pressed(Menu.Choose),
      Effect.fnUntraced(function* ({ data: { road } }) {
        if (!(yield* open) || road === (yield* picked.get)) return
        yield* picked.set(road)
        yield* trouble.set(null)
        yield* loads.free()
        yield* wait.start()
        yield* changed.emit(road)
      })
    )
    yield* Node.process(
      Effect.gen(function* () {
        const [player] = yield* Node.players
        const { Browse } = yield* Node.input(Menu, player!)
        const [before, now] = [yield* lean.get, Math.sign(Browse)]
        yield* lean.set(now)
        if ((yield* open) && now !== 0 && now !== before) yield* leaf(now)
      })
    )

    /** How much of the picked road is ready, 0 to 1. */
    const share = Effect.gen(function* () {
      if ((yield* picked.get) === (yield* ready.get)) return 1
      const [load] = yield* loads.all
      return load ? yield* load.share : 0
    })
    return {
      picked: picked.get, ready: ready.get, trouble: trouble.get, share, changed, arrived, failed,
      /** Ask again for a road that did not come. */
      retry: Effect.gen(function* () {
        if ((yield* trouble.get) === null) return
        yield* trouble.set(null)
        yield* load
      })
    }
  })
}) {}
