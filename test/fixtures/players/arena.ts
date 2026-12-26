/**
 * Wind Relay: one runner per member of the match, and an arena that counts the laps they finish.
 *
 * A member that joins gets a runner, a member that leaves takes its runner with it, and whoever holds that member next
 * starts at the line. The laps live in the arena, which outlives every runner, so a lap stays counted after the runner
 * who finished it has gone.
 */
import { Effect } from "effect"
import { Input, Message, Node, Player } from "arcadekit"

export const Pad = Input.actions("Relay", {
  Move: Input.axis([Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX")], { steps: 127 }),
  /** A burst of speed, on a cooldown. A member's runner is the only one that hears it. */
  Sprint: Input.button([Input.key("Space"), Input.pad("South")])
})

/** A runner crossed the line. */
export class Lap extends Message.make("Lap", { by: Player.Id }) {}

export class Runner extends Node.Service<Runner>()("Runner", {
  make: Effect.fnUntraced(function*({ player, length }: { readonly player: Player.Id; readonly length: number }) {
    const distance = yield* Node.state(0)
    const cooldown = yield* Node.timer("0.2 seconds")
    const lap = yield* Node.signal()

    yield* Node.connect(Node.pressed(Pad.Sprint, player), Effect.fnUntraced(function*() {
      if ((yield* cooldown.left) > 0) return
      yield* cooldown.start()
      yield* distance.update(d => d + 5)
    }))
    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Node.input(Pad, player)
      const next = Math.max(0, (yield* distance.get) + Move * 60 * (yield* Node.delta))
      yield* distance.set(next >= length ? 0 : next)
      if (next >= length) yield* lap.emit()
    }))
    return { player, distance: distance.get, cooldown: cooldown.left, lap }
  })
}) {}

export class Arena extends Node.Service<Arena>()("Relay", {
  make: Effect.fnUntraced(function*({ length }: { readonly length: number }) {
    const laps = yield* Node.state(0)
    // The laps are banked here, so a runner that leaves does not take the laps it finished with it.
    const runners = yield* Node.group("Runners", Runner, ({ player, lap }) =>
      Node.connect(lap, () => Effect.andThen(laps.update(n => n + 1), Node.announce(new Lap({ by: player })))))
    yield* Node.connect(Node.joined, player => runners.spawn({ player, length }))
    yield* Node.connect(Node.left, player => runners.free(runner => runner.player === player))
    return { laps: laps.get, runners: runners.all }
  })
}) {}

export const ArenaGame = Node.simulation(Arena, { input: [Pad], emits: [Lap] })
