/** Drones that fly in circles, each with two rotors that turn. It is a game in space without any physics. */
import { Effect } from "effect"
import { Input, Node, Node3D } from "arcadekit"
import { Quat, Scalar, Vec3 } from "arcadekit/math"

export const Stick = Input.actions("Drones", {
  Fire: Input.button(), Drop: Input.button()
})
export const StickKeys = Input.bind(Stick, { Fire: [Input.key("KeyF")], Drop: [Input.key("KeyX")] })

export class Rotor extends Node.Service<Rotor>()("Rotor", {
  make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
    const place = yield* Node3D.place({ x, y: 0.3, z: 0 }), angle = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* angle.update(angle => angle + 0.4)
      const turned = Quat.fromAxisAngle(Vec3.unitY, yield* angle.get)
      yield* place.update(pose => ({ ...pose, rotation: turned }))
    }))
  })
}) {}

const circle = 6
/** Where a drone is this far around, looking along its way. */
const around = (turn: number): Node3D.Pose => ({
  x: circle * Scalar.cos(turn), y: 1, z: circle * Scalar.sin(turn), rotation: Quat.fromAxisAngle(Vec3.unitY, Math.PI - turn)
})

export class Drone extends Node.Service<Drone>()("Drone", {
  make: Effect.fnUntraced(function*({ start }: { readonly start: number }) {
    const place = yield* Node3D.place(around(start)), turn = yield* Node.state(start)
    const speed = yield* Node.state(0), fired = yield* Node.signal()
    yield* Rotor.add("Left", { x: -0.7 })
    yield* Rotor.add("Right", { x: 0.7 })
    yield* Node.process(Effect.gen(function*() {
      yield* speed.update(now => Math.min(1, now + 0.125))
      const by = (yield* speed.get) / 100
      yield* turn.update(turn => turn + by)
      yield* place.set(around(yield* turn.get))
    }))
    return { start, speed: speed.get, fired, fire: fired.emit() }
  })
}) {}

export class Swarm extends Node.Service<Swarm>()("Swarm", {
  make: Effect.fnUntraced(function*({ size }: { readonly size: number }) {
    const drones = yield* Node.group("Drones", Drone)
    for (let i = 0; i < size; i++) yield* drones.spawn({ start: i * 0.6 })
    const first = Effect.map(drones.all, all => all.slice(0, 1))
    yield* Node.connect(Input.pressed(Stick.Fire), () => Effect.flatMap(first, all => Effect.forEach(all, one => one.fire)))
    yield* Node.connect(Input.pressed(Stick.Drop), () => Effect.flatMap(first, all =>
      Effect.forEach(all, ({ start }) => drones.free(one => one.start === start))))
    return { count: Effect.map(drones.all, all => all.length) }
  })
}) {}

export const Drones = Node.simulation(Swarm, { input: [Stick], players: 1 })
