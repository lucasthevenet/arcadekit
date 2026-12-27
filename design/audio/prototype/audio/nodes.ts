/** What nodes do on each tick: ask what is bound, work out what is heard, and tell the device what changed. */
import { Context, Duration, Effect } from "effect"
import { Node, Node2D, type Node3D } from "arcadekit"
import { Quat } from "arcadekit/math"
import {
  contextOf, Current, Making, pageOf, type Run, Wiring, within
} from "../../../../packages/arcadekit/dist/internal/node/tree.js"
import { type Followed, followedBy, followedOf } from "../../../../packages/arcadekit/dist/internal/page/follow.js"
import { layerOf, standing } from "../../../../packages/arcadekit/dist/internal/page/standing.js"
import type { MixProps, Shot, SoundProps } from "./Audio.ts"
import { agreedOn, type Asking, type Desk, type Held, soft } from "./desk.ts"
import { type Bus, type Clip, type Live, type Look, type Master, type Point, type Space, type Stream, type Track } from "./device.ts"

/** The device of the program. `WebAudio.layer` provides one for a browser and `Audio.silent` one for a test. */
export class Mixer extends Context.Service<Mixer, {
  /** @internal */
  readonly desk: Desk
}>()("arcadekit/Audio/Mixer") {}

const secondsOf = (input: Duration.Input | undefined) => input === undefined ? 0 : Duration.toSeconds(Duration.fromInputUnsafe(input))
/** What says how something sounds may be a prediction, and what is done after it has been asked is none because of it. */
const shown = <A>(run: Run<A>) => Effect.flatMap(Current, ({ tree }) => {
  const { guess } = tree
  return Effect.ensuring(run, Effect.sync(() => { tree.guess = guess }))
}) as Run<A>
const guessed = (what: string) => new TypeError(`${what} follows from something that was only predicted, so it could be heard for a tick that never was. Use \`.confirmed\` or \`Node.confirmed\``)
const ask = <A>(value: A | Effect.Effect<A, never, any>): Run<A> => (Effect.isEffect(value) ? value : Effect.succeed(value)) as Run<A>
/** The answer of the confirmed tick. While the game node is not in it, the last answer holds. */
const surely = <A>(value: A | Effect.Effect<A, never, any>) => {
  let last: A | undefined
  return Effect.map(Node.confirmed(ask(value)) as Run<A | undefined>, now => last = now === undefined ? last : now)
}
/** Which node it is, as seen from the page node that follows a game node. */
const pathIn = (node: Live): string => followedOf(node) ? "" : `${pathIn(node.parent!)}/${node.name}`

// ---------------------------------------------------------------------------------------------------------------------
// Ears
// ---------------------------------------------------------------------------------------------------------------------

const listening = new WeakMap<Live, Space<any>>()
export const heardFrom = (space: Space<any>) => Effect.gen(function*() {
  yield* Mixer
  const node = yield* Making
  pageOf(node)
  listening.set(node, space)
}) as Effect.Effect<void, never, any>

/** Turn towards a point, as a camera with `lookAt` does. */
function facing({ x, y, z }: Node3D.Pose, [toX, toY, toZ]: readonly [number, number, number]) {
  const right = toX - x, front = z - toZ, yaw = Math.atan2(-right, front), pitch = Math.atan2(toY - y, Math.hypot(right, front))
  return Quat.multiply(Quat.make(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)), Quat.make(Math.sin(pitch / 2), 0, 0, Math.cos(pitch / 2)))
}

function earsOf(desk: Desk, space: Space<any>, asker: Live): any {
  const { tree } = asker
  let top = asker
  while (top.parent && !layerOf(space, top)) top = top.parent
  const known = desk.ears.get(top) ?? new Map<object, unknown>()
  desk.ears.set(top, known)
  if (known.has(space)) return known.get(space)
  const find = (node: Live, is: (node: Live) => boolean): Live | undefined => {
    if (node.freed || node !== top && layerOf(space, node)) return undefined
    if (is(node)) return node
    for (const child of node.children) {
      const found = find(child, is)
      if (found) return found
    }
    return undefined
  }
  const camera = (node: Live) => node.drawings.find(({ _tag, by }) => _tag === "Camera" && by.renderer.stage.space === space)
  const own = find(top, node => listening.get(node) === space), seen = own ? undefined : find(top, node => camera(node) !== undefined)
  let pose = (own ?? seen) && standing(space, (own ?? seen)!, 1)
  if (seen && pose && space !== Node2D.space) {
    // The real module asks the renderer, which knows what the props of its camera mean.
    const drawing = camera(seen) as { readonly look: (at: object) => unknown }
    const { lookAt } = tree.read(seen, () => drawing.look({ alpha: 1, size: [0, 0] }) as never) as { readonly lookAt?: readonly [number, number, number] }
    if (lookAt) pose = { ...pose, rotation: facing(pose, lookAt) }
  }
  if (!pose && space === Node2D.space) {
    // A plane without a camera shows its origin in the corner, so its middle is what is looked at.
    let on: Live | undefined = asker
    while (on && !on.screen) on = on.parent
    const [width, height] = on?.screen?.size ?? [0, 0]
    pose = { x: width / 2, y: height / 2, angle: 0 }
  }
  known.set(space, pose ?? space.identity)
  return known.get(space)
}

