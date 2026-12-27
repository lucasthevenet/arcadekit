// One-shots of a match: one for a message, one for a signal of a game node. A rollback makes neither of them sound.
import { Effect } from "effect"
import { Message, Node, Node2D, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import * as Audio from "../Audio.ts"

class LapDone extends Message.make("LapDone") {}

class Kart extends Node.Service<Kart>()("Kart", {
  make: Effect.gen(function*() {
    const crashed = yield* Node.signal<number>()
    yield* Node2D.place({ x: 0, y: 40 })
    yield* Node.after("1 second", Node.announce(new LapDone()))
    yield* Node.after("2 seconds", Effect.andThen(crashed.emit(0.8), Node.free))
    return { crashed }
  })
}) {}
export const KartGame = Node.simulation(Kart, { emits: [LapDone] })

const Effects = Audio.bus("Effects")
const crash = Audio.random([Asset.sound("/crash-1.ogg"), Asset.sound("/crash-2.ogg")], { rate: [0.9, 1.1] })

export class KartView extends Node.Service<KartView>()("KartView", {
  make: Effect.fn(function*(kart: Node.Observed<typeof Kart>) {
    const bang = yield* Audio.Player2D.add("Bang", { stream: crash, polyphony: 3, bus: Effects })
    // A prediction tells this signal. The sound waits until it is confirmed, and is forgotten when it is taken back.
    yield* Node.connect(kart.crashed, force => bang.play({ gain: force }))
    // The kart is gone by then. Its view stays until the bang is over.
    yield* Node.ending(bang.drain)
  })
}) {}

export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", KartGame)
    const bell = yield* Audio.Player.add("Bell", { stream: Asset.sound("/bell.ogg"), bus: Effects, priority: 5 })
    yield* Node.connect(match.heard(LapDone), () => bell.play())
    yield* Node.follow(Kart, KartView, { in: match })
  })
}) {}
