import { Effect, Schema } from "effect"
import { Actions, Message, Event, Scene } from "arcadekit"
import { Component, Field, Prefab, Query, World } from "arcadekit/ecs"
import { Body, Physics3D, Shape } from "arcadekit/physics/3d"
import { Quat, Scalar, Vec3 } from "arcadekit/math"

// Dimensions in metres. Each 5 cm domino weighs 10 g at this density.
export const size = Vec3.make(0.008, 0.05, 0.025)
export const board = Vec3.make(0.54, 0.016, 0.3)
export const settings = Physics3D.define({ lengthUnit: size.y, substeps: 2 })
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
class Started extends Event.make("Started") {}
class Reset extends Event.make("Reset") {}
export class Push extends Message.player("Push") {}
export class Restart extends Message.player("Restart") {}

/** Space or a tap on the board tips the first tile, and R stands them all up again. */
export const Tabletop = Actions.actions("dominoes", {
  push: Actions.button([Actions.key("Space"), Actions.press({ surface: true })]),
  reset: Actions.button([Actions.key("KeyR")])
})

export const dominoes = Effect.gen(function*() {
  const physics = yield* Physics3D.Engine
  const world = World.define({ ...physics, components: [...physics.components, Order] })
  type Table = World.Writer<typeof physics.components[number] | typeof Order, Physics3D.FrameResource>

  const DominoRun = Scene.simulation({
    name: "DominoRun", world, input: Tabletop, messages: [Push, Restart], events: [Started, Reset],
    model: Schema.Struct({ running: Schema.Boolean, elapsed: Schema.Int, fallen: Schema.Int, impacts: Schema.Int })
  })

  // The keys and the page's buttons play by the same two rules.
  const tip = (table: Table): undefined => {
    const first = table.rows(tiles)[0]!.entity
    table.set(first, Body.Impulse, push)
  }
  const stand = (table: Table): undefined => {
    for (const { entity, order } of table.rows(tiles)) {
      table.set(entity, Body.Pose, start[order.index]!)
      table.set(entity, Body.Velocity, Body.motion())
      table.set(entity, Body.Impulse, Body.motion())
    }
  }

  const DominoRunLogic = DominoRun.logic({
    init: ({ world: table }) => {
      table.spawn(Body.prefab, Body.at(floor, Vec3.make(0, -board.y / 2, 0)))
      start.forEach((pose, index) => {
        table.spawn(Domino, { body: tile, pose, velocity: Body.motion(), impulse: Body.motion(), order: { index } })
      })
      return ready
    },
    update: {
      Push: $ => $.model.running ? $ : $.write(tip).evolve({ running: true }).emit(new Started()),
      Restart: $ => $.write(stand).set(ready).emit(new Reset())
    },
    press: {
      push: $ => $.model.running ? $ : $.write(tip).evolve({ running: true }).emit(new Started()),
      reset: $ => $.write(stand).set(ready).emit(new Reset())
    },
    step: $ => {
      const { model, world: table } = $
      if (!model.running || model.fallen === count) return $
      let fallen = 0, impacts = model.impacts
      for (const { pose: { qx, qz } } of table.rows(tiles)) {
        // Y component of the tile's rotated up vector.
        if (1 - 2 * (qx * qx + qz * qz) < 0.7) fallen++
      }
      for (const contact of table.resource(physics.frame).contacts) {
        if (contact.phase === "begin" && contact.a.index !== 0) impacts++
      }
      return $.set({ running: true, fallen, impacts, elapsed: model.elapsed + 1 })
    }
  })
  return { DominoRun, DominoRunLogic, physics }
})