/** What the distance leaves of a sound, and the side it comes from. Closer than `near` it is on both sides. */
export function carried(ears: Node2D.Pose | Node3D.Pose, at: Node2D.At | Node3D.At, near: number, far = Infinity): Pick<Look, "near" | "pan"> {
  const x = at.x - ears.x, y = at.y - ears.y, z = "z" in at && "z" in ears ? at.z - ears.z : 0
  const away = Math.hypot(x, y, z), side = "rotation" in ears ? Quat.rotate(Quat.inverse(ears.rotation), { x, y, z }).x
    : x * Math.cos(ears.angle) + y * Math.sin(ears.angle)
  const left = far === Infinity ? 1 : Math.min(1, Math.max(0, (far - away) / (far - near)))
  return { near: near / Math.max(away, near) * left, pan: side / Math.max(away, near) }
}
/** How a node hears a point that is seen from it, or nothing while it is nowhere. */
function placed(desk: Desk, node: Live, { space, at, near, far }: Point): Pick<Look, "near" | "pan"> | undefined {
  const here = standing(space, node, 1)
  if (here === undefined) return undefined
  return carried(earsOf(desk, space, node), at ? space.compose(here, at) : here, near, far)
}

// ---------------------------------------------------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------------------------------------------------

/** Where a clip is. It follows from when it started and how fast it went, so no voice has to be asked. */
class Cursor {
  private position = 0
  private since: number | undefined
  rate = 1
  get runs() {
    return this.since !== undefined
  }
  at(time: number) {
    return this.since === undefined ? this.position : this.position + Math.max(0, time - this.since) * this.rate
  }
  go(time: number) {
    this.since = Math.max(time, this.since ?? 0)
  }
  hold(time: number) {
    this.position = this.at(time)
    this.since = undefined
  }
  turn(rate: number, time: number) {
    if (this.runs) {
      this.position = this.at(time)
      this.since = time
    }
    this.rate = rate
  }
}
interface Member {
  wants: boolean
  /** Loaded, or known to stay silent. */
  ready: boolean
  voice: Held | undefined
}
/** Sounds that share a cursor. A sound that is not kept in step has one of its own. */
class Step {
  readonly cursor = new Cursor()
  readonly members = new Set<Member>()
  readonly rate: Run<number>
  constructor(rate: number | Effect.Effect<number, never, any>) {
    this.rate = ask(rate)
  }
  beat(desk: Desk, { tree }: Live): Run {
    const { cursor } = this
    return Effect.map(this.rate, rate => {
      if (!(rate > 0)) throw new RangeError(`A sound cannot have a rate of ${rate}. Use \`playing\` to hold it`)
      const time = desk.driver.soon(tree), wanted = [...this.members].filter(it => it.wants)
      if (rate !== cursor.rate) {
        cursor.turn(rate, time)
        for (const { voice } of this.members) voice?.rate(rate, time)
      }
      if (wanted.length === 0) {
        if (cursor.runs) cursor.hold(desk.driver.clock(tree))
      } else if (!cursor.runs && wanted.every(it => it.ready)) cursor.go(time)
    })
  }
}
const steps = new WeakMap<Live, Step>()
const stepOf = (node: Live | undefined): Step | undefined => node && (steps.get(node) ?? stepOf(node.parent))

export const beatOf = (desk: Desk, tree: Live["tree"]): Run => Effect.sync(() => desk.beat(tree))

export const instep = (rate: number | Node.Reading<number>) => Effect.gen(function*() {
  const { desk } = yield* Mixer, node = yield* Making, step = new Step(rate)
  pageOf(node)
  steps.set(node, step)
  node.processes.push(Effect.suspend(() => step.beat(desk, node)))
})

// ---------------------------------------------------------------------------------------------------------------------
// Sounds
// ---------------------------------------------------------------------------------------------------------------------

