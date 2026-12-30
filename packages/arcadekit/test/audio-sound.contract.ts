/** What a page may say about a sound. A line under `@ts-expect-error` that starts to compile fails the type check. */
import { Effect, Schema } from "effect"
import { Input, Message, Node, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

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
    const { position } = yield* Audio.Sound.add("Song", hum)
    yield* Audio.Sound.add("Pitch", { ...hum, rate: Effect.map(position(), at => 1 + at) })
    // @ts-expect-error It is seconds, as `ago` is.
    position("4 millis")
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
    yield* Audio.cue(ended, clip)
    yield* Audio.cue(ended, [clip, clip], { bus: Audio.bus("ui"), priority: 1, gain: 0.5, rate: 2, lowpass: 900, pan: -1 })
    // @ts-expect-error What goes on is a `Sound`.
    yield* Audio.cue(ended, clip, { loop: true })
    // @ts-expect-error A shot is said once.
    yield* Audio.cue(ended, clip, { gain: Effect.succeed(1) })
    // @ts-expect-error One with a place is at a side already.
    yield* Audio.cue(ended, clip, { from: Audio.point2D(), pan: 1 })
    // @ts-expect-error A stream is not there on time.
    yield* Audio.cue(ended, Audio.stream("/radio.mp3"))
    // @ts-expect-error There is something to play.
    yield* Audio.cue(ended, [])
    const hall = Audio.bus("hall", { reverb: { impulse: clip, wet: 0.5 }, compressor: { attack: "5 millis" } })
    const steps = Audio.bus("steps", { lowpass: 900, sends: [{ to: hall, gain: 0.3 }] })
    yield* Audio.mix(steps, { gain: Effect.succeed(1), lowpass: Effect.succeed(undefined), sends: [{ to: hall, gain: Effect.succeed(1) }], fade: 250 })
    yield* Audio.mix(Audio.master, { gain: 0, lowpass: 500 })
    // @ts-expect-error There is nothing behind the master.
    yield* Audio.mix(Audio.master, { sends: [{ to: hall, gain: 1 }] })
    // @ts-expect-error A bus is a constant, so its name cannot be misspelt.
    yield* Audio.mix("steps", { gain: 0 })
    // @ts-expect-error A compressor stays as it was declared.
    yield* Audio.mix(steps, { compressor: {} })
    // @ts-expect-error A name says nothing about the bus that it sends to.
    Audio.bus("far", { sends: { hall: 1 } })
    yield* Audio.inStep()
    yield* Audio.inStep({ rate: Effect.succeed(2) })
  })
}) {}

class Kart extends Node.Service<Kart>()("Kart", {
  make: Effect.gen(function*() {
    const speed = yield* Node.state(0), crashed = yield* Node.signal<number>()
    return { speed: speed.get, crashed }
  })
}) {}
class Lap extends Message.make("Lap", { by: Schema.String }) {}
const Race = Node.simulation(Kart, { emits: [Lap] }), Ui = Input.actions("Ui", { Open: Input.button() })
export class KartView extends Node.Service<KartView>()("KartView", {
  make: Effect.fn(function*({ kart, match }: { readonly kart: Node.Observed<typeof Kart>; readonly match: Session.MatchOf<typeof Race> }) {
    yield* Audio.cue(kart.crashed.confirmed, clip, force => ({ from: Audio.point3D(), gain: force }))
    yield* Audio.cue(kart.crashed.confirmed, clip, force => force > 1 ? Effect.map(kart.speed, speed => ({ rate: 1 + speed })) : undefined)
    yield* Audio.cue(match.heard(Lap), clip, ({ by }) => ({ pan: by === "0" ? -1 : 1 }))
    yield* Audio.cue(Seat.anyone.pressed(Ui.Open), clip)
    // @ts-expect-error A rollback takes this one back, and `confirmed` is the same signal without that.
    yield* Audio.cue(kart.crashed, clip)
    // @ts-expect-error A crash has a number.
    yield* Audio.cue(kart.crashed.confirmed, clip, (name: string) => ({ gain: name.length }))
  })
}) {}
class Honking extends Node.Service<Honking>()("Honking", {
  make: Effect.gen(function*() { yield* Audio.cue(yield* Node.signal(), clip) })
}) {}
// @ts-expect-error A game has no cues, so a server needs no device.
export const honking = Session.run(Node.simulation(Honking))
class Quiet extends Node.Service<Quiet>()("Quiet", { make: Effect.andThen(Audio.mix(Audio.master, { gain: 0 }), Audio.inStep()) }) {}
// @ts-expect-error It has no buses and no layers either.
export const quiet = Session.run(Node.simulation(Quiet))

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
