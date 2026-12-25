/** What a view of a game made of nodes draws: every node where it is, between two ticks, and nothing that changes the game. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Node, Node2D } from "arcadekit"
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
const Game = Node.simulation(Car)

/** The vocabulary of a renderer that only keeps what it is told. */
interface Item { readonly key: string; readonly text: string; readonly inside?: readonly Item[]; readonly at?: Node2D.Pose }
const draw = { text: (key: string, text: string): Item => ({ key, text }) }
const placing = { space: Node2D.space, place: (key: string, at: Node2D.Pose, inside: readonly Item[]): Item => ({ key, text: "", at, inside }) }
const Paper = Renderer.define<typeof draw, Item, never, Node2D.Pose>({ draw, nodes: placing, open: () => Effect.die("no page") })

type View = Parameters<ReturnType<typeof scene>["make"]>[0]["view"]
const scene = () => Paper.scene(Game)

/** Draw the second tick, `alpha` of the way from the first, as a page would. */
const drawn = (alpha: number, view: View, brush = scene()) => Effect.map(Story.simulate(Game), story => {
  story.tick()
  const previousWorld = story.world(Game.contract)
  story.tick()
  const world = story.world(Game.contract)
  const nothing = { get: () => undefined, all: () => new Map(), children: new Map(), placed: new Map(), links: new Map() }
  const snapshot = {
    ...nothing, path: "Car", name: "Car", key: null, mounted: 0, tick: 2, model: {}, props: {}, seats: [], input: {},
    inert: false, world, previousWorld
  }
  return brush.make({ size: [100, 100], view })
    .paint(snapshot as never, { alpha, dropped: 0, backlog: 0 }, [100, 100], { surface: snapshot as never })
})

it("draws every node that has a view, in tree order, where it is between two ticks", () => Effect.runPromise(Effect.gen(function*() {
  const body = Paper.node(Car, h => [h.text("body", "car"), null])
  const wheel = Paper.node(Wheel, Effect.fnUntraced(function*(h, { size }) {
    const { me } = yield* Car
    return h.text("tyre", `${size} on ${h.poseOf(me)!.x}`)
  }))
  const items = yield* drawn(0.5, h => [
    ...h.nodes(wheel, body),
    // A second layer, and two views of one node, have keys of their own.
    ...h.nodes(body, body),
    h.text("follow", String(h.poseOf(h.world.read(car => car.me))?.x)),
    h.text("nobody", String(h.poseOf({ node: 99 })))
  ])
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

it("draws at h.pose with a renderer that has no groups", () => Effect.runPromise(Effect.gen(function*() {
  const Flat = Renderer.define<typeof draw, Item, never, Node2D.Pose>({
    draw, nodes: { space: Node2D.space }, open: () => Effect.die("no page")
  })
  const body = Flat.node(Car, h => h.text("body", String(h.pose.x)))
  expect(yield* drawn(0, h => h.nodes(body), Flat.scene(Game))).toEqual([{ key: "0.0/1/body", text: "10" }])
})))

it("does not let a view change the game", () => Effect.runPromise(Effect.gen(function*() {
  const bad = Paper.node(Car, (h, car) => Effect.as(car.drive, h.text("x", "x")))
  const exit = yield* Effect.exit(drawn(1, h => h.nodes(bad)))
  expect(String(exit)).toContain("A view reads the game")
})))
