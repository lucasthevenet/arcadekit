// A pause menu. It freezes the match, holds what belongs to it, and muffles the music, which goes on.
import { Effect } from "effect"
import { Input, Mode, Node, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import * as Audio from "../audio/Audio.ts"

class Match extends Node.Service<Match>()("Match", { make: Effect.succeed({}) }) {}
export const Menu = Input.actions("Menu", { Pause: Input.button(), Quieter: Input.button() })
const music = Audio.bus("music"), hall = Audio.bus("hall", { reverb: { impulse: Asset.sound("/hall.ogg") } })

export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const phase = yield* Mode.make<{ Play: void; Pause: void }>()("Phase", "Play", phase => ({
      Play: Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("Pause")),
      Pause: Effect.gen(function*() {
        // It holds while the menu is open, and is undone when this mode is left, however that happens.
        yield* Audio.mix(music, { lowpass: 500, gain: 0.6, sends: [{ to: hall, gain: 0.5 }], fade: 250 })
        yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("Play"))
      })
    }))
    const paused = Effect.map(phase.now, now => now === "Pause")
    yield* Session.add("Match", Node.simulation(Match), { frozen: paused })
    yield* Audio.Sound.add("Music", { clip: Audio.stream("/theme.ogg"), loop: true, bus: music, fade: "1 second" })
    // The page goes on while the match stands still, so what belongs to the match says that it does not.
    yield* Audio.Sound.add("Wind", {
      clip: Asset.sound("/wind.ogg"), loop: true, playing: Effect.map(paused, paused => !paused), fade: 150
    })
    // The volume that the player chose multiplies with what the menu asks.
    const volume = yield* Node.state(1)
    yield* Node.connect(Seat.anyone.pressed(Menu.Quieter), () => volume.update(now => Math.max(0, now - 0.1)))
    yield* Audio.mix(Audio.master, { gain: volume.get })
  })
}) {}