/** Load for as long as a node lives. The answer is there at once when the device has nothing to load. */
function loaded(desk: Desk, owner: Live, clip: Clip | Stream) {
  let track: Track | "failed" | undefined
  pageOf(owner).fork(owner, Effect.matchCauseEffect(desk.load(clip), {
    onFailure: cause => Effect.sync(() => {
      track = "failed"
      desk.log(cause)
    }),
    onSuccess: made => Effect.suspend(() => {
      track = made
      desk.hurry(owner.tree)
      return Effect.never
    })
  }))
  return () => track
}

export const sounding = (props: SoundProps) => Effect.gen(function*() {
  const { desk } = yield* Mixer, node = yield* Making, { tree } = node, { driver } = desk
  pageOf(node)
  if (node.guessed) throw guessed("This sound")
  const { clip, loop = false, bus = { _tag: "Master", name: "master" } as Master, priority = 0, from } = props
  const fade = secondsOf(props.fade), ended = yield* Node.signal(), track = loaded(desk, node, clip)
  const shared = stepOf(node), followed = followedBy(node), path = followed ? pathIn(node) : ""
  if (shared && "kind" in clip) throw new TypeError("A stream has no exact start, so it cannot be in step")
  if (shared && props.rate !== undefined) throw new TypeError("What is in step has one rate. Give it to `Audio.inStep`")
  const before = followed && desk.take(followed, path) as { readonly step: Step; readonly me: Member; readonly gain: number } | undefined
  const step = shared ?? before?.step ?? new Step(props.rate ?? 1)
  const me: Member = before?.me ?? { wants: false, ready: false, voice: undefined }
  step.members.add(me)
  const playing = surely(props.playing ?? true), level = surely(props.gain ?? 1), pan = ask(props.pan ?? 0), lowpass = ask(props.lowpass)
  let over = false, gain = before?.gain ?? 0, look: Look = { near: 1, pan: 0, lowpass: undefined }
  const stop = () => {
    me.voice?.stop(Math.max(fade, soft))
    me.voice = undefined
  }
  node.processes.push(Effect.gen(function*() {
    desk.beat(tree)
    const loadedNow = track(), there = !followed || agreedOn(followed) === "there"
    me.ready = loadedNow !== undefined
    if (over) return
    // Whether it is heard.
    const wants = there && (yield* playing) === true, now = (yield* level) ?? 0
    me.wants = wants && loadedNow !== "failed"
    if (!shared) yield* shown(step.beat(desk, node))
    // The last one that stops takes the time with it, and not one tick later.
    if (!me.wants && step.cursor.runs && ![...step.members].some(it => it.wants)) step.cursor.hold(driver.clock(tree))
    if (loadedNow === "failed") {
      over = true
      return yield* ended.emit()
    }
    // How it sounds.
    const place = yield* shown(from ? Effect.sync(() => placed(desk, node, from)) : Effect.map(pan, pan => ({ near: 1, pan })))
    const next: Look = { ...place ?? { near: 0, pan: 0 }, lowpass: yield* shown(lowpass) }
    if (!loadedNow || !step.cursor.runs) return me.voice && !wants ? stop() : undefined
    const time = driver.soon(tree), at = step.cursor.at(time), { seconds } = loadedNow
    if (!loop && step.cursor.at(driver.clock(tree)) >= seconds) {
      over = true
      me.wants = false
      stop()
      return yield* ended.emit()
    }
    // What is silent takes no voice. Its cursor goes on, so it comes back in the right place.
    if (!me.wants || now === 0 || next.near === 0) stop()
    else if (me.voice) {
      if (now !== gain) me.voice.gain(now, Math.max(fade, tree.dt))
      if (next.near !== look.near || next.pan !== look.pan || next.lowpass !== look.lowpass) me.voice.look(next)
    } else {
      const offset = loop ? at % seconds : at
      me.voice = desk.start(tree, {
        track: loadedNow, bus, loop, offset, gain: now, rate: step.cursor.rate, look: next, priority,
        fade: Math.max(fade, offset > 0 ? soft : 0)
      }, time, () => {}, () => { me.voice = undefined })
    }
    gain = now
    look = next
  }))
  node.undo.push(() => {
    const end = () => {
      step.members.delete(me)
      stop()
    }
    // The end of the game node may be a guess. Until every machine agrees, it goes on as it was.
    if (followed?.last() && !shared && me.voice && agreedOn(followed) === "there") desk.keep({ followed, path, held: { step, me, gain }, end })
    else end()
  })
  return { ended }
})

// ---------------------------------------------------------------------------------------------------------------------
// Shots
// ---------------------------------------------------------------------------------------------------------------------

