// Music in layers that stay on the same sample. Each one comes and goes with a gain of its own.
import { Effect } from "effect"
import { Message, Mode, Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Tween } from "arcadekit/timeline"
import * as Audio from "../Audio.ts"

class Spotted extends Message.make("Spotted") {}
class Lost extends Message.make("Lost") {}
class Heist extends Node.Service<Heist>()("Heist", {
  make: Effect.gen(function*() {
    const alarm = yield* Node.state(false)
    yield* Node.every("10 seconds", Effect.gen(function*() {
      yield* alarm.update(on => !on)
      yield* Node.announce((yield* alarm.get) ? new Spotted() : new Lost())
    }))
    return { alarm: alarm.get }
  })
}) {}
const HeistGame = Node.simulation(Heist, { emits: [Spotted, Lost] })

const Music = Audio.bus("Music", { gain: 0.8 })
const pulse = Asset.sound("/pulse.ogg"), chase = Asset.sound("/chase.ogg"), brass = Asset.sound("/brass.ogg")

export class Score extends Node.Service<Score>()("Score", {
  make: Effect.fn(function*({ match }: { readonly match: Session.MatchOf<typeof HeistGame> }) {
    const calm = yield* Tween.make(1), hunted = yield* Tween.make(0), late = yield* Tween.make(0)
    yield* Audio.Player.add("Score", {
      stream: Audio.loop(Audio.layers([
        { clip: pulse, gain: calm.get },
        { clip: chase, gain: hunted.get },
        { clip: brass, gain: late.get }
      ])),
      autoplay: true, bus: Music, priority: 10, fade: "2 seconds"
    })
    yield* Node.connect(match.heard(Spotted), () =>
      Effect.andThen(calm.to(0.3, "700 millis"), hunted.to(1, "700 millis")))
    yield* Node.connect(match.heard(Lost), () =>
      Effect.andThen(calm.to(1, "3 seconds"), hunted.to(0, "3 seconds")))
    yield* Node.after("1 minute", late.to(1, "5 seconds"))
  })
}) {}

/** One track fades into the next because each belongs to a mode, and a player that leaves takes its `fade` to go. */
export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const stage = yield* Mode.make<{ Title: void; Heist: void }>()("Stage", "Title", () => ({
      Title: Audio.Player.add("Theme", {
        stream: Audio.loop(Audio.media("/theme.ogg")), autoplay: true, bus: Music, fade: "2 seconds"
      }),
      Heist: Effect.gen(function*() {
        yield* Score.add("Score", { match: yield* Session.add("Heist", HeistGame) })
      })
    }))
    return { start: stage.go("Heist") }
  })
}) {}
