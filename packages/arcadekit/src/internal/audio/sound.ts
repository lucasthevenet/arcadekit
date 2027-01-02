/** What a sound does on each tick: ask what is bound, work out what is heard, and tell its voice what changed. */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type { Bound } from "../../browser/Renderer.js"
import { type Heard, type OnPage, signal } from "../../Node.js"
import { deltaOf } from "../node/time.js"
import { Current, type Live, Making, pageOf, pathOf, type Run } from "../node/tree.js"
import { hostOf } from "../page/host.js"
import { reading } from "../page/drawing.js"
import { followedBy } from "../page/follow.js"
import { gainOf, guessed, looking, pathIn, secondsOf, surely } from "./ask.js"
import { Cursor } from "./cursor.js"
import { type Desk, type Holder, Mixer, soft } from "./desk.js"
import { type Point, reaching, spotOf } from "./places.js"
import { type Member, type Step, stepOf } from "./step.js"
import { type Bus, type Clip, type Look, type Master, master, type Moment, type Stream, type Track, type Voice } from "./device.js"

/** Seconds that a stream may be off before its cursor is put right. */
const slack = 0.001

/** Load for as long as a node lives. */
export function loaded(node: Live, load: Effect.Effect<Track, unknown, any>) {
  let answer: { readonly track: Track } | { readonly error: unknown } | undefined
  hostOf(node).fork(node, Effect.matchEffect(load, {
    onFailure: error => Effect.sync(() => { answer = { error } }),
    onSuccess: track => Effect.suspend(() => {
      answer = { track }
      return Effect.never
    })
  }))
  return () => answer
}

/** A sound that has begun. The next node takes it up when the end of the one before was a wrong guess. */
class Playback implements Holder, Member {
  /** Where it is in its clip. Those in step share one. */
  cursor = new Cursor()
  /** What keeps it in step with others. */
  step: Step | undefined
  wants = false
  track: Track | undefined
  voice: Voice | undefined
  /** Where a stream was told to begin, until it does. Its data takes a moment, and its clip stands still until then. */
  begins: number | undefined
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
  /** Be in step with others from now on, or with the same ones as before. */
  join(step: Step) {
    if (this.step === step) return
    this.step?.leave(this)
    this.quiet(soft)
    this.step = step
    this.cursor = step.cursor
    step.join(this)
  }
  /** Say whether it plays. While it does not, it holds its place, and those in step with it go on. */
  play(wants: boolean) {
    if (this.step) {
      if (this.wants !== wants) {
        this.wants = wants
        this.step.settle()
      }
    } else if (!wants) this.cursor.hold(this.desk.driver.clock())
  }
  /** A stream begins late, and waits when its data does. So the past of the cursor is what the stream says, tick by tick. */
  follow(place: number) {
    const { cursor, desk: { driver }, track, loop, begins } = this, now = driver.clock(), seconds = track?.seconds ?? Infinity
    if (begins !== undefined && Math.abs(place - begins) > slack) {
      this.begins = undefined
      // How far it has come says when it began.
      cursor.go(now - Math.max(0, place - begins) / cursor.rate)
    }
    const off = Math.abs(place - (loop && seconds < Infinity ? cursor.at(now) % seconds : cursor.at(now)))
    if (Math.min(off, seconds - off) > slack) cursor.put(place, now)
  }
  /** It is gone. */
  leave(fade: number) {
    this.quiet(fade)
    if (!this.step) this.cursor.hold(this.desk.driver.clock())
    this.step?.leave(this)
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
    this.voice = this.begins = undefined
    desk.give(this)
  }
}
const urlOf = (clip: Clip | Stream) => "kind" in clip ? clip.url : clip.source.url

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

/** The moment that a node means, this many of its seconds ago. Where time goes slowly for it, that is longer ago. */
export function momentOf(node: Live, ago: number): Moment {
  if (!Number.isFinite(ago)) throw new RangeError(`\`ago\` is ${ago}, and has to be a number of seconds`)
  const { time, since } = hostOf(node).moment(), pace = deltaOf(node) / node.tree.dt, real = pace > 0 ? ago / pace : 0
  return { time: time / 1000 - real, since: since - real }
}

