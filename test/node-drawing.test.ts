/** What a view of a game made of nodes draws: every node where it is, between two ticks, and nothing that changes the game. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Node, Node2D, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Renderer } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Wheel extends Node.Service<Wheel>()("Wheel", {
  make: Effect.fnUntraced(function*({ at }: { readonly at: Node2D.At }) {
    yield* Node2D.place(at)
    return { size: 2 }
  })
}) {}
class Car extends Node.Service<Car>()("Car", {
  make: Effect.fnUntraced(function*() {
    const place = yield* Node2D.place({ x: 0, y: 0, angle: 3 })
    yield* Wheel.add("Front", { at: { x: 1, y: 0 } })
    yield* Node.process(place.update(pose => ({ x: pose.x + 10, y: 0, angle: pose.angle + 0.4 })))
    const honk = yield* Node.signal()
    return { me: yield* Node.self, honks: honk, drive: place.set({ x: 0, y: 0, angle: 0 }) }
  })
}) {}
class Road extends Node.Service<Road>()("Road", { make: () => Car.add("Car") }) {}
const Game = Node.simulation(Road)

/** The vocabulary of a renderer that only keeps what it is told. */
interface Item { readonly key: string; readonly text: string; readonly inside?: readonly Item[]; readonly at?: Node2D.Pose }
const draw = { text: (key: string, text: string): Item => ({ key, text }) }
const placing = { space: Node2D.space, place: (key: string, at: Node2D.Pose, inside: readonly Item[]): Item => ({ key, text: "", at, inside }) }
const Paper = Renderer.define<typeof draw, Item, never, Node2D.Pose>({ draw, nodes: placing, open: () => Effect.die("no page") })
const size = [100, 100] as const

/** Draw the second tick, `alpha` of the way from the first, as a page would. */
const drawn = (alpha: number, view: Renderer.SurfaceView<never, Item, unknown>) => Effect.map(Story.simulate(Game), story => {
  story.tick(2)
  return story.paint(view, { alpha })
})

it("draws every node that has a view, in tree order, where it is between two ticks", () => Effect.runPromise(Effect.gen(function*() {
  const body = Paper.node(Car, h => [h.text("body", "car"), null])
  const wheel = Paper.node(Wheel, Effect.fnUntraced(function*(h, { size }) {
    const { me } = yield* Car
    return h.text("tyre", `${size} on ${h.poseOf(me)!.x}`)
  }))
  const items = yield* drawn(0.5, Paper.node(Road, { size }, (h, car) => [
    ...h.nodes(wheel, body),
    // A second layer, and two views of one node, have keys of their own.
    ...h.nodes(body, body),
    h.text("follow", String(h.poseOf(car.me)?.x)),
    h.text("nobody", String(h.poseOf({ node: 99 })))
  ]))
  const [car, front] = items
  expect(car!.inside).toEqual([{ key: "body", text: "car" }])
  expect(car!.at!.x).toBe(15)
  // From 3.4 to 3.8, and not the long way round.
  expect(car!.at!.angle).toBeCloseTo(3.6)
  expect(front!.inside).toEqual([{ key: "tyre", text: "2 on 15" }])
  expect(front!.at!.x).toBeCloseTo(15 + (Math.cos(3.4) + Math.cos(3.8)) / 2)
  expect(new Set(items.map(item => item.key)).size).toBe(6)
  expect(items.slice(4).map(item => item.text)).toEqual(["15", "undefined"])
})))

const Flat = Renderer.define<typeof draw, Item, never, Node2D.Pose>({
  draw, nodes: { space: Node2D.space }, open: () => Effect.die("no page")
})

it("draws at h.pose with a renderer that has no groups", () => Effect.runPromise(Effect.gen(function*() {
  const body = Flat.node(Car, h => h.text("body", String(h.pose.x)))
  expect(yield* drawn(0, Flat.node(Road, { size }, h => h.nodes(body)))).toEqual([
    { key: expect.stringMatching(/^\d+\/2\/body$/), text: "10" }
  ])
})))

it("names what it draws by the view and the node, whatever else is drawn", () => Effect.runPromise(Effect.gen(function*() {
  const shadow = Paper.node(Car, h => h.text("shadow", "")), body = Paper.node(Car, h => h.text("body", ""))
  const wheel = Paper.node(Wheel, h => h.text("tyre", ""))
  let show: { readonly shadows: boolean; readonly twice: boolean } = { shadows: true, twice: false }
  const road = Paper.node(Road, { size }, h => [
    ...(show.shadows ? h.nodes(shadow) : []), ...h.nodes(body, wheel), ...(show.twice ? h.nodes(body) : [])
  ])
  const story = yield* Story.simulate(Game)
  story.tick(1)
  const keys = (next: typeof show) => {
    show = next
    return story.paint(road).map(item => item.key)
  }
  const [under, car, tyre] = keys({ shadows: true, twice: false })
  expect(new Set([under, car, tyre]).size).toBe(3)
  expect(keys({ shadows: false, twice: false })).toEqual([car, tyre])
  // The second use of a view gets names of its own, and the first one keeps its names.
  const [first, second, third] = keys({ shadows: false, twice: true })
  expect([first, second]).toEqual([car, tyre])
  expect([car, tyre]).not.toContain(third)
})))

