/** The same cases with a bank of sounds. The game, the drone and the clips are those of the other file. */
import { Effect } from "effect"
import { Mode, Node, Node3D, Seat, Session } from "arcadekit"
import { Boosted, Clips, Drone, Menu, Music, RaceGame, Racer } from "../nodes/cases.ts"
import { Audio, Audio3D } from "./audio.ts"

// #region one-shot
const Effects = Audio.sounds({ boost: Clips.boost })

export class Cues extends Node.Service<Cues>()("Cues", {
  make: Effect.fn(function*({ race }: { readonly race: Session.MatchOf<typeof RaceGame> }) {
    const effects = yield* Audio.add("Effects", Effects)
    yield* Node.connect(race.heard(Boosted), () => effects.play("boost"))
  })
}) {}
// #endregion

// #region moving
const Siren = Audio.sounds({ siren: { sound: Clips.siren, loop: true, distance: 8 } }, "siren")

export class RacerView extends Node.Service<RacerView>()("RacerView", {
  make: Effect.fn(function*(racer: Node.Observed<typeof Racer>) {
    yield* Node3D.bind(Effect.map(Node.between(racer.x), x => ({ x, y: 0, z: -8 })))
    yield* Audio3D.add("Siren", Siren)
  })
}) {}
// #endregion

// #region layers
const Scores = Audio.sounds({ race: { sound: { calm: Clips.calm, chase: Clips.chase }, loop: true, bus: Music, fade: "600 millis" } }, "race")

export class Score extends Node.Service<Score>()("Score", {
  make: Effect.fn(function*({ heat }: { readonly heat: Node.Reading<number> }) {
    yield* Audio.add("Music", Scores, {
      gain: layer => layer === "chase" ? heat : Effect.map(heat, heat => 1 - heat)
    })
  })
}) {}
// #endregion

// #region pause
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