export interface Sounding {
  readonly ended: Heard<void>
  readonly position: (ago?: number) => Effect.Effect<number, never, Current>
}
export const sounding = (props: Playing): Effect.Effect<Sounding, never, Making | OnPage | Mixer> => Effect.gen(function*() {
  const desk = yield* Mixer, node: Live = yield* Making, { tree } = node, { driver } = desk
  pageOf(node)
  if (node.guessed) throw guessed(node)
  const { clip, loop = false, bus = master, priority = 0, from } = props, fade = secondsOf("fade", props.fade ?? 0)
  const answer = loaded(node, driver.load(clip)), ended = yield* signal()
  const playing = surely(props.playing ?? true, false), level = surely(props.gain ?? 1, 0)
  const how = reading({ rate: props.rate ?? 1, pan: props.pan ?? 0, lowpass: props.lowpass })
  const asked = Effect.suspend(() => {
    const now = how()
    return Effect.isEffect(now) ? now : Effect.succeed(now)
  }) as Run<Omit<Look, "near"> & { readonly rate: number }>

  const followed = followedBy(node), path = followed ? pathIn(node) : "", fresh = new Playback(desk, clip, loop, bus, priority)
  const own = (followed && desk.resume(followed, path, (held): held is Playback => held instanceof Playback && held.is(fresh))) ?? fresh
  let told = false
  desk.buses.use(bus)
  // What keeps it in step may be said below it, so it looks once the nodes that are being made are there.
  yield* tree.later(() => Effect.sync(() => {
    const step = stepOf(node)
    if (!step) return
    if ("kind" in clip) throw new TypeError(`${pathOf(node)} is a stream, which has no exact start, so it cannot be in step`)
    if (props.rate !== undefined) throw new TypeError(`${pathOf(node)} is in step with others, so it has their rate. Say it with \`Audio.inStep\``)
    own.join(step)
  }))

  node.processes.push(Effect.gen(function*() {
    // Its end is heard after it, so the device has to go on.
    desk.beat(tree)
    if (told) return
    // While its game node is only a guess it has not begun, and once every machine agrees on the end it is over.
    if (followed && !followed.isThere()) {
      own.waits = false
      own.quiet(fade)
      return own.play(false)
    }
    // Whether it is heard. What is told from here on follows from nothing that is predicted, so that comes first.
    const wants = yield* playing, loud = gainOf(yield* level), got = answer()
    if (got && "track" in got) own.track ??= got.track
    const { track, voice, cursor } = own
    const end = own.over ? "ended"
      : voice?.stream ? voice.stream.end()
      : track ? !loop && cursor.at(driver.clock()) >= track.seconds ? "ended" : undefined
      : got && "error" in got ? got.error : undefined
    if (end !== undefined) {
      told = own.over = true
      // Its last place is of the tick before.
      if (end === "ended" && voice?.stream && track) cursor.put(track.seconds, driver.clock())
      voice?.done()
      own.voice = undefined
      desk.give(own)
      own.leave(0)
      if (end !== "ended") yield* desk.report(urlOf(clip), end)
      return yield* ended.emit()
    }

    if (voice?.stream) own.follow(voice.stream.place())

    // How it sounds.
    const { rate, ...said } = yield* asked
    const next = looking(rate, { near: 1, ...said, ...from && reaching(from, yield* spotOf(desk, node, from.space)) })
    own.play(wants)
    if (!track) return
    const at = driver.soon(), shared = own.step !== undefined
    if (!shared && rate !== cursor.rate) {
      // A stream takes it at once.
      cursor.turn(rate, voice?.stream ? driver.clock() : at)
      voice?.rate(rate, at)
    }
    // What is held or silent takes no voice, and asks for one as a new sound does.
    const silent = loud === 0 || next.near === 0
    if (!wants || silent) {
      own.waits = false
      own.quiet(fade)
    }
    if (!wants) return
    // The place of one that is silent moves on, so it comes back where it would be. Those in step go when all are loaded.
    if (!shared && own.begins === undefined) cursor.go(at)
    if (silent || shared && !cursor.runs) return
    if (own.voice) {
      if (loud !== own.gain) own.voice.gain(loud, Math.max(fade, tree.dt))
      if (next.near !== own.look.near || next.pan !== own.look.pan || next.lowpass !== own.look.lowpass) own.voice.look(next)
    } else if (desk.take(own, own.waits)) {
      const place = cursor.at(at), offset = loop && track.seconds < Infinity ? place % track.seconds : place
      own.waits = false
      own.voice = track.play({ bus, loop, offset, at, gain: loud, rate: cursor.rate, look: next, fade: Math.max(fade, offset > 0 ? soft : 0) })
      if (own.voice.stream) {
        own.begins = offset
        cursor.hold(driver.clock())
      }
    } else own.waits = true
    own.gain = loud
    own.look = next
  }))
  node.undo.push(() => {
    const end = () => own.leave(fade)
    if (followed?.mayReturn()) desk.keep({ followed, path, held: own, end })
    else end()
  })
  const position = (ago = 0) => Effect.map(Current, asker => {
    const moment = momentOf(asker, ago), { track, cursor, step } = own
    // Nobody has heard anything of it.
    if (!track) return 0
    // A press comes before the sounds of its tick, and the device has to know of the tick first.
    if (asker.tree.beat) desk.beat(asker.tree)
    const heard = driver.heard(moment) - driver.late(bus), place = (step ?? cursor).at(heard)
    return loop && track.seconds < Infinity ? place % track.seconds : Math.min(place, track.seconds)
  })
  return { ended, position }
})
