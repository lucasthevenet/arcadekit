/** Sounds that stay in step: they have one clock, and each of them is where that is. */
import * as Effect from "effect/Effect"
import type { Bound } from "../../browser/Renderer.js"
import type { OnPage } from "../../Node.js"
import { type Live, type Making, making, pageOf, pathOf, type Run } from "../node/tree.js"
import { followedBy } from "../page/follow.js"
import { checked, guessed, pathIn } from "./ask.js"
import { Cursor } from "./cursor.js"
import { type Desk, Mixer } from "./desk.js"
import type { Voice } from "./device.js"

export interface Member {
  /** Whether it plays, also when nobody can hear it at the moment. */
  readonly wants: boolean
  /** Whether it is loaded. */
  readonly track: unknown
  readonly voice: Voice | undefined
}
/** Ticks without a layer after which the clock stands still. A layer of the next mode asks one tick after the last one went. */
const patience = 3

export class Step {
  readonly cursor = new Cursor()
  private readonly members = new Set<Member>()
  /** Since when no layer plays, on the clock of the device, and for how many ticks. */
  private rest: { readonly since: number; ticks: number } | undefined
  constructor(private readonly desk: Desk) {}
  join(member: Member) {
    this.members.add(member)
  }
  leave(member: Member) {
    this.members.delete(member)
    this.settle()
  }
  /** Where all of them were at this time. Without a layer that is where the last one stopped, before the clock is held too. */
  at(time: number) {
    return this.cursor.at(Math.min(time, this.rest?.since ?? Infinity))
  }
  /** A layer may have been the last one that plays. */
  settle() {
    if (this.playing().length > 0) this.rest = undefined
    else this.rest ??= { since: this.desk.driver.clock(), ticks: 0 }
  }
  private playing() {
    return [...this.members].filter(it => it.wants)
  }
  /** Before the layers of a tick, so that all of them start in the same one. */
  beat(rate: number) {
    const { cursor, desk: { driver } } = this, at = driver.soon(), playing = this.playing()
    if (rate !== cursor.rate) {
      cursor.turn(rate, at)
      for (const { voice } of this.members) voice?.rate(rate, at)
    }
    if (cursor.runs) {
      if (this.rest && ++this.rest.ticks >= patience) cursor.hold(this.rest.since)
    } else if (playing.length > 0 && (cursor.at(at) > 0 || playing.every(it => it.track))) cursor.go(at)
  }
}

const steps = new WeakMap<Live, Step>()
/** What keeps this node in step, if anything does. */
export function stepOf(node: Live): Step | undefined {
  for (let at: Live | undefined = node; at; at = at.parent) {
    const step = steps.get(at)
    if (step) return step
  }
  return undefined
}

export const stepping = (rate: Bound<number>): Effect.Effect<void, never, Making | OnPage | Mixer> => Effect.gen(function*() {
  const desk = yield* Mixer, node = yield* making("Audio.inStep"), { tree } = node
  pageOf(node)
  if (node.guessed) throw guessed(node)
  if (steps.has(node)) throw new TypeError(`${pathOf(node)} keeps its sounds in step already`)
  const followed = followedBy(node), path = followed ? pathIn(node) : ""
  const step = (followed && desk.resume(followed, path, (held): held is Step => held instanceof Step)) ?? new Step(desk)
  steps.set(node, step)
  node.processes.push({ run: Effect.suspend(() => {
    desk.beat(tree)
    return Effect.map((Effect.isEffect(rate) ? rate : Effect.succeed(rate)) as Run<number>, rate => step.beat(checked("rate", rate, 1e-6)))
  }) })
  // The clock goes on without a node, and the layers that are kept go by it.
  node.undo.push(() => { if (followed?.mayReturn()) desk.keep({ followed, path, held: step, end: () => {} }) })
})
