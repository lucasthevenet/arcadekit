import { compiledOf, type Game, type Shape } from "../internal/kernel/game.js"
import type { Showing, Shows } from "../server/showing.js"
import type { Implementation } from "./implement.js"
import type { Contract, Listing, Plan, ProjectOptions, Publisher } from "./model.js"
import { publishing } from "./publisher.js"
import { streamOf } from "./wire.js"

/**
 * A listing with an implementation of each contract for one game. A room of another game refuses it, so it can never be
 * pointed at one it was not written for. Give it to `Room.open` as `shows`.
 */
export interface Projector<out G, out Nodes extends readonly Contract[] = readonly Contract[], out Id extends string = string> extends Shows<G> {
  /** What a machine is shown of it. */
  readonly view: Listing<Nodes, Id>
  /** @internal The encoders of it, by player. */
  readonly bind: () => Plan
}

/** What a page asks a room for to be shown this view, so that it cannot be taken for a game of the same name. */
export const asking = ({ name }: { readonly name: string }) => `view ${name}`

/** What one machine is shown: a view for each of its players, or that of a spectator. */
function showing(plan: Plan, match: string): Showing {
  const sights = new Map<string | null, { readonly publisher: Publisher; shown: number }>()
  return {
    due(confirmed, players) {
      const eyes = players.length === 0 ? [null] : players
      for (const player of sights.keys()) if (!eyes.some(eye => eye === player)) sights.delete(player)
      return eyes.flatMap(player => {
        const sight = sights.get(player) ?? { publisher: plan.open(match, player), shown: 0 }
        sights.set(player, sight)
        if (sight.shown >= confirmed.tick) return []
        const packet = sight.publisher.snapshot(confirmed)
        if (packet === undefined) return []
        sight.shown = confirmed.tick
        return [packet]
      })
    },
    hear(packet) {
      const stream = streamOf(packet)
      if (stream === undefined) return false
      // One of a player who has left is about nothing any more.
      for (const { publisher } of sights.values()) if (publisher.stream === stream) publisher.control(packet)
      return true
    }
  }
}

/** Every contract is implemented, and no class of the game is shown in two ways. */
function covering({ name, nodes }: Listing, shown: readonly Implementation[]) {
  const rules = new Set<string>()
  for (const one of shown) {
    if (!nodes.includes(one.contract)) throw new TypeError(`${name} does not list ${one.contract.key} in nodes`)
    if (rules.has(one.rules)) throw new TypeError(`${name} shows ${one.rules} in two ways. Decide in one Replica.implement what each viewer sees`)
    rules.add(one.rules)
  }
  const missing = nodes.find(node => !shown.some(({ contract }) => contract === node))
  if (missing) throw new TypeError(`${name} lists ${missing.key}, and nothing implements it for a viewer. Add a Replica.implement of it`)
}

/** Bind a listing to a game, so a host of that game can show its commits. */
export function projector<G extends Shape, R, Nodes extends readonly Contract[], Id extends string>(
  game: Game<G, R>, view: Listing<Nodes, Id>, shown: readonly Implementation[], options: ProjectOptions
): Projector<Game<G, R>, Nodes, Id> {
  covering(view, shown)
  const plan = publishing(view, shown, compiledOf(game).rate ?? 60, options)
  return Object.freeze({
    game, view, name: asking(view), version: view.version, bind: () => plan, begin: (match: string) => showing(plan, match)
  })
}
