/** Nodes of a page that are where an Effect says, and what a page gives to the nodes that follow a game. */
import { Context, Effect, Exit } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Node3D, Player, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Draw3D, Three } from "@arcadekit/three"
import { Story } from "arcadekit/testing"

const Pad = Input.actions("Rail", { Add: Input.button() })
const PadKeys = Input.bind(Pad, { Add: [Input.key("KeyA")] })

/** It is a distance along a rail in the game. Where that is on the screen is up to the page. */
class Cart extends Node.Service<Cart>()("Cart", {
  make: Effect.fnUntraced(function*({ start }: { readonly start: number }) {
    const distance = yield* Node.state(start)
    yield* Node.process(distance.update(n => n + 10))
    return { distance: distance.get }
  })
}) {}
class Rail extends Node.Service<Rail>()("Rail", {
  make: Effect.fnUntraced(function*() {
    const carts = yield* Node.group("Carts", Cart)
    yield* carts.spawn({ start: 0 })
    yield* Node.connect(Player.anyone.pressed(Pad.Add), () => carts.spawn({ start: 100 }))
    return {}
  })
}) {}

/** The rail goes round, so between two ticks a cart is on the circle and not on the line between two places on it. */
class Track extends Context.Service<Track, { readonly radius: number }>()("Track") {}
const on = (radius: number, distance: number) => ({ x: radius * Math.cos(distance / 20), y: radius * Math.sin(distance / 20), angle: distance / 20 })

class CartView extends Node.Service<CartView>()("CartView", {
  make: Effect.fnUntraced(function*(cart: Node.Observed<typeof Cart>) {
    const { radius } = yield* Track
    yield* Node2D.bind(Effect.map(Node.between(cart.distance), n => n < 50 || n >= 100 ? on(radius, n) : undefined))
    yield* Draw2D.Circle.add("Body", { x: 0, y: 0, radius: 1, fill: "red" })
    yield* Lamp.add("Lamp")
    return { pose: Node2D.pose }
  })
}) {}
class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: Effect.fnUntraced(function*() {
    yield* Node2D.place({ x: 5, y: 0 })
    yield* Draw2D.Rect.add("Light", { x: 0, y: 0, width: 1, height: 1, fill: "white" })
    return { pose: Node2D.pose }
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    yield* Draw2D.bounds("everywhere")
    const match = yield* Session.add("Match", Node.simulation(Rail, { input: [Pad] }))
    yield* Effect.provideService(Node.follow(Cart, CartView, { in: match }), Track, { radius: 100 })
  })
}) {}
const PageView = Browser.surface(Page, { size: [320, 180] })

const spots = (nodes: readonly Canvas.Node[], above: Node2D.Pose = { x: 0, y: 0, angle: 0 }): readonly (readonly [string, Node2D.Pose])[] =>
  nodes.flatMap(node => {
    if (node._tag !== "Group") return [[node._tag, above] as const]
    const m = node.transform
    return spots(node.children, m ? Node2D.compose(above, { x: m[6], y: m[7], angle: Math.atan2(m[1], m[0]) }) : above)
  })
const near = ({ x, y, angle }: Node2D.Pose) =>
  ({ x: expect.closeTo(x, 6), y: expect.closeTo(y, 6), angle: expect.closeTo(Math.atan2(Math.sin(angle), Math.cos(angle)), 6) })
const run = <A, E>(effect: Effect.Effect<A, E, any>) => Effect.runPromise(Effect.scoped(effect) as Effect.Effect<A, E>)