it("draws a view that is made inside another one, unless it loads assets", () => Effect.runPromise(Effect.gen(function*() {
  const inline = Paper.node(Road, { size }, h => h.nodes(Paper.node(Car, h => h.text("body", "car"))))
  const story = yield* Story.simulate(Game)
  story.tick(1)
  const [first] = story.paint(inline)
  expect(first!.inside).toEqual([{ key: "body", text: "car" }])
  expect(story.paint(inline)[0]!.key).toBe(first!.key)
  const loads = Paper.node(Road, { size }, h =>
    h.nodes(Paper.node(Car, { assets: { name: Asset.text("/name.txt") } }, h => h.text("body", h.assets.name))))
  const fault = yield* Effect.flip(Effect.try({ try: () => story.paint(loads), catch: cause => cause }))
  expect(fault).toMatchObject({ cause: expect.any(TypeError) })
  expect(String(fault)).toContain("The view of Car was made while another view draws")
  expect(String(fault)).toContain("Define it outside of that view")
})))

/** Two places of one page, each with a match of its own. The one on the right stands still. */
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*({ at, late }: { readonly at: Node2D.At; readonly late: boolean }) {
    yield* Node2D.place(at)
    return { match: yield* Session.add("Match", Session.local(Game), { frozen: Effect.succeed(late) }) }
  })
}) {}
class Hall extends Node.Service<Hall>()("Hall", {
  make: Effect.fnUntraced(function*() {
    yield* Track.add("Left", { at: { x: 100, y: 0 }, late: false })
    yield* Track.add("Right", { at: { x: 500, y: 40 }, late: true })
  })
}) {}

it("draws the match that each node of a page holds where that node is", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const car = Paper.node(Car, h => h.text("body", String(h.pose.x)))
  const track = Paper.node(Track, (h, { match }) => [
    h.text("lane", "lane"), ...h.session(match, road), ...h.session(match, road)
  ])
  const road = Paper.node(Road, { size }, h => h.nodes(car))
  const hall = Paper.node(Hall, { size }, h => h.nodes(track))
  const story = yield* Story.run(hall)
  yield* story.tick(3)
  const [left, right, ...rest] = story.paint(hall)
  expect(rest).toEqual([])
  expect([left!.at, right!.at]).toMatchObject([{ x: 100, y: 0 }, { x: 500, y: 40 }])
  expect(left!.key).not.toBe(right!.key)
  for (const [place, x] of [[left, "30"], [right, "0"]] as const) {
    const [lane, once, twice] = place!.inside!
    expect(lane).toEqual({ key: "lane", text: "lane" })
    // The match has places of its own, and what draws it is around it.
    expect([once!.inside, twice!.inside]).toEqual([[{ key: "body", text: x }], [{ key: "body", text: x }]])
    expect(once!.key).not.toBe(twice!.key)
  }
  // Without groups, a pose in a match is already where the node that holds it puts it.
  const flatCar = Flat.node(Car, h => h.text("body", `${h.pose.x},${h.pose.y}`))
  const flatRoad = Flat.node(Road, { size }, h => h.nodes(flatCar))
  const flat = Flat.node(Hall, { size }, h => h.nodes(Flat.node(Track, (h, { match }) => h.session(match, flatRoad))))
  const items = story.paint(flat)
  expect(items.map(item => item.text)).toEqual(["130,0", "500,40"])
  expect(new Set(items.map(item => item.key)).size).toBe(2)
}))))

it("does not let a view change the game", () => Effect.runPromise(Effect.gen(function*() {
  const bad = Paper.node(Car, (h, car) => Effect.as(car.drive, h.text("x", "x")))
  const exit = yield* Effect.exit(drawn(1, Paper.node(Road, { size }, h => h.nodes(bad))))
  expect(String(exit)).toContain("A view reads the game")
})))

it("draws a view that was made with other settings of the renderer, and none of another renderer", () => Effect.runPromise(Effect.gen(function*() {
  const make = (words: typeof draw) =>
    Renderer.define<typeof draw, Item, never, Node2D.Pose>({ draw: words, nodes: placing, open: () => Effect.die("no page") })
  const on = (paper: typeof Paper) => drawn(1, Paper.node(Road, { size }, h => h.nodes(paper.node(Car, h => h.text("body", "car")))))
  expect((yield* on(make(draw)))[0]!.inside).toEqual([{ key: "body", text: "car" }])
  expect(String(yield* Effect.exit(on(make({ ...draw }))))).toContain("The view of Car is made for another renderer")
})))
