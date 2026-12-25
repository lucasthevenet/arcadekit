import { Effect, Schema } from "effect"
import { Message, Node, Player } from "arcadekit"
import { Race } from "./contracts.ts"
import { Sail } from "./controls.ts"
import { Inventory } from "./inventory.ts"

export class LapCompleted extends Message.make("LapCompleted", { player: Player.Id, lap: Schema.Int }) {}

export class Boat extends Node.Service<Boat>()("Boat", {
  make: Effect.fnUntraced(function*({ player, lane }: { readonly player: Player.Id; readonly lane: number }) {
    const at = yield* Node.state({ x: 10, y: 10 + lane * 8, heading: 0, speed: 0 })
    const rounded = yield* Node.state(0)
    const boost = yield* Node.timer("750 millis")
    const lap = yield* Node.signal<number>()
    const bag = yield* Node.group("Bag", Inventory, ({ used }) =>
      Node.connect(used, item => item === "Turbo" ? boost.start("3 seconds") : Effect.void))

    yield* Node.connect(Node.pressed(Sail.Boost, player), () => boost.start())
    yield* Node.connect(Node.pressed(Sail.Bag, player), Effect.fnUntraced(function*() {
      if ((yield* bag.all).length > 0) yield* bag.free(() => true)
      else yield* bag.spawn({ player })
    }))
    yield* Node.connect(lap, lap => Node.announce(new LapCompleted({ player, lap })))

    yield* Node.process(Effect.gen(function*() {
      const race = yield* Race, dt = yield* Node.delta
      const { Steer, Throttle } = yield* Node.input(Sail, player)
      const { x, y, ...before } = yield* at.get
      const heading = before.heading + Steer * 2 * dt
      // Sailing in the wake of a rival is faster.
      const drafting = (yield* race.fleet).some(other => other.player !== player && Math.hypot(other.x - x, other.y - y) < 3)
      const speed = Math.max(0, Throttle) * ((yield* boost.left) > 0 ? 24 : 12) * (drafting ? 1.1 : 1)
      yield* at.set({ heading, speed, x: x + Math.cos(heading) * speed * dt, y: y + Math.sin(heading) * speed * dt })

      const count = yield* rounded.get, buoy = yield* race.next(count)
      if (Math.hypot(buoy.x - x, buoy.y - y) >= 4) return
      yield* rounded.set(count + 1)
      if (race.lapOf(count + 1) > race.lapOf(count)) yield* lap.emit(race.lapOf(count + 1))
    }))

    const sailing = Effect.gen(function*() {
      return { player, ...yield* at.get, rounded: yield* rounded.get, boost: yield* boost.left }
    })
    return { player, sailing, lap, bag: bag.all }
  })
}) {}
