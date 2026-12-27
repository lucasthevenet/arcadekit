/** What a sound does on each tick: ask what is bound, work out what is heard, and tell its voice what changed. */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type { Bound } from "../../browser/Renderer.js"
import { confirmed, type Heard, type OnPage, signal } from "../../Node.js"
import { type Live, Making, pageOf, pathOf, type Run } from "../node/tree.js"
import { reading } from "../page/drawing.js"
import { followedBy, followedOf } from "../page/follow.js"
import { Cursor } from "./cursor.js"
import { type Desk, type Holder, Mixer, soft } from "./desk.js"
import { type Point, reaching, spotOf } from "./places.js"
import { type Bus, type Clip, type Look, type Master, master, type Stream, type Track, type Voice } from "./device.js"

/** The largest 32-bit float. A device keeps its values as such and refuses larger ones. */
const largest = 2 ** 128 - 2 ** 104

export function checked(name: string, value: number, min: number, max = largest) {
  if (!(value >= min && value <= max)) {
    throw new RangeError(`\`${name}\` is ${value}, and has to be ${max === largest ? `${min} or more` : `from ${min} to ${max}`}`)
  }
  return value
}
export const gainOf = (gain: number) => checked("gain", gain, 0)
/** What a voice is told, once it is known that a device can do it. */
export function looking(rate: number, look: Look): Look {
  checked("rate", rate, 1e-6)
  checked("pan", look.pan, -1, 1)
  if (look.lowpass !== undefined) checked("lowpass", look.lowpass, 10)
  return look
}
/** Why a node cannot be heard. */
export const guessed = (node: Live, how = "is there") => new TypeError(`${pathOf(node)} ${how} because of something that was only predicted, ` +
  "so it could be heard for a tick that never was. Go by `.confirmed` or `Node.confirmed`")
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
export function loaded(node: Live, load: Effect.Effect<Track, unknown, any>) {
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

/** A sound that has begun. The next node takes it up when the end of the one before was a wrong guess. */
class Playback implements Holder {
  readonly cursor = new Cursor()
  track: Track | undefined
  voice: Voice | undefined
  /** Something else has the voice that it had. */
  waits = false
  over = false
  gain = 0
  look: Look = { near: 1, pan: 0, lowpass: undefined }
  constructor(
    private readonly desk: Desk, readonly clip: Clip | Stream, readonly loop: boolean, readonly bus: Bus | Master, readonly priority: number
  ) {}
  /** Whether it is what another node asks for. */
  is(other: Playback) {
    return urlOf(this.clip) === urlOf(other.clip) && "kind" in this.clip === "kind" in other.clip
      && this.loop === other.loop && this.bus === other.bus && this.priority === other.priority
  }
  lose() {
    this.waits = true
    this.quiet(soft)
  }
  /** Go on without a voice. */
  quiet(seconds: number) {
    const { voice, cursor, desk } = this
    if (!voice) return
    if (voice.stream) cursor.put(voice.stream.place(), desk.driver.clock())
    voice.stop(Math.max(seconds, soft))
    this.voice = undefined
    desk.give(this)
  }
}
const urlOf = (clip: Clip | Stream) => "kind" in clip ? clip.url : clip.source.url
/** Which node it is, as seen from the one that follows a game node. */
const pathIn = (node: Live): string => followedOf(node) ? "" : `${pathIn(node.parent!)}/${node.name}`

export interface Playing {
  readonly clip: Clip | Stream
  readonly bus?: Bus
  readonly priority?: number
  readonly loop?: boolean
  readonly playing?: Bound<boolean>
  readonly gain?: Bound<number>
  readonly rate?: Bound<number>
  readonly from?: Point
  readonly pan?: Bound<number>
  readonly lowpass?: Bound<number>
  readonly fade?: Duration.Input
}

export const sounding = (props: Playing): Effect.Effect<{ readonly ended: Heard<void> }, never, Making | OnPage | Mixer> => Effect.gen(function*() {
  const desk = yield* Mixer, node: Live = yield* Making, { tree } = node, { driver } = desk
  pageOf(node)
  if (node.guessed) throw guessed(node)
  const { clip, loop = false, bus = master, priority = 0, from } = props, fade = secondsOf(props.fade ?? 0)
  const answer = loaded(node, driver.load(clip)), ended = yield* signal()
  const playing = surely(props.playing ?? true, false), level = surely(props.gain ?? 1, 0)
  const how = reading({ rate: props.rate ?? 1, pan: props.pan ?? 0, lowpass: props.lowpass })
  const asked = Effect.suspend(() => {
    const now = how()
    return Effect.isEffect(now) ? now : Effect.succeed(now)
  }) as Run<Omit<Look, "near"> & { readonly rate: number }>

  const followed = followedBy(node), path = followed ? pathIn(node) : "", fresh = new Playback(desk, clip, loop, bus, priority)
  const own = (followed && desk.resume(followed, path, (held): held is Playback => held instanceof Playback && held.is(fresh))) ?? fresh
  const { cursor } = own
  let told = false

  node.processes.push(Effect.gen(function*() {
    if (told) return
    desk.beat(tree)
    // While its game node is only a guess it has not begun, and once every machine agrees on the end it is over.
    if (followed && !followed.isThere()) {
      own.waits = false
      own.quiet(fade)
      return cursor.hold(driver.clock())
    }
    // Whether it is heard. What is told from here on follows from nothing that is predicted, so that comes first.
    const wants = yield* playing, loud = gainOf(yield* level), got = answer()
    if (got && "track" in got) own.track ??= got.track
    const { track, voice } = own
    const end = own.over ? "ended"
      : voice?.stream ? voice.stream.end()
      : track ? !loop && cursor.at(driver.clock()) >= track.seconds ? "ended" : undefined
      : got && "error" in got ? got.error : undefined
    if (end !== undefined) {
      told = own.over = true
      voice?.done()
      own.voice = undefined
      desk.give(own)
      if (end !== "ended") yield* desk.report(urlOf(clip), end)
      return yield* ended.emit()
    }

    // How it sounds.
    const { rate, ...said } = yield* asked
    const next = looking(rate, { near: 1, ...said, ...from && reaching(from, yield* spotOf(desk, node, from.space)) })
    if (!track) return
    const at = driver.soon()
    if (rate !== cursor.rate) {
      cursor.turn(rate, at)
      voice?.rate(rate, at)
    }
    // What is held or silent takes no voice, and asks for one as a new sound does.
    const silent = loud === 0 || next.near === 0
    if (!wants || silent) {
      own.waits = false
      own.quiet(fade)
    }
    if (!wants) return cursor.hold(driver.clock())
    // The place of one that is silent moves on, so it comes back where it would be.
    cursor.go(at)
    if (silent) return
    if (own.voice) {
      if (loud !== own.gain) own.voice.gain(loud, Math.max(fade, tree.dt))
      if (next.near !== own.look.near || next.pan !== own.look.pan || next.lowpass !== own.look.lowpass) own.voice.look(next)
    } else if (desk.take(own, own.waits)) {
      const place = cursor.at(at), offset = loop && track.seconds < Infinity ? place % track.seconds : place
      own.waits = false
      own.voice = track.play({ bus, loop, offset, at, gain: loud, rate, look: next, fade: Math.max(fade, offset > 0 ? soft : 0) })
    } else own.waits = true
    own.gain = loud
    own.look = next
  }))
  node.undo.push(() => {
    const end = () => own.quiet(fade)
    if (followed?.mayReturn()) desk.keep({ followed, path, held: own, end })
    else end()
  })
  return { ended }
})
