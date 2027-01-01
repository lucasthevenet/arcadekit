/** A walk in the fog. A page knows a beast only while it is near its walker, and a beast never shows who it is after. */
import { Effect, Option, Schema } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"

export const Walk = Input.actions("Walk", { X: Input.axis() })
export const WalkKeys = Input.bind(Walk, { X: [Input.keys("KeyA", "KeyD")] })
/** How far a walker sees, and from where on a beast is gone again. */
export const sight = { enter: 50, exit: 60 }

const spot = { x: Schema.Finite, y: Schema.Finite }

class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const { id, slot } = yield* Player.Me, x = yield* Node.state(slot * 1000)
    yield* Node.process(Effect.flatMap(Input.read(Walk), ({ X }) => x.update(x => x + X * 5)))
    return { id, at: Effect.map(x.get, x => ({ x, y: 0 })) }
  })
}) {}
class Beast extends Node.Service<Beast>()("Beast", {
  make: Effect.fnUntraced(function*({ name, x, speed }: { readonly name: string; readonly x: number; readonly speed: number }) {
    const at = yield* Node.state(x), steps = yield* Node.state(0)
    yield* Node.process(Effect.andThen(at.update(x => x + speed), steps.update(n => n + 1)))
    return { name, steps: steps.get, at: Effect.map(at.get, x => ({ x, y: 10 })) }
  })
}) {}
export class Moor extends Node.Service<Moor>()("Moor", {
  props: Schema.Struct({ beasts: Schema.Array(Schema.Struct({ name: Schema.String, x: Schema.Finite, speed: Schema.Finite })) }),
  make: Effect.fnUntraced(function*({ beasts }) {
    const walkers = yield* Player.each("Walkers", Walker)
    const all = yield* Effect.forEach(beasts, beast => Beast.add(beast.name, beast))
    return { walkers: walkers.all, of: walkers.of, beasts: all }
  })
}) {}
export const MoorGame = Node.simulation(Moor, { input: [Walk], players: 2 })

export const MoorView = Replica.define({
  name: "Moor", version: 1, input: Walk, shared: Schema.Null, owner: Schema.Finite, entity: Schema.Struct(spot)
})
export const seen = MoorView.project(MoorGame, {
  shared: () => null,
  owner: ({ read }, { member }) => read(({ of }) => Effect.flatMap(of(member), Option.match({
    onNone: () => Effect.succeed(0), onSome: ({ at }) => Effect.map(at, ({ x }) => x)
  }))),
  entities: ({ read }) => read(({ beasts }) => Effect.forEach(beasts, ({ name, at }) => Effect.map(at, at => ({ name, at })))),
  id: ({ name }) => name, entity: ({ at }) => at,
  interest({ read }, member) {
    // Whoever watches has no eyes on the moor.
    if (member === null) return () => false
    const near = Interest.radius(read(({ of }) => Effect.flatMap(of(member), Option.match({
      onNone: () => Effect.succeed({ x: Infinity, y: 0 }), onSome: ({ at }) => at
    }))), sight)
    return ({ at }, known) => near(at, known)
  }
})