describe("a node that is where an Effect says", () => {
  const inPage = (test: (story: Story.Local<any>, drawn: (alpha?: number) => ReturnType<typeof spots>) => Effect.Effect<unknown, any, any>) =>
    run(Effect.gen(function*() {
      const story = yield* Story.run(PageView).pipe(Effect.provide(Input.layer(PadKeys)))
      yield* story.tick(2)
      yield* test(story as never, (alpha = 1) => spots(story.paint(PageView, { alpha }) as readonly Canvas.Node[]))
    }).pipe(Effect.provide(Canvas.layer)))

  it("moves with the display along its own way, and carries what is below it", () => inPage((story, drawn) => Effect.gen(function*() {
    const first = yield* story.look(CartView, cart => cart.pose)
    const at = Math.round(first!.angle * 20)
    for (const alpha of [0, 0.25, 1]) {
      const cart = on(100, at - 10 + 10 * alpha)
      expect(drawn(alpha)).toEqual([
        ["Circle", near(cart)], ["Rect", near(Node2D.compose(cart, { x: 5, y: 0, angle: 0 }))]
      ])
    }
    // Whoever asks it gets where it is as of the last tick.
    expect(first).toEqual(near(on(100, at)))
    expect(yield* story.look(Lamp, lamp => lamp.pose)).toEqual(near(Node2D.compose(first!, { x: 5, y: 0, angle: 0 })))
  })))

  it("is not drawn while it is nowhere, with all that is below it", () => inPage((story, drawn) => Effect.gen(function*() {
    yield* story.tick(3)
    expect(drawn()).toEqual([])
    yield* story.press(0, Pad.Add)
    // One that joined later is given the same as the first one.
    expect(drawn()).toHaveLength(2)
    expect(Math.hypot(drawn()[0]![1].x, drawn()[0]![1].y)).toBeCloseTo(100, 6)
    yield* story.tick(8)
    expect(drawn()).toHaveLength(4)
  })))

  it("can be where another node is, of the game or of the page", () => {
    class Raft extends Node.Service<Raft>()("Raft", {
      make: Effect.fnUntraced(function*() {
        const at = yield* Node2D.place({ x: 0, y: 30 })
        yield* Node.process(at.update(pose => ({ ...pose, x: pose.x + 10 })))
        return { me: yield* Node.self }
      })
    }) {}
    class Bay extends Node.Service<Bay>()("Bay", {
      make: () => Effect.map(Raft.add("Raft"), raft => ({ raft: raft.me }))
    }) {}
    class Ring extends Node.Service<Ring>()("Ring", {
      make: Effect.fnUntraced(function*({ target }: { readonly target: Node.Ref }) {
        yield* Node2D.bind(Node2D.poseOf(target))
        yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" })
      })
    }) {}
    class BayView extends Node.Service<BayView>()("BayView", {
      make: ({ raft }: Node.Observed<typeof Bay>) => Ring.add("Ring", { target: raft })
    }) {}
    class Post extends Node.Service<Post>()("Post", {
      make: () => Effect.andThen(Node2D.place({ x: 5, y: 60 }), Node.self)
    }) {}
    class Shore extends Node.Service<Shore>()("Shore", {
      make: Effect.fnUntraced(function*() {
        yield* Node.follow(Bay, BayView, { in: yield* Session.add("Bay", Node.simulation(Bay)) })
        yield* Ring.add("Ring", { target: yield* Post.add("Post") })
      })
    }) {}
    const view = Browser.surface(Shore, { size: [320, 180] })
    return run(Effect.gen(function*() {
      const story = yield* Story.run(view)
      yield* story.tick(3)
      const drawn = (alpha: number) => spots(story.paint(view, { alpha }) as readonly Canvas.Node[]).map(([, at]) => at)
      const raft = drawn(1)[0]!.x
      expect(drawn(1)).toEqual([{ x: raft, y: 30 }, { x: 5, y: 60 }].map(at => near({ ...at, angle: 0 })))
      expect(raft).toBeGreaterThan(0)
      expect(drawn(0.5)[0]!.x).toBeCloseTo(raft - 5, 6)
    }).pipe(Effect.provide(Canvas.layer)))
  })

  it("can ask where its node is, which is where it would be without that place", () => run(Effect.gen(function*() {
    const drift = { lost: false }
    class Leaf extends Node.Service<Leaf>()("Leaf", {
      make: Effect.fnUntraced(function*() {
        yield* Node2D.bind(Effect.map(Node2D.pose, ({ x, y }) => {
          if (drift.lost) throw new Error("lost")
          return { x: x / 10, y: y / 10 }
        }))
        yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" })
      })
    }) {}
    class Branch extends Node.Service<Branch>()("Branch", {
      make: () => Effect.andThen(Node2D.place({ x: 20, y: 30 }), Leaf.add("Leaf"))
    }) {}
    const view = Browser.surface(Branch, { size: [320, 180] }), story = yield* Story.run(view)
    const drawn = () => spots(story.paint(view) as readonly Canvas.Node[]).map(([, at]) => at)
    expect(drawn()).toEqual([near({ x: 22, y: 33, angle: 0 })])
    drift.lost = true
    expect(drawn).toThrow()
    // It is asked again after it failed.
    drift.lost = false
    expect(drawn()).toEqual([near({ x: 22, y: 33, angle: 0 })])
  }).pipe(Effect.provide(Canvas.layer))))

  it("can ask that in space too", () => run(Effect.gen(function*() {
    class Leaf extends Node.Service<Leaf>()("Leaf", {
      make: () => Effect.andThen(Node3D.bind(Effect.map(Node3D.pose, ({ x, y, z }) => ({ x: x / 10, y: y / 10, z: z / 10 }))), Draw3D.Box.add("Dot", {}))
    }) {}
    class Branch extends Node.Service<Branch>()("Branch", {
      make: () => Effect.andThen(Node3D.place({ x: 20, y: 30, z: 40 }), Leaf.add("Leaf"))
    }) {}
    const view = Browser.surface(Branch, { size: [100, 100] }), story = yield* Story.run(view)
    expect(story.paint(view)).toMatchObject([{ props: { position: [20, 30, 40] }, children: [{ props: { position: [2, 3, 4] } }] }])
  }).pipe(Effect.provide(Three.layer))))

  it("has one place, and is part of a page", () => run(Effect.gen(function*() {
    const at = Effect.succeed({ x: 0, y: 0 })
    class Twice extends Node.Service<Twice>()("Twice", {
      make: () => Effect.andThen(Node2D.place({ x: 0, y: 0 }), Node2D.bind(at))
    }) {}
    const twice = yield* Effect.exit(Story.run(Browser.node(Twice, h => h.div())))
    expect(Exit.isFailure(twice) && String(twice.cause)).toMatch(/Twice has a place already/)
    class InGame extends Node.Service<InGame>()("InGame", { make: () => Node2D.bind(at) as Effect.Effect<void> }) {}
    const inGame = yield* Effect.exit(Session.run(Node.simulation(InGame)))
    expect(Exit.isFailure(inGame) && String(inGame.cause)).toMatch(/only a page can do this/)
  })))
})

