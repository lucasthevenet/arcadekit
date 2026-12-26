import { Effect, type Scope } from "effect"
import { Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, type Renderer } from "arcadekit/browser"
import { Camera2D } from "arcadekit/camera"
import { Art, garageOf, type OnCourse, Sprint, SprintGame } from "./fixtures/assets/assets.ts"

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false

const acquire = Asset.acquire(Art.course)
const batch = Asset.load(Art)
/** `h.assets` is typed by the manifest, and `Asset.Store` reaches the page that draws it. */
const car = Canvas.node(Sprint, { size: [480, 160], assets: { car: Art.car } }, h => {
  // @ts-expect-error undeclared asset
  void h.assets.course
  return h.image("car", { image: h.assets.car, x: 0, y: 0, width: 48, height: 32 })
})
const bare = Canvas.node(Sprint, { size: [480, 160] }, h => {
  // @ts-expect-error this view declared no assets
  void h.assets
  return []
})
/** A view without a size has no surface of its own, with assets or without. Another view draws it, and a page cannot. */
const badge = Canvas.node(Sprint, { assets: { car: Art.car } }, Effect.fnUntraced(function*(h, sprint) {
  // @ts-expect-error only a view with a surface draws other nodes
  void h.nodes
  return h.image("badge", { image: h.assets.car, x: yield* sprint.x, y: 0, width: 24, height: 16 })
}))
/** A view that yields knows its helper and its node with every kind of options, and with none. */
const flag = Canvas.node(Sprint, Effect.fnUntraced(function*(h, sprint) {
  return h.rect("flag", { x: yield* sprint.x, y: h.pose.y, width: 2, height: 8, fill: sprint.course.name })
}))
const board = Canvas.node(Sprint, { size: "fill", crossfadeMs: 200 }, Effect.fnUntraced(function*(h, sprint) {
  // @ts-expect-error this view declared no assets
  void h.assets
  return h.text("x", { x: h.size[0], y: 0, value: String(yield* sprint.x), font: "9px serif", fill: "red" })
}))
/** What a view draws inside its own needs loaded too. */
const layered = Canvas.node(Sprint, { size: [480, 160] }, h => [
  h.rect("sky", { x: 0, y: 0, width: 480, height: 160, fill: "teal" }), ...h.nodes(badge, flag)
])
const painted = Canvas.node(Sprint, { size: [480, 160], assets: { car: Art.car } }, Effect.fnUntraced(function*(h, sprint) {
  return h.image("car", { image: h.assets.car, x: yield* sprint.x, y: 0, width: 48, height: 32 })
}))
// @ts-expect-error a misspelled option would otherwise do nothing
Canvas.node(Sprint, { size: [480, 160], crossfade: 200 }, () => [])
// @ts-expect-error the view comes after its options
Canvas.node(Sprint, { size: [480, 160], view: () => [] })
// @ts-expect-error what a view needs loaded is a reference, not a value
Canvas.node(Sprint, { assets: { car: "car.png" } }, () => [])
const at = document.createElement("div")
// A page whose own nodes load nothing, so the only store in its requirements could come from the view it draws.
class Shed extends Node.Service<Shed>()("Shed", {
  make: Effect.fnUntraced(function*() {
    const course = { name: "Dry", start: 0, finish: 1, speed: 1 }
    return { match: yield* Session.add("Sprint", Session.local(SprintGame, { props: { course } })) }
  })
}) {}
const tree = Browser.run(Browser.node(Shed, (h, { match }) => h.main(h.session(match, car))), at, {})
const yielding = Browser.run(Browser.node(Shed, (h, { match }) => h.main(h.session(match, painted))), at, {})
const nested = Browser.run(Browser.node(Shed, (h, { match }) => h.main(h.session(match, layered))), at, {})
const filled = Browser.run(Browser.node(Shed, (h, { match }) => h.main(h.session(match, board))), at, {})
// @ts-expect-error a view without a surface is drawn by one that has it
Browser.run(Browser.node(Shed, (h, { match }) => h.main(h.session(match, badge))), at, {})
const plain = Browser.run(Browser.node(Shed, (h, { match }) => h.main(h.session(match, bare))), at, {})
/** What a node loads reaches the page too, however deep the node is. */
class Parked extends Node.Service<Parked>()("Parked", { make: (_: OnCourse) => Effect.void }) {}
const loading = Browser.run(Browser.node(garageOf(Parked), h => h.main()), at, {})

