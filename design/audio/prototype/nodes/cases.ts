/** The cases in the recommended shape. Each of them typechecks, and the browser runs them. */
import { Draw3D } from "@arcadekit/three"
import { Effect } from "effect"
import { Input, Message, Mode, Node, Node3D, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio, Audio3D } from "./audio.ts"

export const Clips = Asset.bundle("cases", {
  boost: Asset.sound("/boost.wav"), siren: Asset.sound("/siren.wav"),
  calm: Asset.sound("/calm.wav"), chase: Asset.sound("/chase.wav")
})
export const Music = Audio.bus("music")

export const Pad = Input.actions("Race", { Boost: Input.button() })
export const Menu = Input.actions("Menu", { Pause: Input.button() })
export class Boosted extends Message.make("Boosted") {}

// #region game
export class Racer extends Node.Service<Racer>()("Racer", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(-30), charges = yield* Node.state(3), hit = yield* Node.signal()
    yield* Node.process(x.update(x => x + 0.25))
    yield* Node.connect(Input.pressed(Pad.Boost), Effect.fn(function*() {
      if ((yield* charges.get) === 0) return
      yield* charges.update(n => n - 1)
      yield* hit.emit()
      yield* Node.announce(new Boosted())
    }))
    return { x: x.get, charges: charges.get, hit }
  })
}) {}
export const RaceGame = Node.simulation(Racer, { input: [Pad], emits: [Boosted], players: 1 })
// #endregion

// #region one-shot
export class Cues extends Node.Service<Cues>()("Cues", {
  make: Effect.fn(function*({ race }: { readonly race: Session.MatchOf<typeof RaceGame> }) {
    const boost = yield* Audio.Sound.add("Boost", { sound: Clips.boost })
    yield* Node.connect(race.heard(Boosted), () => boost.play())
  })
}) {}
// #endregion

// #region moving
/** Follows a racer of the game. Its siren goes with it. */
export class RacerView extends Node.Service<RacerView>()("RacerView", {
  make: Effect.fn(function*(racer: Node.Observed<typeof Racer>) {
    yield* Node3D.bind(Effect.map(Node.between(racer.x), x => ({ x, y: 0, z: -8 })))
    yield* Audio3D.Sound.add("Siren", { sound: Clips.siren, playing: true, distance: 8 })
  })
}) {}

/** Flies past in the other direction. What it hears is what a camera there would hear, because it has one. */
export class Drone extends Node.Service<Drone>()("Drone", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(10)
    yield* Node.process(x.update(x => x - 0.05))
    yield* Node3D.bind(Effect.map(x.get, x => ({ x, y: 0, z: 0 })))
    yield* Draw3D.Camera.add("Camera")
  })
}) {}
// #endregion

// #region layers
/** Two loops of one length that start on the same sample. `heat` moves between them. */
export class Score extends Node.Service<Score>()("Score", {
  make: Effect.fn(function*({ heat }: { readonly heat: Node.Reading<number> }) {
    yield* Audio.Sound.add("Music", {
      bus: Music, playing: true, fade: "600 millis",
      sound: Audio.layers({
        calm: { clip: Clips.calm, gain: Effect.map(heat, heat => 1 - heat) },
        chase: { clip: Clips.chase, gain: heat }
      })
    })
  })
}) {}
// #endregion

// #region pause
/** Stops the race and muffles the music while the menu is open. The music itself knows nothing of it. */
export class Game extends Node.Service<Game>()("Game", {
  make: Effect.gen(function*() {
    const phase = yield* Mode.make<{ race: void; pause: void }>()("Phase", "race", phase => ({
      race: Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("pause")),
      pause: Effect.gen(function*() {
        yield* Audio.mix(Music, { lowpass: 400, gain: 0.5, fade: "250 millis" })
        yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("race"))
      })
    }))
    const race = yield* Session.add("Race", RaceGame, { frozen: Effect.map(phase.now, now => now === "pause") })
    const heat = yield* Node.state(0)
    yield* Node.follow(Racer, RacerView, { in: race })
    yield* Drone.add("Drone")
    yield* Cues.add("Cues", { race })
    yield* Score.add("Score", { heat: heat.get })
    return { phase: phase.now, heat, locked: yield* Audio.locked }
  })
}) {}
// #endregion
