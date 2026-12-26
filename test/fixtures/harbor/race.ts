import { Effect } from "effect"
import { Message, Node, Player } from "arcadekit"
import { Boat, LapCompleted } from "./boat.ts"
import { Race } from "./contracts.ts"
import { Sail, Ui } from "./controls.ts"
import { Countdown } from "./countdown.ts"
import { Course } from "./course.ts"
import { Scoreboard } from "./scoreboard.ts"

export class RaceOver extends Message.make("RaceOver", { winner: Player.Id }) {}

export const RaceScene = Node.implement(Race, {
  make: Effect.fnUntraced(function*({ laps }: { readonly laps: number }) {
    const phase = yield* Node.state<"Start" | "Racing" | "Over">("Start")
    const finished = yield* Node.state<readonly Player.Id[]>([])
    const countdown = yield* Countdown.add("Countdown")
    const course = yield* Course.add("Course")
    const scoreboard = yield* Scoreboard.add("Scoreboard")

    const finish = Effect.fnUntraced(function*(player: Player.Id) {
      const before = yield* finished.get
      if (before.includes(player)) return
      yield* finished.set([...before, player])
      if (before.length > 0) return
      yield* phase.set("Over")
      yield* Node.announce(new RaceOver({ winner: player }))
    })
    const boats = yield* Node.group("Boats", Boat, ({ lap, player }) =>
      Node.connect(lap, Effect.fnUntraced(function*(count) {
        yield* scoreboard.done(player, count)
        if (count === laps) yield* finish(player)
      })))

    yield* Node.connect(countdown.go, () => phase.set("Racing"))
    yield* Node.connect(Node.joined, Effect.fnUntraced(function*(player) {
      yield* boats.spawn({ player, lane: (yield* Player.all).find(({ id }) => id === player)!.slot })
    }))
    yield* Node.connect(Node.left, player => boats.free(boat => boat.player === player))

    return {
      phase: phase.get, finished: finished.get, laps, lapOf: course.lapOf,
      next: count => Effect.sync(() => course.next(count)),
      fleet: Effect.flatMap(boats.all, Effect.forEach(boat => boat.sailing))
    }
  })
})

export const RaceGame = Node.simulation(RaceScene, { input: [Sail, Ui], emits: [RaceOver, LapCompleted] })
