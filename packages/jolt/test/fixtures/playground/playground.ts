/** A yard to try a 3D solver by hand: hills, stairs, crates, rocks, barrels, coins, a motor gate and a wrecking ball. */
import { Effect } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Quat, Vec2, Vec3 } from "arcadekit/math"
import { Body, Body3D, Joint, Shape } from "arcadekit/physics/3d"
import { hills } from "../../scene.ts"

export const Yard = Input.actions("Yard", {
  WalkX: Input.axis(), WalkZ: Input.axis(), Jump: Input.button(), Throw: Input.button(),
  /** The buttons of the page. */
  Left: Input.button(), Right: Input.button(), Up: Input.button(), Down: Input.button()
})
export const YardKeys = Input.bind(Yard, {
  WalkX: [Input.keys("ArrowLeft", "ArrowRight"), Input.keys("KeyA", "KeyD")],
  WalkZ: [Input.keys("ArrowUp", "ArrowDown"), Input.keys("KeyW", "KeyS")],
  Jump: [Input.key("Space")], Throw: [Input.key("KeyF")],
  Left: [], Right: [], Up: [], Down: []
})

/** The width of the paved square in the middle. The hills around it lie up to 2 m lower. */
export const plaza = 24
export const ground = hills(40, 2, 0.98)

export class Thing extends Node.Service<Thing>()("Thing", {
  make: Effect.fnUntraced(function*({ body: definition, at, color }: {
    readonly body: Body.Definition; readonly at: Body.Initial; readonly color: number
  }) {
    const body = yield* Body3D.make(definition, at)
    return { shape: definition.shape, dynamic: definition.kind === "dynamic", color, pose: body.pose.get, ref: yield* Node.self }
  })
}) {}

export class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    const body = yield* Body3D.make(Body.kinematic({ shape: Shape.capsule(1, 0.35) }), { x: 0, y: 1, z: 9 })
    const fall = yield* Node.state(0), facing = yield* Node.state<Vec2.Vec2>({ x: 0, y: -1 })
    const grounded = yield* Node.state(false)
    const balls = yield* Node.group("Balls", Thing)
    yield* Node.process(Effect.gen(function*() {
      const { WalkX, WalkZ, Left, Right, Up, Down } = yield* Input.read(Yard)
      const x = WalkX || Number(Right) - Number(Left), y = WalkZ || Number(Down) - Number(Up)
      const way = x || y ? Vec2.normalize({ x, y }) : Vec2.zero
      if (x || y) yield* facing.set(way)
      const down = (yield* fall.get) - 20 * (yield* Node.delta)
      const moved = yield* body.slide({ x: 6 * way.x, y: down, z: 6 * way.y }, {
        step: { height: 0.35, width: 0.2 }, maxSlope: 0.9, ...down <= 0 && { snap: 0.3 }
      })
      yield* grounded.set(moved.grounded)
      yield* fall.set(moved.grounded && down < 0 ? 0 : down)
    }))
    yield* Node.connect(Input.pressed(Yard.Jump), Effect.fnUntraced(function*() {
      if (yield* grounded.get) yield* fall.set(8)
    }))
    yield* Node.connect(Input.pressed(Yard.Throw), Effect.fnUntraced(function*() {
      const { x, y, z } = yield* body.pose.get, way = yield* facing.get
      yield* balls.spawn({
        body: Body.dynamic({ shape: Shape.sphere(0.25), density: 3000, ccd: true }), color: 0x24292e,
        at: { x: x + 0.8 * way.x, y: y + 0.4, z: z + 0.8 * way.y, vx: 18 * way.x, vy: 3, vz: 18 * way.y }
      })
    }))
    return { pose: body.pose.get, facing: facing.get, grounded: grounded.get }
  })
}) {}