type Telling = Shot | ((value: unknown) => Shot | undefined | Effect.Effect<Shot | undefined, never, any>)
export const cued = (signal: unknown, clip: Clip | readonly Clip[], shot: Telling) => Effect.gen(function*() {
  const { desk } = yield* Mixer, node = yield* Current, { owner } = yield* Wiring, { tree } = node
  const tracks = (Array.isArray(clip) ? clip as readonly Clip[] : [clip as Clip]).map(clip => loaded(desk, owner, clip))
  const followed = followedBy(node)
  let last = -1
  /** `last` is where it was when it left. */
  const play = (value: unknown, was?: Pick<Look, "near" | "pan">): Run => tree.guess ? Effect.die(guessed("This cue")) : Effect.map(
    // Whether there is a shot is asked of the confirmed tick, as everything is that can turn silence into sound.
    Node.confirmed(Effect.suspend(() => ask(typeof shot === "function" ? shot(value) as Shot | undefined : shot))) as Run<Shot | undefined>,
    one => {
      const place = one?.from ? was ?? placed(desk, node, one.from) : { near: 1, pan: one?.pan ?? 0 }
      if (!one || !place || place.near === 0) return
      // Another one than the last time.
      const pick = tracks.length === 1 ? 0 : (last + 1 + Math.floor(Math.random() * (last < 0 ? tracks.length : tracks.length - 1))) % tracks.length
      last = pick
      desk.shoot(tracks, tree, tracks[pick]!, {
        bus: one.bus ?? { _tag: "Master", name: "master" }, loop: false, offset: 0, gain: one.gain ?? 1, rate: one.rate ?? 1, fade: 0,
        priority: one.priority ?? 0, look: { ...place, lowpass: one.lowpass }
      })
    }
  )
  yield* Node.connect(signal as Node.Heard<unknown>, value => Effect.suspend(() => play(value)))
  owner.processes.push(beatOf(desk, tree))
  // What a game node says at its end is confirmed when this node is gone already, so somebody has to stay and listen.
  if (!followed || Effect.isEffect(signal)) return
  const channel = (signal as Node.Heard<unknown>)["~arcadekit/Node/Signal"], path = `${pathIn(node)}/${owner.processes.length}`
  const before = desk.take(followed, path) as (() => void) | undefined
  before?.()
  owner.undo.push(() => {
    const ear = followed.ears.find(it => it.sure === channel), { heard, match } = followed
    if (!ear || !followed.last() || agreedOn(followed) === "gone") return
    const stays = { ears: [] } as unknown as Followed, { node: id, at, born } = ear.key
    const context = contextOf(node) as Context.Context<any>, from = typeof shot === "function" ? undefined : shot.from
    const was = from && placed(desk, node, from)
    // It listens anew, because the match forgets the ears of the node that goes.
    const sure = heard.listen(stays, "", { node: { id, born }, at } as never).confirmed as Node.Heard<unknown>
    sure["~arcadekit/Node/Signal"].add({
      node: match.node, owner: match.node, seq: 0, hear: value => Effect.provide(play(value, was), context) as Run
    })
    const end = () => heard.forget(stays)
    desk.keep({ followed, path, held: end, end })
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Buses
// ---------------------------------------------------------------------------------------------------------------------

export const mixed = (bus: Bus | Master, { gain = 1, lowpass, sends = [], fade }: MixProps) => Effect.gen(function*() {
  const { desk } = yield* Mixer, node = yield* Making, { tree } = node, followed = followedBy(node), seconds = secondsOf(fade)
  pageOf(node)
  const reaches = (from: Bus, to: string): boolean => from.name === to || (from.sends ?? []).some(it => reaches(it.to, to))
  if (sends.some(({ to }) => reaches(to, bus.name))) throw new RangeError(`${bus.name} would send to itself`)
  const level = surely(gain)
  let asking: Asking | undefined, shown = ""
  const beat: Run = Effect.gen(function*() {
    desk.beat(tree)
    if (followed && agreedOn(followed) === "early") return
    const now: Asking = {
      bus, gain: (yield* level) ?? 1, lowpass: yield* ask(lowpass),
      sends: new Map(yield* Effect.forEach(sends, ({ to, gain }) => Effect.map(ask(gain), gain => [to, gain] as const)))
    }
    const text = JSON.stringify([now.gain, now.lowpass, [...now.sends.values()]])
    if (text === shown) return
    shown = text
    const before = asking
    asking = now
    if (before) desk.forget(before)
    desk.ask(tree, now, Math.max(seconds, tree.dt))
  })
  node.processes.push(beat)
  // From the start, so that a page that opens muted does not begin with a sound.
  yield* tree.later(() => within(node, () => beat))
  node.undo.push(() => { if (asking) desk.letGo(tree, asking, Math.max(seconds, soft)) })
})
