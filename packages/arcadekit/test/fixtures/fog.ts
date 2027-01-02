/** A walk in the fog. A page knows a beast only while it is near its walker, and a beast never shows who it is after. */
import { Effect, Option, Schema } from "effect"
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

class WalkerRules extends Node.Service<WalkerRules>()("WalkerRules", {
  make: Effect.gen(function*() {
    const { id, slot } = yield* Player.Me, x = yield* Node.state(slot * 1000)
    yield* Node.process(Effect.flatMap(Input.read(Walk), ({ X }) => x.update(x => x + X * 5)))
    return { id, at: Effect.map(x.get, x => ({ x, y: 0 })) }
  })
}) {}
class BeastRules extends Node.Service<BeastRules>()("BeastRules", {
  make: Effect.fnUntraced(function*({ name, x, speed }: { readonly name: string; readonly x: number; readonly speed: number }) {
    const at = yield* Node.state(x), steps = yield* Node.state(0)
    yield* Node.process(Effect.andThen(at.update(x => x + speed), steps.update(n => n + 1)))
    return { name, steps: steps.get, at: Effect.map(at.get, x => ({ x, y: 10 })) }
  })
}) {}
export class Moor extends Node.Service<Moor>()("Moor", {
  props: Schema.Struct({ beasts: Schema.Array(Schema.Struct({ name: Schema.String, x: Schema.Finite, speed: Schema.Finite })) }),
  make: Effect.fnUntraced(function*({ beasts }) {
    const walkers = yield* Player.each("Walkers", WalkerRules)
    yield* Effect.forEach(beasts, beast => BeastRules.add(beast.name, beast))
    return { of: walkers.of }
  })
}) {}
export const MoorGame = Node.simulation(Moor, { input: [Walk], players: 2 })

/** What lies in the light of a viewer. Whoever watches has no eyes on the moor. */
const lamp = Replica.perViewer(Effect.fnUntraced(function*({ player }) {
  const walker = player && Option.getOrUndefined(yield* (yield* Moor).of(player.id))
  return walker ? Interest.radius(yield* walker.at, sight) : () => false
}))
export const seen = MoorView.project(MoorGame, [
  Replica.implement(Walker, WalkerRules, ({ id, at }, viewer) => viewer.is(id) ? { x: Effect.map(at, ({ x }) => x) } : null),
  Replica.implement(Beast, BeastRules, Effect.fnUntraced(function*({ name, at }, viewer, known) {
    const near = yield* lamp(viewer), spot = yield* at
    return near(spot, known) ? { name, ...spot } : null
  }))
])
