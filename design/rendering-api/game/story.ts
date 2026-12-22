import { Effect } from "effect"
import { Input, Player, Replay, Story } from "../api/index.ts"
import { AppView } from "./app/app.ts"
import { BoatLogic } from "./boat/boat.ts"
import { Boat } from "./boat/contract.ts"
import { Sail } from "./boat/controls.ts"
import { System, Ui } from "./controls.ts"
import { Countdown } from "./countdown/countdown.ts"
import { Course } from "./course/contract.ts"
import { Inventory } from "./inventory/contract.ts"
import { PauseMenu } from "./pause/pause.ts"
import { Race } from "./race/contract.ts"
import { RaceLogic } from "./race/race.ts"

const one = Player.Id.make("0"), two = Player.Id.make("1")
const expect = (what: string, holds: boolean) => holds ? Effect.void : Effect.die(new Error(what))

/** The brief's headless test: two players, pause blocks boats, replay reproduces the race. */
export const pauseStopsBoats = Effect.gen(function*() {
  const story = yield* Story.run(AppView, { seats: 2, seed: 7 })
  yield* story.press(0, Ui.confirm) // Title > New race
  yield* story.hold(0, Sail.throttle, 1)
  yield* story.hold(1, Sail.throttle, 1)
  yield* story.tick(60)
  yield* expect("the countdown blocks boats", (yield* story.input(Boat, one))?.throttle === 0)
  yield* story.tick(150)
  yield* expect("the countdown is gone", (yield* story.model(Countdown)) === undefined)
  yield* expect("both boats sail", (yield* story.input(Boat, two))?.throttle === 1)

  yield* story.press(1, System.pause)
  yield* expect("any seat can pause", (yield* story.model(PauseMenu)) !== undefined)
  for (const player of [one, two]) {
    yield* expect("pause blocks boats", (yield* story.input(Boat, player))?.throttle === 0)
  }
  yield* story.press(0, Ui.confirm)
  yield* expect("only the seat that paused chooses an item", (yield* story.model(PauseMenu)) !== undefined)
  yield* story.press(1, Ui.confirm)
  yield* expect("and its choice resumes", (yield* story.model(PauseMenu)) === undefined)
  yield* expect("boats sail again", (yield* story.input(Boat, one))?.throttle === 1)

  yield* story.press(0, Sail.inventory)
  yield* story.hold(0, Sail.steer, 1)
  yield* story.hold(1, Sail.steer, 1)
  yield* story.tick()
  yield* expect("the inventory is open", (yield* story.model(Inventory)) !== undefined)
  yield* expect("it captures its owner's steering", (yield* story.input(Boat, one))?.steer === 0)
  yield* expect("and nobody else's", (yield* story.input(Boat, two))?.steer === 1)
  yield* story.press(0, Ui.down) // Anchor, which does not boost
  yield* story.tap(0, Input.pad("South")) // confirm and boost
  yield* expect("South uses the item", (yield* story.model(Inventory)) === undefined)
  yield* expect("and does not boost", (yield* story.model(Boat, one))?.boost === 0)
  yield* story.tick(300)

  const replayed = yield* Replay.run(RaceLogic, yield* story.recording(Race))
  yield* expect("replay reproduces the race", replayed.checkpoint === (yield* story.checkpoint(Race)))
})

/** A feature team tests its scene alone. The stubs are what make `Course` and the rivals resolvable. */
export const boatAlone = Effect.gen(function*() {
  const buoy = { x: 90, y: 90 }
  const story = yield* Story.scene(BoatLogic, {
    key: one, props: { lane: 0 },
    stubs: [
      Story.stub(Course, { laps: 3, finished: [], next: () => buoy, lapOf: () => 0 }),
      Story.stub(Boat, new Map())
    ]
  })
  yield* story.hold(0, Sail.throttle, 1)
  yield* story.tick(10)
  yield* expect("the boat moved", ((yield* story.model(Boat, one))?.x ?? 0) > 10)
})

/** Both programs need the platform services at most. No scene is missing. */
export const suite = Effect.scoped(Effect.all([pauseStopsBoats, boatAlone]))