/** What a view draws needs its store however the view is written: with a yield, in a group, and in a list with other shapes. */
const size = [480, 160] as const
const sky = { x: 0, y: 0, width: 480, height: 160, fill: "teal" }
const yields = Canvas.node(Sprint, { size }, Effect.fnUntraced(function*(h) {
  return [h.rect("sky", sky), ...h.nodes(flag, badge)]
}))
const sometimes = Canvas.node(Sprint, { size }, Effect.fnUntraced(function*(h) { return h.tick > 60 ? h.nodes(badge) : null }))
const grouped = Canvas.node(Sprint, { size }, h => h.group("all", {}, h.rect("sky", sky), ...h.nodes(badge)))
const deep = Canvas.node(Sprint, { size }, Effect.fnUntraced(function*(h) {
  const inside = [h.rect("sky", sky), h.group("cars", {}, ...h.nodes(badge))]
  return [h.camera("eye", Camera2D.make({ viewport: sky, center: sky }), h.group("world", {}, ...inside)), h.rect("bar", sky)]
}))
/** The same shapes without a view that loads. */
const free = Canvas.node(Sprint, { size }, Effect.fnUntraced(function*(h) {
  const inside = [h.rect("sky", sky), h.group("flags", {}, ...h.nodes(flag))]
  return [h.group("world", {}, ...inside), h.rect("bar", sky)]
}))
/** A node of the page draws the match it holds, on the canvas of a view above it. */
const Held = Canvas.node(Shed, (h, { match }) => h.session(match, badge))
const HeldYields = Canvas.node(Shed, Effect.fnUntraced(function*(h, { match }) {
  return [h.rect("floor", sky), h.group("game", {}, ...h.session(match, deep))]
}))
const HeldFree = Canvas.node(Shed, Effect.fnUntraced(function*(h, { match }) {
  // @ts-expect-error the list of what is below belongs to the view with the canvas
  void h.nodes
  return [h.rect("floor", sky), ...h.session(match, free)]
}))
class Street extends Node.Service<Street>()("Street", { make: () => Shed.add("Shed") }) {}
const above = Canvas.node(Street, { size }, h => h.nodes(Held))
const aboveYields = Canvas.node(Street, { size }, Effect.fnUntraced(function*(h) {
  return [h.rect("sky", sky), ...h.nodes(HeldFree, HeldYields)]
}))
const aboveFree = Canvas.node(Street, { size }, Effect.fnUntraced(function*(h) { return h.nodes(HeldFree) }))
const Html = Browser.node(Shed, Effect.fnUntraced(function*(h, { match }) {
  const inside = [h.span("Dry"), h.session(match, yields)]
  return h.main("Shed", h.div(...inside))
}))
const HtmlAbove = Browser.node(Street, Effect.fnUntraced(function*(h) { return h.main(h.h1("Street"), h.div(...h.nodes(Html))) }))
// @ts-expect-error a list of plain shapes has no room for what they need
Canvas.node(Sprint, { size }, h => { const all: Canvas.Node[] = [...h.nodes(badge)]; return all })
Canvas.node(Sprint, { size }, h => { const all: Canvas.Node[] = [...h.nodes(flag)]; return all })
type Asks<V> = Asset.Store extends Browser.Needs<V> ? true : false

export type Checks = [
  Check<Equal<Effect.Error<typeof tree>, Asset.LoadError | Renderer.Unavailable>>,
  Check<Asset.Store extends Effect.Services<typeof tree> ? true : false>,
  Check<Asset.Store extends Effect.Services<typeof yielding> ? true : false>,
  Check<Asset.Store extends Effect.Services<typeof nested> ? true : false>,
  // A view that declares no manifest does not drag the store into the page that draws it.
  Check<Asset.Store extends Effect.Services<typeof plain> ? false : true>,
  Check<Asset.Store extends Effect.Services<typeof filled> ? false : true>,
  Check<Asset.Store extends Effect.Services<typeof loading> ? true : false>,
  Check<Asks<typeof yields>>, Check<Asks<typeof sometimes>>, Check<Asks<typeof grouped>>, Check<Asks<typeof deep>>,
  Check<Equal<Asks<typeof free>, false>>,
  Check<Asks<typeof above>>, Check<Asks<typeof aboveYields>>, Check<Equal<Asks<typeof aboveFree>, false>>,
  Check<Asks<typeof Html>>, Check<Asks<typeof HtmlAbove>>,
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
