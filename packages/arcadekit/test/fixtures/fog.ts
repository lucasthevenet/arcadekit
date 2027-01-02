/** A walk in the fog. A page knows a beast only while it is near its walker, and a beast never shows who it is after. */
import { Effect, Option, Schema } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"
import { MoorView, Walk } from "./fog-contract.ts"

/** How far a walker sees, and from where on a beast is gone again. */
export const sight = { enter: 50, exit: 60 }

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

export const seen = Replica.implement(MoorView, MoorGame, {
  shared: () => null,
  owner: ({ of }) => Effect.gen(function*() {
    const me = yield* of((yield* Player.Me).id)
    return Option.isNone(me) ? 0 : (yield* me.value.at).x
  }),
  entities: {
    from: ({ beasts }) => Effect.forEach(beasts, ({ name, at }) => Effect.map(at, at => ({ name, at }))),
    id: ({ name }) => name,
    value: ({ at }) => at
  },
  // A spectator has no eyes on the moor, because `Interest.player` lets nothing through for one.
  interest: ({ of }) => Interest.player(Effect.gen(function*() {
    const me = yield* of((yield* Player.Me).id)
    if (Option.isNone(me)) return Interest.none
    return Interest.by(({ at }) => at, Interest.radius(yield* me.value.at, sight))
  }))
})
