import { Effect, Option, Schema } from "effect"
import { Input, Node, type Player } from "arcadekit"
import { Body, Body2D, Groups, Joint, Shape } from "arcadekit/physics/2d"

export const Hike = Input.actions("Hike", {
  Walk: Input.axis([Input.keys("ArrowLeft", "ArrowRight"), Input.keys("KeyA", "KeyD")]),
  /** An on-screen button is held or let go, which the walk reads beside the keys. */
  Steer: Input.choice({ by: Schema.Literals([-1, 0, 1]) })
})
export const platforms = [[0, 3, 0], [3, 5, .2], [5, 10, .4]] as const
export const pin = { x: 8, y: 3.2 }

class Platform extends Node.Service<Platform>()("Platform", {
  make: ({ from, to, top }: { readonly from: number; readonly to: number; readonly top: number }) =>
    Effect.asVoid(Body2D.make(
      Body.fixed({ shape: Shape.box(to - from, 1), groups: Groups.make(1) }), { x: (from + to) / 2, y: top - .5 }
    ))
}) {}

export class Hiker extends Node.Service<Hiker>()("Hiker", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const body = yield* Body2D.make(Body.kinematic({ shape: Shape.box(.58, .9) }), { x: 1, y: .46 })
    /** The way the held on-screen button points, or 0. */
    const steer = yield* Node.state<-1 | 0 | 1>(0)
    const way = yield* Node.state(0)
    yield* Node.connect(Node.pressed(Hike.Steer, player), ({ by }) => steer.set(by))
    yield* Node.process(Effect.gen(function*() {
      const { Walk } = yield* Node.input(Hike, player)
      yield* way.set(Walk || (yield* steer.get))
      const dt = yield* Node.delta, { x } = yield* body.pose.get
      const step = Math.min(9.6 - x, Math.max(.4 - x, (yield* way.get) * 3.5 * dt))
      // Sliding follows the steps. The velocity-driven body can still push the bell.
      yield* body.slide({ x: step / dt, y: -.04 / dt }, {
        groups: Groups.make(1, 1), step: { height: .25, width: .15 }, snap: .3
      })
    }))
    return { pose: body.pose.get, way: way.get }
  })
}) {}

class Pin extends Node.Service<Pin>()("Pin", {
  make: Effect.fnUntraced(function*() {
    yield* Body2D.make(Body.fixed({ shape: Shape.circle(.1) }), pin)
    return { ref: yield* Node.self }
  })
}) {}

export class Bell extends Node.Service<Bell>()("Bell", {
  make: Effect.fnUntraced(function*() {
    const { ref } = yield* Pin.add("Pin")
    const body = yield* Body2D.make(Body.dynamic({
      shape: Shape.circle(.37), groups: Groups.make(2), angularDamping: .45,
      joints: [Joint.revolute({ parent: Body2D.entity(ref), anchor: { x: 0, y: 2 } })]
    }), { x: pin.x, y: pin.y - 2 })
    const rings = yield* Node.state(0)
    yield* Node.connect(body.entered, Effect.fnUntraced(function*(other) {
      if (Option.isSome(yield* Node.part(other, Hiker))) yield* rings.update(n => n + 1)
    }))
    return { pose: body.pose.get, rings: rings.get }
  })
}) {}

export class BellWalk extends Node.Service<BellWalk>()("BellWalk", {
  make: Effect.fnUntraced(function*() {
    yield* Body2D.setup({ substeps: 2 })
    const ledges = yield* Node.group("Platforms", Platform)
    for (const [from, to, top] of platforms) yield* ledges.spawn({ from, to, top })
    const bell = yield* Bell.add("Bell")
    const hikers = yield* Node.group("Hikers", Hiker)
    yield* Node.connect(Node.joined, player => hikers.spawn({ player }))
    return { rings: bell.rings }
  })
}) {}

export const BellWalkGame = Node.simulation(BellWalk, { input: [Hike] })
