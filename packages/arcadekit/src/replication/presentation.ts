/** What a page makes of its views before it shows them. It gets a view and nothing else, so it can know nothing else. */
import type { Known, Sight } from "../internal/page/driver.js"
import type { Info } from "../Player.js"
import type { Any, View } from "./contract.js"

/** What is shown in another way. Whose view it is and of which tick stays as it is confirmed. */
export type Changes<C extends Any> = Partial<Pick<View<C>, "shared" | "owner" | "entities">>

/** One thing that a page shows differently from how it is confirmed. `present` makes one, and `Replica.add` takes a list. */
export interface Presentation<C extends Any> {
  readonly view: C
  /** @internal */
  readonly begin: (viewer: Info | null) => (shown: View<C>) => Changes<C>
}

/**
 * Show a view in another way than it is confirmed, such as a hand in order or a beast that fades. Nothing of it reaches
 * the room, and `confirmed` of the match stays as it was.
 *
 * `begin` runs once for each player of the machine, or for a spectator, so what it declares is remembered for them alone.
 * The function it returns runs once in every tick of the page, with the view as the presentations before it in the list
 * left it, and answers with what it changes.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Replica } from "arcadekit/replication"
 *
 * class Hand extends Replica.Contract("Hand", { version: 1, shared: Schema.Null, owner: Schema.Array(Schema.Int) }) {}
 *
 * export const sorted = Replica.present(Hand, () => ({ owner }) => owner ? { owner: owner.toSorted((a, b) => a - b) } : {})
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.4
 */
export const present = <C extends Any>(
  view: C, begin: (viewer: Info | null) => (shown: View<C>) => Changes<C>
): Presentation<C> => Object.freeze({ view, begin })

type Seen = View<Any>
const same = (a: readonly Seen[], b: readonly Seen[]) => a.length === b.length && a.every((view, i) => view === b[i])
const known = (views: readonly Seen[]): Known => ({ tick: views[0]?.tick ?? 0, model: views })

/**
 * Make what the page knows of a match of the views that it has, which are of one tick or nearly so. Ask it once in every
 * tick of the page. Both a match at home and one in a room go through here, so they show the same.
 */
export function presenting(list: readonly Presentation<any>[]): (views: readonly Seen[]) => Sight {
  let viewers = new Map<string | null, readonly ReturnType<Presentation<Any>["begin"]>[]>()
  let confirmed: readonly Seen[] = [], sight: Sight | undefined
  return views => {
    if (!sight || !same(views, confirmed)) {
      const now = known(confirmed = views)
      sight = { players: views.flatMap(({ player }) => player ?? []), now, confirmed: now }
    }
    if (list.length === 0) return sight
    const idOf = ({ player }: Seen) => player && player.id
    viewers = new Map(views.map(view => [idOf(view), viewers.get(idOf(view)) ?? list.map(one => one.begin(view.player))]))
    const shown = confirmed.map(view => viewers.get(idOf(view))!.reduce<Seen>((shown, step) => {
      const changes = step(shown)
      return Object.keys(changes).length === 0 ? shown
        : { ...shown, ...changes, match: view.match, player: view.player, tick: view.tick }
    }, view))
    return sight = same(shown, sight.now.model as readonly Seen[]) ? sight
      : { ...sight, now: same(shown, confirmed) ? sight.confirmed : known(shown) }
  }
}
