/** Nodes that come and go below a holder: the members of a group, and the branches that belong to players. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type { Placed } from "../kernel/players.js"
import { cellOf } from "./cell.js"
import { every, some } from "./known.js"
import {
  adopt, Current, givenTo, inPlace, type Kind, type Live, Making, type Owner, reach, rest, type Run, within, Wiring
} from "./tree.js"

/** The member a node was made as, for whoever has the group. */
export const offered = <Shape>(node: Live) => node.shape!.of as Shape

/** The members of a group that have not ended. */
export interface Members {
  /** All of them, for an answer. While some are held back, only whoever looks gets those that are here. */
  readonly living: () => readonly Live[]
  /** The one for which this holds, when it can hold for no other. So one that is here is the answer, whatever is held back. */
  readonly one: (is: (member: Live) => boolean) => Effect.Effect<Option.Option<any>>
  /** End those that are here and for which this holds. */
  readonly end: (gone: (member: Live) => boolean) => void
}
/**
 * Add a child that holds nodes of one class. `wire` runs for every member that joins, and once more when a rollback makes
 * that member again. `offer` says what the group is to the node that has it.
 */
export const gather = <A>(
  name: string, key: string, kind: Kind, wire: ((member: Live) => Run | undefined) | undefined,
  offer: (holder: Live, members: Members, parent: Live) => A
): Run<A> => Effect.flatMap(Making, parent => {
  const make = Effect.map(Making, holder => {
    const { tree } = holder
    holder.join = (props, whose) => Effect.tap(tree.mount(kind, "#", props, holder, whose), member => {
      const wired = wire?.(member)
      return wired === undefined ? Effect.void : tree.connecting(member, Effect.provideContext(wired, Context.mergeAll(
        givenTo(holder), Context.make(Current, parent), Context.make(Wiring, { owner: member })
      )))
    })
    const here = () => holder.children.filter(it => !it.freed)
    return offer(holder, {
      living: () => {
        reach(holder)
        tree.needs(kind.key)
        return here()
      },
      one: is => some(tree, kind.key, Effect.sync(() => {
        reach(holder)
        const found = here().find(is)
        // Of a class that hides, `some` says so.
        if (!found && !tree.hides?.get(kind.key)) tree.needs(kind.key)
        return Option.map(Option.fromUndefinedOr(found), offered)
      })) as Effect.Effect<Option.Option<any>>,
      end: gone => {
        reach(holder, "Changing")
        for (const it of here().filter(gone)) tree.free(it)
      }
    }, parent)
  })
  return adopt<A>({ key, make: () => make, of: kind }, name, {})
})

const ownerOf = ({ id, slot }: Owner): Owner => Object.freeze({ id, slot })
const of = (holder: Live, player: string) => rest(holder).players.find(({ id }) => id === player)

/** One branch for each player of the match. */
export const kept = (
  name: string, kind: Kind, props: ((player: Owner) => unknown) | undefined,
  wire: ((branch: never, player: Owner) => Run) | undefined
) => gather(name, `Players/${kind.key}`, kind, wire && (it => wire(offered(it), it.owner!)), (holder, { living, one, end }, parent) => {
  /** Who was given a branch. It says nothing of whether they still have it, because one that ended stays away. */
  const served = cellOf<readonly string[]>(holder, [])
  /** `props` is a handler of the node that keeps the branches. Its answer is saved with the branch. */
  const give = (player: Placed): Run => {
    const owner = ownerOf(player)
    return within(parent, () => {
      const made = props?.(owner) ?? {}
      return Effect.flatMap(Effect.isEffect(made) ? made as Run<unknown> : Effect.succeed(made), props => Effect.asVoid(holder.join!(props, owner)))
    })
  }
  holder.tend = players => Effect.suspend(() => {
    const had = holder.cells[served.at] as readonly string[]
    if (had.length === players.length && had.every((id, i) => id === players[i]!.id)) return Effect.void
    end(({ owner }) => !players.some(({ id }) => id === owner!.id))
    return Effect.andThen(served.set(players.map(({ id }) => id)),
      Effect.forEach(players.filter(({ id }) => !had.includes(id)), give, { discard: true }))
  })
  const all = inPlace(holder, Effect.sync(() => living().toSorted((a, b) => a.owner!.slot - b.owner!.slot).map(offered)))
  return {
    all: every(holder.tree, kind.key, all), known: all,
    of: (player: string) => one(it => it.owner!.id === player),
    renew: (player: string): Run => Effect.flatMap(served.get, had => {
      const there = of(holder, player)
      // Somebody new gets the first one when their turn comes, and nobody gets two.
      if (!there || !had.includes(player)) return Effect.void
      end(({ owner }) => owner!.id === player)
      return give(there)
    })
  }
})

/** Branches for players that a node picks itself. */
export const picked = (name: string, kind: Kind) =>
  gather(name, `Players/${kind.key}`, kind, undefined, (holder, { living, end }) => {
    holder.tend = players => Effect.sync(() => end(({ owner }) => !players.some(({ id }) => id === owner!.id)))
    const all = inPlace(holder, Effect.sync(() => living().map(offered)))
    return {
      all: every(holder.tree, kind.key, all), known: all,
      spawn: (player: string, props: unknown = {}): Run => Effect.suspend(() => {
        const there = of(holder, player)
        return there ? Effect.asVoid(holder.join!(props, ownerOf(there))) : Effect.void
      }),
      free: (where: (branch: never) => boolean = () => true) => Effect.sync(() => end(it => where(offered(it))))
    }
  })
