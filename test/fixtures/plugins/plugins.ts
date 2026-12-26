import { Effect } from "effect"
import { Node } from "arcadekit"
import { Scalar } from "arcadekit/math"

/**
 * A plugin here is a module: a node with its own state and actions, and whatever it needs from the nodes above it.
 * There is no plugin API here, because a tree already selects nodes, a node already declares what it asks for with
 * `yield*`, and a checkpoint already describes the tree it came from.
 */
export class Weather extends Node.Service<Weather>()("Weather", {
  make: Effect.fnUntraced(function*({ strength }: { readonly strength: number }) {
    const ticks = yield* Node.state(0)
    yield* Node.process(ticks.update(n => n + 1))
    return { wind: Effect.map(ticks.get, n => strength * Scalar.sin(n / 46)) }
  })
}) {}

/** What a festival offers to everything that takes part in it. */
export class Festival extends Node.Contract<Festival, { readonly wind: Effect.Effect<number> }>()("Festival") {}

/** The kite needs a festival, which is one line instead of a version range. A game without one does not compile. */
export class Kite extends Node.Service<Kite>()("Kite", {
  make: Effect.fnUntraced(function*() {
    const height = yield* Node.state(140)
    yield* Node.process(Effect.gen(function*() {
      const { wind } = yield* Festival, now = yield* wind
      yield* height.update(h => h + (155 - h) * .045 - now)
    }))
    return { height: height.get }
  })
}) {}

/**
 * One build of the game. The tree names the nodes this build has, so a save made with the kite does not follow from a
 * build without it: the session refuses the checkpoint instead of restoring half of it.
 */
const festival = (options: { readonly kite: boolean }) => Node.simulation(Node.implement(Festival, {
  make: Effect.fnUntraced(function*({ strength }: { readonly strength: number }) {
    const { wind } = yield* Weather.add("Weather", { strength })
    if (options.kite) yield* Kite.add("Kite")
    return { wind }
  })
}))

export const builds = { full: festival({ kite: true }), bare: festival({ kite: false }) } as const
