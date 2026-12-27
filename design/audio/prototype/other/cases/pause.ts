// A pause menu. It freezes the match, which silences the engine, and muffles the music, which goes on.
import { Effect } from "effect"
import { Input, Mode, Node, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import * as Audio from "../Audio.ts"

export const Menu = Input.actions("Menu", { Pause: Input.button() })

class Kart extends Node.Service<Kart>()("Kart", { make: Effect.succeed({}) }) {}
const KartGame = Node.simulation(Kart)

const Music = Audio.bus("Music")

class KartView extends Node.Service<KartView>()("KartView", {
  // It follows a kart, so it belongs to the match and stands still with it.
  make: (_: Node.Observed<typeof Kart>) =>
    Audio.Player.add("Engine", { stream: Audio.loop(Asset.sound("/engine.ogg")), autoplay: true, fade: "150 millis" })
}) {}

export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const phase = yield* Mode.make<{ Race: void; Paused: void }>()("Phase", "Race", phase => ({
      Race: Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("Paused")),
      Paused: Effect.gen(function*() {
        yield* Audio.Mix.add("Muffled", { bus: Music, lowpass: 500, gain: 0.6, fade: "250 millis" })
        yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => phase.go("Race"))
      })
    }))
    const match = yield* Session.add("Match", KartGame, { frozen: Effect.map(phase.now, now => now === "Paused") })
    yield* Audio.Player.add("Music", { stream: Audio.loop(Audio.media("/music.ogg")), autoplay: true, bus: Music })
    yield* Node.follow(Kart, KartView, { in: match })
  })
}) {}