const crate = Body.dynamic({ shape: Shape.box(1, 1, 1), density: 300 })
const barrel = Body.dynamic({ shape: Shape.cylinder(1.1, 0.4), density: 300 })
const coin = Body.dynamic({ shape: Shape.cylinder(0.05, 0.25), density: 2000 })
/** A rock with 16 corners on its flat side. */
const rock = Body.dynamic({ density: 800, shape: Shape.hull(Array.from({ length: 32 }, (_, i) => {
  const { x, y } = Vec2.fromAngle(i * Math.PI / 8), low = i < 16
  return { x: (low ? 0.6 : 0.4) * x, y: low ? -0.3 : 0.3, z: (low ? 0.6 : 0.4) * y }
})) })

export class Playground extends Node.Service<Playground>()("Playground", {
  make: Effect.fnUntraced(function*() {
    yield* Body3D.setup({ substeps: 2 })
    const things = yield* Node.group("Things", Thing)
    const put = (body: Body.Definition, at: Body.Initial, color: number) => things.spawn({ body, at, color })
    const place = (x: number, y: number, z: number) => ({ x, y, z })

    yield* put(Body.fixed({ shape: ground, friction: 0.8 }), place(0, -1, 0), 0x6f9f5a)
    yield* put(Body.fixed({ shape: Shape.box(plaza, 3, plaza), friction: 0.8 }), place(0, -1.5, 0), 0xc9bfa8)
    for (let i = 0; i < 6; i++) yield* put(Body.fixed({ shape: Shape.box(3, 0.3 * (i + 1), 0.8) }), place(-9, 0.15 * (i + 1), 3 - 0.8 * i), 0x9a8f7c)
    yield* put(Body.fixed({ shape: Shape.box(3, 1.8, 4) }), place(-9, 0.9, -3.4), 0x9a8f7c)

    for (let row = 0; row < 5; row++) for (let i = 0; i < 6 - row; i++) {
      yield* put(crate, place(-2.5 + i + row / 2, 0.5 + row, -7), 0xd08a45)
    }
    for (let i = 0; i < 6; i++) yield* put(barrel, place(6 + i % 3, 0.55 + 1.1 * Math.floor(i / 3), 5), 0x3f77b5)
    for (let i = 0; i < 6; i++) yield* put(rock, { ...place(-22 + 3 * i, 6, -20), rotation: Quat.fromAxisAngle(Vec3.unitX, i) }, 0x8a8f98)
    for (let i = 0; i < 12; i++) yield* put(coin, { ...place(-9 + 1.6 * i, 5, -15), rotation: Quat.fromAxisAngle(Vec3.unitZ, i) }, 0xf5c542)

    // The gate turns by a motor from one limit to the other.
    const post = yield* put(Body.fixed({ shape: Shape.cylinder(2, 0.2) }), place(3, 1, 1), 0x4d4d4d)
    const gate = yield* put(Body.dynamic({
      shape: Shape.box(3, 1.2, 0.15), density: 200, canSleep: false,
      joints: [Joint.revolute({
        parent: Body3D.entity(post.ref), anchor: place(-1.8, 0, 0), axis: Vec3.unitY, limits: [-1.5, 0], motor: { speed: -2, factor: 1000 }
      })]
    }), place(4.8, 1, 1), 0xc0453e)

    const hook = yield* put(Body.fixed({ shape: Shape.box(0.5, 0.5, 0.5) }), place(-2, 7, -1.5), 0x4d4d4d)
    yield* put(Body.dynamic({
      shape: Shape.sphere(0.7), density: 2000, canSleep: false,
      joints: [Joint.spherical({ parent: Body3D.entity(hook.ref), anchor: place(0, 5.5, 0) })]
    }), { ...place(-2, 1.5, -1.5), vx: 5 }, 0x31343a)

    yield* Player.each("Heroes", Hero)
    return { things: Node.all(Thing), heroes: Node.all(Hero), gate: gate.pose }
  })
}) {}

export const PlaygroundGame = Node.simulation(Playground, { input: [Yard] })
