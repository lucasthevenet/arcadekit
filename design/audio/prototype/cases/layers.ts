// Music in layers that stay on the same sample. One fades with the danger, and one is there for the boss alone.
import { Effect } from "effect"
import { Mode, Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import * as Audio from "../audio/Audio.ts"

class Duel extends Node.Service<Duel>()("Duel", {
  make: Effect.gen(function*() {
    const danger = yield* Node.state(false), boss = yield* Node.signal()
    yield* Node.every("8 seconds", danger.update(now => !now))
    yield* Node.after("20 seconds", boss.emit())
    return { danger: danger.get, boss }
  })
}) {}

const music = Audio.bus("music", { gain: 0.8 }), voices = Audio.bus("voices")
const layer = { loop: true, bus: music, priority: 10, fade: "700 millis" } as const

export class Score extends Node.Service<Score>()("Score", {
  make: Effect.fn(function*(duel: Node.Observed<typeof Duel>) {
    // A little faster while there is danger, and all of them at once.
    yield* Audio.inStep({ rate: Effect.map(duel.danger, danger => danger ? 1.05 : 1) })
    yield* Audio.Sound.add("Calm", { ...layer, clip: Asset.sound("/calm.ogg") })
    yield* Audio.Sound.add("Chase", {
      ...layer, clip: Asset.sound("/chase.ogg"), gain: Effect.map(duel.danger, danger => danger ? 1 : 0)
    })
    yield* Mode.make<{ Alone: void; Boss: void }>()("Guest", "Alone", guest => ({
      Alone: Node.connect(duel.boss.confirmed, () => guest.go("Boss")),
      Boss: Effect.gen(function*() {
        // It joins where the others are, and fades out when the mode is left.
        yield* Audio.Sound.add("Drums", { ...layer, clip: Asset.sound("/drums.ogg") })
        yield* Node.after("30 seconds", guest.go("Alone"))
      })
    }))
  })
}) {}
export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    yield* Node.follow(Duel, Score, { in: yield* Session.add("Duel", Node.simulation(Duel)) })
    // A voice-over takes the music down for as long as it lasts, and the page waits for its end.
    yield* Mode.make<{ Intro: void; Play: void }>()("Phase", "Intro", phase => ({
      Intro: Effect.gen(function*() {
        const { ended } = yield* Audio.Sound.add("Narrator", { clip: Audio.stream("/intro.ogg"), bus: voices })
        yield* Audio.mix(music, { gain: 0.25, fade: 100 })
        yield* Node.connect(ended, () => phase.go("Play"))
      }),
      Play: Effect.void
    }))
  })
}) {}
