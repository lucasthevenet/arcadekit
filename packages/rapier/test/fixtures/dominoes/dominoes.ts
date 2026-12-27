import { Effect } from "effect"
import { Input, Message, Node, Player } from "arcadekit"
import { Component, Field, Prefab, Query, World } from "arcadekit/ecs"
import { Body, Physics3D, Shape } from "arcadekit/physics/3d"
import { Quat, Scalar, Vec3 } from "arcadekit/math"

// Dimensions in metres. Each 5 cm domino weighs 10 g at this density.
export const size = Vec3.make(0.008, 0.05, 0.025)
export const board = Vec3.make(0.54, 0.016, 0.3)
export const physics = Physics3D.define({ lengthUnit: size.y, substeps: 2 })
const tile = Body.dynamic({ shape: Shape.box(size.x, size.y, size.z), density: 1000, friction: 0.75 })
const floor = Body.fixed({ shape: Shape.box(board.x, board.y, board.z), friction: 0.85 })
// A sideways tap 2 cm above the centre produces both linear and angular impulse.
const tap = Vec3.make(0.0015, 0, 0)
const push = Body.motion(tap, Vec3.cross(Vec3.make(0, 0.02, 0), tap))
const Order = Component.struct("Order", { index: Field.u8() })
const Domino = Prefab.make("Domino", { ...Body.parts, order: Order })
export const tiles = Query.make({ read: { pose: Body.Pose, order: Order } })

// Three straights joined by two semicircles. Local X points down the track.
function track() {
  const path: Body.Pose[] = []
  function place(x: number, z: number, yaw: number) {
    path.push(Body.pose(Vec3.make(x, size.y / 2, z), Quat.fromAxisAngle(Vec3.unitY, yaw)))
  }
  const gap = 0.023, radius = gap * 7 / Math.PI
  for (let row = 0; row < 3; row++) {
    const sign = row === 1 ? -1 : 1
    const z = (row - 1) * 2 * radius
    const yaw = row === 1 ? -Math.PI : 0
    for (let i = -7; i <= 7; i++) place(sign * i * gap, z, yaw)
    if (row === 2) break
    for (let i = 1; i < 7; i++) {
      const a = Math.PI * i / 7
      place(sign * (7 * gap + radius * Scalar.sin(a)), z + radius * (1 - Scalar.cos(a)), yaw - sign * a)
    }
  }
  return path
}
const start = track()
export const count = start.length
const ready = { running: false, elapsed: 0, fallen: 0, impacts: 0 }
class Started extends Message.make("Started") {}
class Reset extends Message.make("Reset") {}

/** Space or a tap on the board tips the first tile, and R stands them all up again. */
export const Tabletop = Input.actions("Dominoes", {
  Push: Input.button(),
  Reset: Input.button()
})
export const TabletopKeys = Input.bind(Tabletop, {
  Push: [Input.key("Space"), Input.pointerDown()],
  Reset: [Input.key("KeyR")]
})

const Table = World.define({ ...physics, components: [...physics.components, Order] })
type Writer = World.Writer<typeof physics.components[number] | typeof Order, Physics3D.FrameResource>

const lay = (table: Writer): undefined => {
  table.spawn(Body.prefab, Body.at(floor, Vec3.make(0, -board.y / 2, 0)))
  start.forEach((pose, index) => {
    table.spawn(Domino, { body: tile, pose, velocity: Body.motion(), impulse: Body.motion(), order: { index } })
  })
}
const tip = (table: Writer): undefined => {
  const first = table.rows(tiles)[0]!.entity
  table.set(first, Body.Impulse, push)
}
const stand = (table: Writer): undefined => {
  for (const { entity, order } of table.rows(tiles)) {
    table.set(entity, Body.Pose, start[order.index]!)
    table.set(entity, Body.Velocity, Body.motion())
    table.set(entity, Body.Impulse, Body.motion())
  }
}

/** The tiles are a crowd that a solver moves, so they live in a world. The node counts how the run goes. */
export class DominoRun extends Node.Service<DominoRun>()("DominoRun", {
  make: Effect.fnUntraced(function*() {
    const table = yield* World.add("Table", Table, lay)
    const run = yield* Node.state(ready)
    yield* Node.connect(Player.anyone.pressed(Tabletop.Push), Effect.fnUntraced(function*() {
      if ((yield* run.get).running) return
      yield* table.change(tip)
      yield* run.update(now => ({ ...now, running: true }))
      yield* Node.announce(new Started())
    }))
    yield* Node.connect(Player.anyone.pressed(Tabletop.Reset), Effect.fnUntraced(function*() {
      yield* table.change(stand)
      yield* run.set(ready)
      yield* Node.announce(new Reset())
    }))
    yield* Node.process(Effect.gen(function*() {
      const now = yield* run.get
      if (!now.running || now.fallen === count) return
      const view = yield* table.view
      let fallen = 0, impacts = now.impacts
      for (const { pose: { qx, qz } } of view.rows(tiles)) {
        // Y component of the tile's rotated up vector.
        if (1 - 2 * (qx * qx + qz * qz) < 0.7) fallen++
      }
      for (const contact of view.resource(physics.frame).contacts) {
        if (contact.phase === "begin" && contact.a.index !== 0) impacts++
      }
      yield* run.set({ running: true, fallen, impacts, elapsed: now.elapsed + 1 })
    }))
    return {
      table: table.view, run: run.get,
      /** All there is to draw. */
      tiles: Effect.map(table.view, view => view.rows(tiles))
    }
  })
}) {}

export const DominoRunGame = Node.simulation(DominoRun, { input: [Tabletop], emits: [Started, Reset] })
