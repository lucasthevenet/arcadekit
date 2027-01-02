/** What a cue does each time its signal is told: ask how the shot sounds, pick a clip, and give it to the desk. */
import * as Effect from "effect/Effect"
import * as Random from "effect/Random"
import { type Heard, type OnPage } from "../../Node.js"
import * as Node2D from "../../Node2D.js"
import * as Node3D from "../../Node3D.js"
import { type Channel, type Current, type Live, type Making, making, pageOf, type Run, type Space, type Tree, within } from "../node/tree.js"
import { followedBy, isAbsent, speakerOf } from "../page/follow.js"
import { pagedOf } from "../page/paged.js"
import { gainOf, guessed, looking } from "./ask.js"
import { type Desk, Mixer } from "./desk.js"
import { type Bus, type Clip, master } from "./device.js"
import { type Point, reaching, type Spot, spotOf } from "./places.js"
import { loaded } from "./sound.js"

export interface Firing {
  readonly bus?: Bus
  readonly priority?: number
  readonly from?: Point
  readonly pan?: number
  readonly gain?: number
  readonly rate?: number
  readonly lowpass?: number
}
type Answer = Firing | undefined
export type Firings = Firing | ((value: any) => Answer | Effect.Effect<Answer, never, any>)

/** Ask about the last tick that every machine agrees on, or of a game node that is gone in it, the last one that had it. */
const lastly = (tree: Tree, ask: () => Run<Answer>): Run<Answer> => Effect.suspend(() => {
  tree.agreed = "last"
  return Effect.suspend(ask).pipe(
    Effect.catchDefect(error => isAbsent(error) ? Effect.undefined : Effect.die(error)),
    Effect.ensuring(Effect.sync(() => { tree.agreed = false }))
  )
})

/**
 * Where a node is, for each space that a shot may be in, before it goes. That it was asked says nothing of who asks. A
 * function names its space only with a shot, so a camera that cannot say where it is fails the shot that needs it, and not
 * the cue that never does.
 */
function spots(desk: Desk, node: Live, shot: Firings): ReadonlyMap<Space<any>, () => Spot | undefined> {
  const { tree } = node, { guess } = tree
  const spaces: readonly Space<any>[] = typeof shot === "function" ? [Node2D.space, Node3D.space] : shot.from ? [shot.from.space] : []
  const all = new Map(spaces.map((space): [Space<any>, () => Spot | undefined] => {
    try {
      const spot = tree.read(node, () => spotOf(desk, node, space))
      return [space, () => spot]
    } catch (error) {
      return [space, () => { throw error }]
    }
  }))
  tree.guess = guess
  return all
}

export const cueing = (
  signal: Heard<unknown> | Effect.Effect<Heard<unknown>, never, any>, clip: Clip | readonly Clip[], shot: Firings
): Effect.Effect<void, never, Current | Making | OnPage | Mixer> => Effect.gen(function*() {
  const desk = yield* Mixer, node = yield* making("Audio.cue"), { tree } = node, seq = tree.seq++
  pageOf(node)
  if (node.guessed) throw guessed(node)
  const tracks = (Array.isArray(clip) ? clip as readonly Clip[] : [clip as Clip]).map(clip =>
    loaded(node, Effect.tapError(desk.driver.load(clip), error => desk.report(clip.source.url, error))))
  const followed = followedBy(node)
  let last = -1, was: ReturnType<typeof spots> | undefined
  desk.tend(node)
  if (typeof shot !== "function") desk.buses.use(shot.bus ?? master)

  const play = (value: unknown, own: boolean): Run => Effect.gen(function*() {
    if (tree.guess) throw guessed(node, "is told something")
    desk.beat(tree)
    // A game node that is still a guess is silent, whoever says something. What it says itself is no guess any more.
    if (followed && !own && !followed.wasThere()) return
    const one = typeof shot !== "function" ? shot : yield* lastly(tree, () => {
      const answer = shot(value)
      return Effect.isEffect(answer) ? answer as Run<Answer> : Effect.succeed(answer)
    })
    if (!one) return
    const { from, bus = master, priority = 0, rate = 1 } = one, gain = gainOf(one.gain ?? 1)
    const spot = from && (was ? was.get(from.space)?.() : yield* spotOf(desk, node, from.space))
    const look = looking(rate, { ...from ? reaching(from, spot) : { near: 1, pan: one.pan ?? 0 }, lowpass: one.lowpass })
    if (gain === 0 || look.near === 0) return
    // Another clip than the last time, of those that can be heard at all.
    const able = tracks.flatMap((answer, i) => { const now = answer(); return now && "error" in now ? [] : [i] })
    const others = able.length > 1 ? able.filter(i => i !== last) : able
    if (others.length === 0) return
    last = others.length === 1 ? others[0]! : others[yield* Random.nextIntBetween(0, others.length, { halfOpen: true })]!
    const chosen = tracks[last]!
    desk.shoot({
      of: tracks, tree, bus, priority, start: { bus, loop: false, offset: 0, gain, rate, look, fade: 0 },
      track() {
        const now = chosen()
        return now && ("error" in now ? "failed" : now.track)
      }
    })
  })

  const join = (heard: Heard<unknown>) => {
    const channel: Channel = heard["~arcadekit/Node/Signal"], speaker = speakerOf(channel), own = speaker !== undefined && speaker === followed
    // What tells it may be what ends this node too, as the click that closes a menu.
    const leave = channel.add({ node, owner: node, seq, hear: value => play(value, own) as Run, aside: true })
    // The last word of a game node is confirmed when this node is gone. The signal lasts until then, and this with it.
    node.undo.push(() => { if (!speaker?.maySpeak()) leave() })
  }
  ;(pagedOf(node).parting ??= []).push(() => { was = spots(desk, node, shot) })
  if (followed) node.processes.push(Effect.sync(() => followed.look()))
  if (!Effect.isEffect(signal)) return join(signal)
  yield* tree.later(() => tree.connecting(null, within(node, () => Effect.map(signal as Effect.Effect<Heard<unknown>>, join))))
})
