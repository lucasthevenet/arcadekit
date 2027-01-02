/** A walk in the fog. A page knows a beast only while it is near its walker, and a beast never shows who it is after. */
import { Effect, Schema } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"

export const Walk = Input.actions("Walk", { X: Input.axis() })
export const WalkKeys = Input.bind(Walk, { X: [Input.keys("KeyA", "KeyD")] })
/** How far a walker sees, and from where on a beast is gone again. */
export const sight = { enter: 50, exit: 60 }

/** What a page can know of the moor: its own walker, and the beasts around that. */
export class Walker extends Node.Contract<Walker>()("Walker", { x: Schema.Finite }) {}
export class Beast extends Node.Contract<Beast>()("Beast", { name: Schema.String, x: Schema.Finite, y: Schema.Finite }) {}
export const MoorView = Replica.define({ name: "Moor", version: 2, input: Walk, nodes: [Walker, Beast] })

/** Whoever walks there sees themselves and nobody else. */
const WalkerRules = Node.implement(Walker, {
  make: Effect.gen(function*() {
    const { id, slot } = yield* Player.Me, x = yield* Node.state(slot * 1000)
    yield* Node.process(Effect.flatMap(Input.read(Walk), ({ X }) => x.update(x => x + X * 5)))
    yield* Replica.visibleTo(viewer => viewer.is(id))
    return { id, x: x.get }
  })
})
/** What lies in the light of a viewer. Whoever watches has no eyes on the moor. */
const lamp = Replica.perViewer(Effect.fnUntraced(function*(viewer) {
  const walker = (yield* Node.all(WalkerRules)).find(({ id }) => viewer.is(id))
  return walker ? Interest.radius({ x: yield* walker.x, y: 0 }, sight) : () => false
}))
const BeastRules = Node.implement(Beast, {
  make: Effect.fnUntraced(function*({ name, x, speed }: { readonly name: string; readonly x: number; readonly speed: number }) {
    const at = yield* Node.state(x), steps = yield* Node.state(0), y = 10
    yield* Node.process(Effect.andThen(at.update(x => x + speed), steps.update(n => n + 1)))
    yield* Replica.visibleTo(Effect.fnUntraced(function*(viewer, known) {
      const near = yield* lamp(viewer)
      return near({ x: yield* at.get, y }, known)
    }))
    return { name: Effect.succeed(name), x: at.get, y: Effect.succeed(y), steps: steps.get }
  })
})
export class Moor extends Node.Service<Moor>()("Moor", {
  props: Schema.Struct({ beasts: Schema.Array(Schema.Struct({ name: Schema.String, x: Schema.Finite, speed: Schema.Finite })) }),
  make: Effect.fnUntraced(function*({ beasts }) {
    yield* Player.each("Walkers", WalkerRules)
    yield* Effect.forEach(beasts, beast => BeastRules.add(beast.name, beast))
  })
}) {}
export const MoorGame = Node.simulation(Moor, { input: [Walk], players: 2 })
