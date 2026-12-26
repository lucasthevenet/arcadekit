/**
 * Wind Sprint: a game that announces what happened, and a page that turns it into sound.
 *
 * The page hears a message once the session confirms its tick, so a boost that was predicted and rolled back is never
 * heard twice.
 */
import { Effect, Schema } from "effect"
import { Input, Message, Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"

// Two short original tones, encoded as mono PCM so the example can run offline.
function tone(hz: number) {
  const rate = 16_000
  const samples = 3200
  const bytes = new Uint8Array(44 + samples * 2)
  const view = new DataView(bytes.buffer)
  const label = (offset: number, value: string) => bytes.set(new TextEncoder().encode(value), offset)
  label(0, "RIFF")
  view.setUint32(4, bytes.length - 8, true)
  label(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  label(36, "data")
  view.setUint32(40, samples * 2, true)
  for (let i = 0; i < samples; i++) {
    const envelope = Math.min(i / 64, 1) * (1 - i / samples) ** 2
    const wave = Math.sin(2 * Math.PI * hz * i / rate)
    view.setInt16(44 + i * 2, wave * envelope * 12_000, true)
  }
  return Asset.sound("data:audio/wav;base64," + btoa(String.fromCharCode(...bytes)))
}

export const Cues = Asset.bundle("sprint", { boost: tone(523.25), finish: tone(783.99) })

/** The runner spent a charge. */
export class Boosted extends Message.make("Boosted", { distance: Schema.Finite }) {}

/** The runner reached the line. */
export class Finished extends Message.make("Finished", { distance: Schema.Finite }) {}

/** The keys the page offers, and a tap on the track. Its two buttons raise the same input. */
export const Pad = Input.actions("Sprint", {
  Boost: Input.button([Input.key("Space"), Input.press({ surface: true })]),
  Restart: Input.button([Input.key("KeyR")])
})

export class Sprint extends Node.Service<Sprint>()("Sprint", {
  make: Effect.fnUntraced(function*() {
    const distance = yield* Node.state(0), charges = yield* Node.state(3), finished = yield* Node.state(false)
    yield* Node.connect(Node.pressed(Pad.Boost), Effect.fnUntraced(function*() {
      if ((yield* finished.get) || (yield* charges.get) === 0) return
      yield* charges.update(n => n - 1)
      yield* distance.update(n => n + 12)
      yield* Node.announce(new Boosted({ distance: yield* distance.get }))
    }))
    yield* Node.process(Effect.gen(function*() {
      if (yield* finished.get) return
      yield* distance.update(n => Math.min(100, n + 1))
      if ((yield* distance.get) < 100) return
      yield* finished.set(true)
      yield* Node.announce(new Finished({ distance: 100 }))
    }))
    return { distance: distance.get, charges: charges.get, finished: finished.get }
  })
}) {}
export const SprintGame = Node.simulation(Sprint, { input: [Pad], emits: [Boosted, Finished] })

/** One run, from the start to the line. */
export class Run extends Node.Service<Run>()("Run", {
  make: () => Effect.map(Session.add("Sprint", Session.local(SprintGame)), match => ({ match }))
}) {}

/**
 * The page around the runs. It hears what the runner did once it is confirmed and cues the sound.
 *
 * `Node.fork` starts a cue outside the tick, so a slow or locked device never stalls the game. The page forks it and not
 * the run, so the last tone of a run still sounds when the next one begins.
 */
export class Practice extends Node.Service<Practice>()("Practice", {
  make: Effect.fnUntraced(function*() {
    const runs = yield* Node.group("Run", Run, ({ match }) => Effect.andThen(
      Node.connect(match.heard(Boosted), () => Node.fork(Audio.cue(Cues.boost, { bus: "effects" }))),
      Node.connect(match.heard(Finished), () => Node.fork(Audio.cue(Cues.finish, { bus: "effects", priority: 5 })))
    ))
    yield* runs.spawn()
    yield* Node.connect(Node.pressed(Pad.Restart), () => Effect.andThen(runs.free(), runs.spawn()))
  })
}) {}
