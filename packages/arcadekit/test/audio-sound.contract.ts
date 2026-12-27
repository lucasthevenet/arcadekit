/** What a page may say about a sound. A line under `@ts-expect-error` that starts to compile fails the type check. */
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import * as Audio from "../dist/internal/audio/Audio.js"

const clip = Asset.sound("/hum.ogg"), hum = { clip, loop: true } as const

class Loud extends Node.Service<Loud>()("Loud", { make: Audio.Sound.add("Hum", hum) }) {}
// @ts-expect-error A game makes no sound, so a server needs no device.
export const loud = Session.run(Node.simulation(Loud))
class Listening extends Node.Service<Listening>()("Listening", { make: Audio.ears2D }) {}
// @ts-expect-error A game does not hear either.
export const listening = Session.run(Node.simulation(Listening))

export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const on = yield* Node.state(true), { ended } = yield* Audio.Sound.add("Hum", { ...hum, playing: on.get, rate: Effect.succeed(2) })
    yield* Audio.Sound.add("Radio", { clip: Audio.stream("/radio.mp3"), bus: Audio.bus("music", { gain: 0.5 }), fade: "1 second" })
    yield* Audio.Sound.add("Engine", { ...hum, from: Audio.point2D({ near: 100, far: 900, at: { x: 0, y: -4 } }) })
    yield* Audio.Sound.add("Drone", { ...hum, from: Audio.point3D({ at: { x: 0, y: 1, z: 0 } }) })
    // @ts-expect-error A sound with a place is at a side already.
    yield* Audio.Sound.add("Both", { ...hum, from: Audio.point2D(), pan: -1 })
    // @ts-expect-error Only a place can be far away.
    yield* Audio.Sound.add("Far", { ...hum, far: 900 })
    // @ts-expect-error A place in space has three numbers.
    Audio.point3D({ at: { x: 0, y: 1 } })
    // @ts-expect-error A bus is a constant, so its name cannot be misspelt.
    yield* Audio.Sound.add("Named", { clip, bus: "musik" })
    // @ts-expect-error An address does not say how it is loaded.
    yield* Audio.Sound.add("Address", { clip: "/music.ogg" })
    // @ts-expect-error An image makes no sound.
    yield* Audio.Sound.add("Image", { clip: Asset.image("/hum.png") })
    // @ts-expect-error Only the sound itself says that it has ended.
    void ended.emit
  })
}) {}

// A page with sound needs a device, and a test names a silent one.
const run = (page: Effect.Effect<unknown, never>) => page, view = Browser.node(Page, h => h.main())
const running = Browser.run(view, document.body).pipe(Effect.scoped, Effect.orDie)
// @ts-expect-error There is no Mixer.
run(running)
run(running.pipe(Effect.provide(Audio.silent())))
const story = Story.run(view).pipe(Effect.scoped, Effect.orDie)
// @ts-expect-error There is no Mixer.
run(story)
run(story.pipe(Effect.provide(Audio.silent())))

// A sound is declared and not started, so a handler cannot add one that nobody ends. The error shows where the page is run.
class Late extends Node.Service<Late>()("Late", {
  make: Effect.gen(function*() { yield* Node.connect(yield* Node.signal(), () => Audio.Sound.add("Late", hum)) })
}) {}
const late = Story.run(Browser.node(Late, h => h.main())).pipe(Effect.scoped, Effect.orDie, Effect.provide(Audio.silent()))
// @ts-expect-error Only `make`, a mode or a group adds nodes.
run(late)
