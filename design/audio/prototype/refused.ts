// What must not compile. `tsc` fails when one of these does.
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import * as Audio from "./audio/Audio.ts"

const clip = Asset.sound("/boom.ogg"), music = Audio.bus("music")

// A game makes no sound, in any way. The error shows where the game is run.
class Loud extends Node.Service<Loud>()("Loud", { make: Audio.Sound.add("Hum", { clip, loop: true }) }) {}
// @ts-expect-error A sound is of a page.
export const loud = Session.run(Node.simulation(Loud))
class Cueing extends Node.Service<Cueing>()("Cueing", {
  make: Effect.gen(function*() { yield* Audio.cue(yield* Node.signal(), clip) })
}) {}
// @ts-expect-error A cue is of a page.
export const cueing = Session.run(Node.simulation(Cueing))
class Mixing extends Node.Service<Mixing>()("Mixing", { make: Audio.mix(music, { gain: 0 }) }) {}
// @ts-expect-error A mix is of a page.
export const mixing = Session.run(Node.simulation(Mixing))

class Kart extends Node.Service<Kart>()("Kart", { make: Effect.map(Node.signal<number>(), crashed => ({ crashed })) }) {}
export class KartView extends Node.Service<KartView>()("KartView", {
  make: Effect.fn(function*(kart: Node.Observed<typeof Kart>) {
    // @ts-expect-error It is told for a prediction as well, so it says `confirmed`.
    yield* Audio.cue(kart.crashed, clip)
    yield* Audio.cue(kart.crashed.confirmed, clip, force => ({ gain: force / 3 }))
  })
}) {}
export class Shots extends Node.Service<Shots>()("Shots", {
  make: Effect.gen(function*() {
    const hit = yield* Node.signal()
    // @ts-expect-error A stream starts too late for a shot. It is a Sound.
    yield* Audio.cue(hit, Audio.stream("/boom.ogg"))
    // @ts-expect-error A shot ends. What goes on is a Sound.
    yield* Audio.cue(hit, clip, { loop: true })
    // @ts-expect-error A sound that comes from somewhere is not panned by hand.
    yield* Audio.Sound.add("Both", { clip, from: Audio.point2D(), pan: 1 })
    // @ts-expect-error A sound that is nowhere has no distance.
    yield* Audio.Sound.add("Far", { clip, far: 100 })
    // @ts-expect-error A bus is a constant, so its name cannot be misspelt.
    yield* Audio.Sound.add("Named", { clip, bus: "musik" })
    // @ts-expect-error An address does not say how it is loaded.
    yield* Audio.Sound.add("Address", { clip: "/music.ogg" })
    // @ts-expect-error Everything goes to the master already.
    yield* Audio.mix(music, { sends: [{ to: Audio.master, gain: 1 }] })
  })
}) {}

// A page with sound needs a device, and a test names a silent one.
class Page extends Node.Service<Page>()("Page", { make: Audio.Sound.add("Hum", { clip, loop: true }) }) {}
const run = (page: Effect.Effect<unknown, never>) => page, view = Browser.node(Page, h => h.main())
const running = Browser.run(view, document.body).pipe(Effect.scoped, Effect.orDie)
// @ts-expect-error There is no Mixer.
run(running)
run(running.pipe(Effect.provide(Audio.silent())))
const story = Story.run(view).pipe(Effect.scoped, Effect.orDie)
// @ts-expect-error There is no Mixer.
run(story)
run(story.pipe(Effect.provide(Audio.silent())))

// A sound is declared and not started, so a handler cannot add one that nobody ends.
class Late extends Node.Service<Late>()("Late", {
  make: Effect.gen(function*() { yield* Node.connect(yield* Node.signal(), () => Audio.Sound.add("Late", { clip })) })
}) {}
const late = Story.run(Browser.node(Late, h => h.main())).pipe(Effect.scoped, Effect.orDie, Effect.provide(Audio.silent()))
// @ts-expect-error Only `make`, a mode or a group adds nodes.
run(late)
