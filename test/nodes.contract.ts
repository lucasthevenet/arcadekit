import { Effect, type Layer, Schema } from "effect"
import { Input, Message, Node, Node2D, type Player, Session } from "arcadekit"
import { Body, Body2D, type Physics2D, Shape } from "arcadekit/physics/2d"

const Pad = Input.actions("Pad", {
  Move: Input.axis([Input.keys("KeyA", "KeyD")]), Fire: Input.button([Input.key("Space")]),
  Pick: Input.choice({ slot: Schema.Int })
})
class Boom extends Message.make("Boom", { size: Schema.Int }) {}
class Award extends Message.authority("Award", { points: Schema.Int }) {}

class Arena extends Node.Contract<Arena, { readonly shake: (by: number) => Effect.Effect<void> }>()("Arena") {}

class Gun extends Node.Service<Gun>()("Gun", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    yield* Node.connect(Node.pressed(Pad.Fire, player), () => Effect.flatMap(Arena, arena => arena.shake(1)))
    yield* Node.connect(Node.pressed(Pad.Pick, player), choice => {
      const slot: number = choice.slot
      // @ts-expect-error the choice has no such data
      void choice.size
      return Effect.succeed(slot)
    })
    yield* Node.process(Effect.gen(function*() {
      const { Move, Fire } = yield* Node.input(Pad, player)
      const move: number = Move, fire: boolean = Fire
      return [move, fire]
    }))
    return { aim: Node2D.pose }
  })
}) {}

const arena = Node.implement(Arena, {
  make: Effect.fnUntraced(function*({ size }: { readonly size: number }) {
    const guns = yield* Node.group("Guns", Gun)
    yield* Node.connect(Node.joined, player => guns.spawn({ player }))
    // @ts-expect-error a gun needs a player
    yield* Node.connect(Node.joined, () => guns.spawn())
    return { shake: by => Effect.asVoid(Effect.succeed(by * size)), guns: guns.all }
  })
})

// A game lists the input, and then nothing is left to ask for.
export const game = Session.local(Node.simulation(arena, { input: [Pad] }), { props: { size: 3 } })
// @ts-expect-error the root needs its props
Session.local(Node.simulation(arena, { input: [Pad] }))
// @ts-expect-error the game does not list the actions its nodes read
Session.local(Node.simulation(arena), { props: { size: 3 } })
// @ts-expect-error a gun alone has no arena above it
Session.local(Node.simulation(Gun, { input: [Pad] }), { props: { player: "0" as Player.Id } })

const Eager = Node.implement(Node.Contract<{ readonly Eager: true }, void>()("Eager"), {
  // `make` runs before the nodes above are ready.
  make: () => Effect.flatMap(Arena, arena => arena.shake(1))
})
Node.implement(Arena, {
  make: Effect.fnUntraced(function*() {
    yield* Eager.add("Eager")
    return { shake: () => Effect.void }
  })
}) satisfies { readonly make: (props: {}) => Effect.Effect<unknown, never, Arena | Node.Current | Node.Making> }

const Loud = Node.implement(Node.Contract<{ readonly Loud: true }, void>()("Loud"), {
  make: Effect.fnUntraced(function*() {
    yield* Node.after("1 second", Node.announce(new Boom({ size: 1 })))
    yield* Node.connect(Node.told(Award), ({ points }) => Effect.succeed(points + 1))
  })
})
Session.local(Node.simulation(Loud, { emits: [Boom], accepts: [Award] }))
// @ts-expect-error the game does not list what it announces
Session.local(Node.simulation(Loud, { accepts: [Award] }))
// @ts-expect-error the game does not list what it hears
Session.local(Node.simulation(Loud, { emits: [Boom] }))

const Ball = Node.implement(Node.Contract<{ readonly Ball: true }, void>()("Ball"), {
  make: Effect.fnUntraced(function*() {
    const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 })
    yield* Node.process(body.push({ x: 1 }))
    // @ts-expect-error a plane has no such direction
    yield* Node.process(body.push({ z: 1 }))
  })
})
declare const solver: Layer.Layer<Physics2D.Engine>
export const ran: Effect.Effect<void, Session.InvalidCheckpoint> = Effect.scoped(Effect.asVoid(Session.run(Session.local(Node.simulation(Ball))))).pipe(
  Effect.provide(solver)
)
// @ts-expect-error the program provides no solver
export const unsolved: Effect.Effect<void, Session.InvalidCheckpoint> = Effect.scoped(Effect.asVoid(Session.run(Session.local(Node.simulation(Ball)))))

const Handlers = Node.implement(Node.Contract<{ readonly Handlers: true }, void>()("Handlers"), {
  // Everything is declared while the node is made. A handler can only act.
  make: () => Node.process(Node.state(0))
})
// @ts-expect-error a handler declares state
Session.local(Node.simulation(Handlers))