it("turns in space, and a camera can be on it", () => run(Effect.gen(function*() {
  const turned = Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2)
  class Eye extends Node.Service<Eye>()("Eye", {
    make: Effect.fnUntraced(function*() {
      const angle = yield* Node.state(false)
      yield* Node.frame(() => angle.set(true))
      yield* Node3D.bind(Effect.map(angle.get, on => on ? { x: 1, y: 2, z: 3, rotation: turned } : { x: 1, y: 2, z: 3 }))
      yield* Draw3D.Camera.add("Camera", {})
      yield* Draw3D.Box.add("Lens", {})
    })
  }) {}
  const EyeView = Browser.surface(Eye, { size: [100, 100] })
  const story = yield* Story.run(EyeView)
  const camera = () => (story.paint(EyeView) as readonly Three.Node[]).map(node => [node._tag, node._tag === "Layer" ? undefined : node.props])
  const at = (rotation: Quat.Quat) => ({ position: [1, 2, 3], quaternion: Quat.toTuple(rotation).map(n => expect.closeTo(n, 6)) })
  expect(camera()).toMatchObject([["Camera", at(Quat.identity)], ["Group", at(Quat.identity)]])
  yield* story.display(1 / 60)
  expect(camera()).toMatchObject([["Camera", at(turned)], ["Group", at(turned)]])
}).pipe(Effect.provide(Three.layer))))
