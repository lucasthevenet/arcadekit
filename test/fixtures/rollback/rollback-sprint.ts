/**
 * The two-lane sprint the rollback lab runs.
 *
 * It keeps its own rules instead of borrowing the online race: the lab's whole point is prediction and correction, so
 * every member steers one racer.
 */
import { Effect } from "effect"
import { Input, Message, Node, Player } from "arcadekit"

export const lanes = ["coral", "mint"] as const
export type Lane = typeof lanes[number]

export class Dashed extends Message.make("Dashed", { by: Player.Id }) {}

export const Pad = Input.actions("Lab", {
  Move: Input.axis([Input.keys("KeyD", "KeyA"), Input.padAxis("LeftX")], { steps: 127 }),
  Dash: Input.button([Input.key("Space"), Input.pad("South")])
})

export class Racer extends Node.Service<Racer>()("Racer", {
  make: Effect.gen(function*() {
    const { id: player, slot } = yield* Player.Me, lane = lanes[slot] ?? "mint"
    /** In metres, and metres a tick. */
    const distance = yield* Node.state(0), speed = yield* Node.state(0)
    yield* Node.connect(Input.pressed(Pad.Dash), () =>
      Effect.andThen(speed.update(v => Math.min(7, v + 2)), Node.announce(new Dashed({ by: player }))))
    // Holding accelerate pushes the racer along; braking slows it. Drag takes a little of its speed back every tick.
    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Input.read(Pad)
      yield* speed.update(v => Math.max(0, v * 0.96 + Move * 0.08))
      const now = yield* speed.get
      yield* distance.update(at => at + 1 + now)
    }))
    return { player, lane, distance: distance.get }
  })
}) {}

export class Sprint extends Node.Service<Sprint>()("Sprint", {
  make: Effect.fnUntraced(function*() {
    const racers = yield* Player.each("Racers", Racer)
    const reached = (lane: Lane) => Effect.flatMap(racers.all, all =>
      all.find(racer => racer.lane === lane)?.distance ?? Effect.succeed(0))
    return {
      /** How far the racer in each lane is. */
      reached: Effect.all({ coral: reached("coral"), mint: reached("mint") })
    }
  })
}) {}
/** How far both racers are. */
export type Reached = Readonly<Record<Lane, number>>

export const SprintGame = Node.simulation(Sprint, { input: [Pad], emits: [Dashed] })
