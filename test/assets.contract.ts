import { Effect, type Scope } from "effect"
import { Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Draw2D, type Renderer } from "arcadekit/browser"
import { Art, garageOf, type OnCourse, Sprint, SprintGame } from "./fixtures/assets/assets.ts"

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false

const acquire = Asset.acquire(Art.course)
const batch = Asset.load(Art)
const size = [480, 160] as const
/** What a node loads has the type of its reference, and is not there at once. */
class CarView extends Node.Service<CarView>()("CarView", {
  make: Effect.fnUntraced(function*(sprint: Node.Observed<typeof Sprint>) {
    const image = yield* Node.load(Art.car), course = yield* Node.load(Art.course)
    yield* Draw2D.Image.add("Car", { image, x: Node.between(sprint.x), y: 0, width: 48, height: 32 })
    // @ts-expect-error the course is data, not an image
    yield* Draw2D.Image.add("Course", { image: course, x: 0, y: 0, width: 48, height: 32 })
    // @ts-expect-error what a node loads is a reference, not a value
    yield* Node.load("car.png")
    return { name: Effect.map(course, course => course?.name) }
  })
}) {}
class Bare extends Node.Service<Bare>()("Bare", {
  make: (sprint: Node.Observed<typeof Sprint>) =>
    Draw2D.Text.add("X", { x: 0, y: 0, value: Effect.map(sprint.x, String), font: "9px serif", fill: "red" })
}) {}
/** Two sheds with a match in them. What draws the first one loads a picture, and what draws the other one loads nothing. */
const course = { name: "Dry", start: 0, finish: 1, speed: 1 }
const match = Session.local(SprintGame, { props: { course } })
class Shed extends Node.Service<Shed>()("Shed", {
  make: Effect.fnUntraced(function*() { yield* Node.follow(Sprint, CarView, { in: yield* Session.add("Sprint", match) }) })
}) {}
class Plain extends Node.Service<Plain>()("Plain", {
  make: Effect.fnUntraced(function*() { yield* Node.follow(Sprint, Bare, { in: yield* Session.add("Sprint", match) }) })
}) {}
class Street extends Node.Service<Street>()("Street", { make: () => Effect.andThen(Shed.add("Shed"), Plain.add("Plain")) }) {}
class Alley extends Node.Service<Alley>()("Alley", { make: () => Plain.add("Plain") }) {}
const at = document.createElement("div")
const surface = Browser.run(Browser.surface(Shed, { size }), at)
const plain = Browser.run(Browser.surface(Plain, { size }), at)
const street = Browser.run(Browser.surface(Street, { size: "fill", crossfadeMs: 200 }), at)
const alley = Browser.run(Browser.surface(Alley, { size }), at)
const game = Browser.run(Browser.game(SprintGame, CarView, { size, props: { course } }), at)
const html = Browser.run(Browser.node(Street, h => h.main(h.h1("Street"), ...h.nodes(Browser.surface(Shed, { size })))), at)
// @ts-expect-error a misspelled option would otherwise do nothing
Browser.surface(Shed, { size, crossfade: 200 })
/** What a node loads reaches the page too, however deep the node is. */
class Parked extends Node.Service<Parked>()("Parked", { make: (_: OnCourse) => Effect.void }) {}
const loading = Browser.run(Browser.node(garageOf(Parked), h => h.main()), at, {})
type Asks<V> = Asset.Store extends Effect.Services<V> ? true : false

export type Checks = [
  Check<Equal<Effect.Error<typeof surface>, Asset.LoadError | Renderer.Unavailable>>,
  Check<Asks<typeof surface>>, Check<Asks<typeof street>>, Check<Asks<typeof game>>, Check<Asks<typeof html>>, Check<Asks<typeof loading>>,
  // A page that loads nothing does not ask the program for a store.
  Check<Equal<Asks<typeof plain>, false>>, Check<Equal<Asks<typeof alley>, false>>,
  Check<Equal<Effect.Services<typeof acquire>, Scope.Scope | Asset.Store>>,
  Check<Equal<Effect.Error<typeof acquire>, Asset.LoadError>>,
  Check<Equal<Effect.Success<typeof acquire>["speed"], number>>,
  Check<Equal<Effect.Success<typeof batch>["car"], Asset.Texture>>,
  Check<Equal<keyof Effect.Success<typeof batch>, "course" | "car">>
]

declare const assets: Effect.Success<typeof batch>
// @ts-expect-error readonly data
assets.course.speed++
// @ts-expect-error a ref is not the loaded data, so a game that needs the course takes it from the store
Session.local(SprintGame, { props: { course: Art.course } })
// @ts-expect-error a single asset requires a scope even with the service
Effect.runPromise(acquire.pipe(Effect.provide(Asset.layer())))
