import { Effect, Layer } from "effect"
import { Controls, Driver, Player, Scene, Story } from "../api/index.ts"
import { Camera, GameLive } from "./app/Game.ts"
import { System } from "./app/System.ts"
import { Boat } from "./boat/Boat.ts"
import { Helm } from "./boat/Helm.ts"
import { HudLive } from "./hud/Hud.ts"
import { Ui } from "./menu/Ui.ts"
import { Race, RaceLive } from "./race/Race.ts"

const [first, second] = [Player.Seat.make(0), Player.Seat.make(1)]
const [alice, bob] = [Player.Id.make("0"), Player.Id.make("1")]

const Stubs = Layer.mergeAll(
  Driver.Rooms.loopback(),
  Layer.succeed(Camera, { snap: Effect.void }),
  Layer.succeed(Controls.Bindings, {
    nextButton: () => Effect.never, rebind: () => Effect.void, reset: () => Effect.void
  })
)

const expect = (condition: boolean, message: string) => condition ? Effect.void : Effect.die(new Error(message))

/** Two players race, one pauses, boats stop hearing their pilots, and the recording reproduces the final state. */
export const pausedRace = Effect.gen(function*() {
  const story = yield* Story.open(GameLive, { seats: [first, second] })
  yield* story.press(first, Ui.down)
  yield* story.press(first, Ui.confirm) // Online race, so pausing cannot stop the simulation.
  yield* story.tick(200) // The countdown captures Helm for 180 ticks.

  yield* story.hold(first, Helm.throttle, 1)
  yield* story.hold(second, Helm.throttle, 1)
  yield* story.tick(60)
  const race = yield* story.simulation(Race)
  yield* expect(race.input(Helm, alice).throttle === 1, "the first pilot steers")

  yield* story.press(second, System.pause)
  yield* story.tick(2)
  const before = yield* story.simulation(Race)
  yield* story.tick(30)
  const paused = yield* story.simulation(Race)
  yield* expect(paused.tick === before.tick + 30, "the shared simulation keeps running")
  yield* expect(paused.input(Helm, alice).throttle === 0, "the first boat hears nothing")
  yield* expect(paused.input(Helm, bob).throttle === 0, "the second boat hears nothing")

  yield* story.press(first, System.pause)
  yield* story.tick(60)
  const resumed = yield* story.simulation(Race)
  yield* expect(resumed.input(Helm, bob).throttle === 1, "the second pilot steers again")
  const boat = yield* story.read(Boat, bob)
  yield* expect(boat !== undefined && boat.speed > 0, "the second boat moves")

  const replayed = yield* Story.replay(RaceLive, resumed.recording)
  yield* expect(replayed.checkpoint === resumed.checkpoint, "the replay reaches the same state")
}).pipe(Effect.scoped, Effect.provide(Stubs))

/** A feature team runs its scene alone. A layer supplies the shared state it reads. */
export const hudAlone = Story.open(HudLive, { key: alice, seats: [first] }).pipe(
  Effect.scoped,
  Effect.provide(Layer.succeed(Scene.many(Boat), new Map([[alice, { x: 0, y: 0, speed: 12, lap: 1, items: [] }]])))
)

Effect.runFork(pausedRace)
Effect.runFork(hudAlone)
