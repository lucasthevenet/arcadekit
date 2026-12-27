/** What a sound does on each tick: ask what is bound, work out what is heard, and tell its voice what changed. */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type { Bound } from "../../browser/Renderer.js"
import { confirmed, type Heard, type OnPage, signal } from "../../Node.js"
import { type Live, Making, pageOf, pathOf, type Run } from "../node/tree.js"
import { reading } from "../page/drawing.js"
import { Cursor } from "./cursor.js"
import { type Holder, Mixer } from "./desk.js"
import { type Bus, type Clip, type Look, master, type Stream, type Track, type Voice } from "./device.js"

/** What takes the click out of a sound that starts in its middle, or stops there. In seconds. */
const soft = 0.02
/** The largest 32-bit float. A device keeps its values as such and refuses larger ones. */
const largest = 2 ** 128 - 2 ** 104

export function checked(name: string, value: number, min: number, max = largest) {
  if (!(value >= min && value <= max)) {
    throw new RangeError(`\`${name}\` is ${value}, and has to be ${max === largest ? `${min} or more` : `from ${min} to ${max}`}`)
  }
  return value
}
export const gainOf = (gain: number) => checked("gain", gain, 0)
const secondsOf = (input: Duration.Input) => checked("fade", Duration.toSeconds(Duration.fromInputUnsafe(input)), 0)

/**
 * The answer of the tick that every machine agrees on. While it has none, because the game node is not in that tick, the
 * last one holds.
 */
function surely<A>(value: Bound<A>, first: A): Run<A> {
  if (!Effect.isEffect(value)) return Effect.succeed(value as A)
  let last = first
  return Effect.map(confirmed(value) as Run<A | undefined>, now => last = now === undefined ? last : now)
}

/** Load for as long as a node lives. */
function loaded(node: Live, load: Effect.Effect<Track, unknown, any>) {
  let answer: { readonly track: Track } | { readonly error: unknown } | undefined
  pageOf(node).fork(node, Effect.matchEffect(load, {
    onFailure: error => Effect.sync(() => { answer = { error } }),
    onSuccess: track => Effect.suspend(() => {
      answer = { track }
      return Effect.never
    })
  }))
  return () => answer
}

export interface Playing {
  readonly clip: Clip | Stream
  readonly bus?: Bus
  readonly priority?: number
  readonly loop?: boolean
  readonly playing?: Bound<boolean>
  readonly gain?: Bound<number>
  readonly rate?: Bound<number>
  readonly pan?: Bound<number>
  readonly lowpass?: Bound<number>
  readonly fade?: Duration.Input
}

export const sounding = (props: Playing): Effect.Effect<{ readonly ended: Heard<void> }, never, Making | OnPage | Mixer> => Effect.gen(function*() {
  const desk = yield* Mixer, node: Live = yield* Making, { tree } = node, { driver } = desk
  pageOf(node)
  if (node.guessed) {
    throw new TypeError(`${pathOf(node)} is there because of something that was only predicted, so it could be heard for a tick that never was. ` +
      "Add it from `.confirmed` or `Node.confirmed`")
  }
  const { clip, loop = false, bus = master, priority = 0 } = props, fade = secondsOf(props.fade ?? 0)
  const url = "kind" in clip ? clip.url : clip.source.url, answer = loaded(node, driver.load(clip)), ended = yield* signal()
  const playing = surely(props.playing ?? true, false), level = surely(props.gain ?? 1, 0)
  const how = reading({ rate: props.rate ?? 1, pan: props.pan ?? 0, lowpass: props.lowpass })
  const asked = Effect.suspend(() => {
    const now = how()
    return Effect.isEffect(now) ? now : Effect.succeed(now)
  }) as Run<Look & { readonly rate: number }>

  const cursor = new Cursor()
  let voice: Voice | undefined, waits = false, over = false, gain = 0, look: Look = { pan: 0, lowpass: undefined }
  const holder: Holder = {
    bus, priority, lose: () => {
      waits = true
      quiet(soft)
    }
  }
  /** Go on without a voice. */
  function quiet(seconds: number) {
    if (!voice) return
    if (voice.stream) cursor.put(voice.stream.place(), driver.clock())
    voice.stop(Math.max(seconds, soft))
    voice = undefined
    desk.give(holder)
  }

  node.processes.push(Effect.gen(function*() {
    if (over) return
    desk.beat(tree)
    // Whether it is heard. What is told from here on follows from nothing that is predicted, so that comes first.
    const wants = yield* playing, loud = gainOf(yield* level), now = answer(), track = now && "track" in now ? now.track : undefined
    const end = now && "error" in now ? now.error
      : voice?.stream ? voice.stream.end()
      : track && !loop && cursor.at(driver.clock()) >= track.seconds ? "ended" : undefined
    if (end !== undefined) {
      over = true
      voice?.done()
      voice = undefined
      desk.give(holder)
      if (end !== "ended") yield* desk.report(url, end)
      return yield* ended.emit()
    }

    // How it sounds.
    const { rate, ...next } = yield* asked
    checked("rate", rate, 1e-6)
    checked("pan", next.pan, -1, 1)
    if (next.lowpass !== undefined) checked("lowpass", next.lowpass, 10)
    if (!track) return
    const at = driver.soon()
    if (rate !== cursor.rate) {
      cursor.turn(rate, at)
      voice?.rate(rate, at)
    }
    // What is held or silent takes no voice, and asks for one as a new sound does.
    if (!wants || loud === 0) {
      waits = false
      quiet(fade)
    }
    if (!wants) return cursor.hold(driver.clock())
    // The place of one that is silent moves on, so it comes back where it would be.
    cursor.go(at)
    if (loud === 0) return
    if (voice) {
      if (loud !== gain) voice.gain(loud, Math.max(fade, tree.dt))
      if (next.pan !== look.pan || next.lowpass !== look.lowpass) voice.look(next)
    } else if (desk.take(holder, waits)) {
      const place = cursor.at(at), offset = loop && track.seconds < Infinity ? place % track.seconds : place
      waits = false
      voice = track.play({ bus, loop, offset, at, gain: loud, rate, look: next, fade: Math.max(fade, offset > 0 ? soft : 0) })
    } else waits = true
    gain = loud
    look = next
  }))
  node.undo.push(() => quiet(fade))
  return { ended }
})
