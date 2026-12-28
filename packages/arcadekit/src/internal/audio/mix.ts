/** What a node asks of a bus for as long as it is there. */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type { Bound } from "../../browser/Renderer.js"
import type { OnPage } from "../../Node.js"
import { type Live, Making, pageOf, type Run, within } from "../node/tree.js"
import { followedBy } from "../page/follow.js"
import { cutoffOf, gainOf, guessed, pathIn, secondsOf, surely } from "./ask.js"
import { Asking } from "./buses.js"
import { type Desk, Mixer } from "./desk.js"
import type { Bus, Master, Send } from "./device.js"

export interface Mixing {
  readonly gain?: Bound<number>
  readonly lowpass?: Bound<number | undefined>
  readonly sends?: readonly Send<Bound<number>>[]
  readonly fade?: Duration.Input
}

const now = <A>(value: Bound<A>): Run<A> => (Effect.isEffect(value) ? value : Effect.succeed(value)) as Run<A>

export const mixing = (
  bus: Bus | Master, { gain = 1, lowpass, sends = [], fade = 0 }: Mixing
): Effect.Effect<void, never, Making | OnPage | Mixer> => Effect.gen(function*() {
  const desk: Desk = yield* Mixer, { buses } = desk, node: Live = yield* Making, { tree } = node, seconds = secondsOf("fade", fade)
  pageOf(node)
  if (node.guessed) throw guessed(node)
  buses.use(bus)
  for (const { to } of sends) buses.connect(bus, to)
  // The mixes of a node are kept in the order in which it says them, and taken up in the same one.
  const followed = followedBy(node), path = followed ? pathIn(node) : ""
  const asking = (followed && desk.resume(followed, path, (held): held is Asking => held instanceof Asking && held.bus === bus)) ?? new Asking(bus)
  const level = surely(gain, 1)
  const beat: Run = Effect.gen(function*() {
    desk.beat(tree)
    // It counts from when every machine agrees on its game node until they agree on the end.
    if (followed && !followed.isThere()) return buses.ask(asking, undefined, seconds)
    const loud = gainOf(yield* level), muffled = yield* now(lowpass), all = new Map<Bus, number>()
    for (const { to, gain } of sends) all.set(to, Math.max(gainOf(yield* now(gain)), all.get(to) ?? 0))
    buses.ask(asking, { gain: loud, lowpass: muffled === undefined ? Infinity : cutoffOf(muffled), sends: all }, seconds)
  })
  node.processes.push({ run: beat, always: true })
  // It counts from this tick on. A mode that is left lets go at the end of the tick, so nothing is heard between two of them.
  yield* tree.later(() => within(node, () => beat))
  node.undo.push(() => {
    const end = () => buses.ask(asking, undefined, seconds)
    if (followed?.mayReturn()) desk.keep({ followed, path, held: asking, end })
    else end()
  })
})
