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

/**
 * Add a child that holds nodes of one class. `wire` runs for every member that joins, and once more when a rollback makes
 * that member again. `offer` says what the group is to the node that has it. `living` gives the members that have not ended.
 */
export const gather = <A>(
  name: string, key: string, kind: Kind, wire: ((member: Live) => Run | undefined) | undefined,
  offer: (holder: Live, living: () => readonly Live[], parent: Live) => A
): Run<A> => Effect.flatMap(Making, parent => {
  const make = Effect.map(Making, holder => {
    const { tree } = holder
    holder.join = (props, whose) => Effect.tap(tree.mount(kind, "#", props, holder, whose), member => {
      const wired = wire?.(member)
      return wired === undefined ? Effect.void : tree.connecting(member, Effect.provideContext(wired, Context.mergeAll(
        givenTo(holder), Context.make(Current, parent), Context.make(Wiring, { owner: member })
      )))
    })
    return offer(holder, () => {
      reach(holder)
      return holder.children.filter(it => !it.freed)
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
) => gather(name, `Players/${kind.key}`, kind, wire && (it => wire(offered(it), it.owner!)), (holder, living, parent) => {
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
  const end = (gone: (owner: Owner) => boolean) => {
    for (const it of living()) if (gone(it.owner!)) holder.tree.free(it)
  }
  holder.tend = players => Effect.suspend(() => {
    const had = holder.cells[served.at] as readonly string[]
    if (had.length === players.length && had.every((id, i) => id === players[i]!.id)) return Effect.void
    end(({ id }) => !players.some(player => player.id === id))
    return Effect.andThen(served.set(players.map(({ id }) => id)),
      Effect.forEach(players.filter(({ id }) => !had.includes(id)), give, { discard: true }))
  })
  const all = inPlace(holder, Effect.sync(() => living().toSorted((a, b) => a.owner!.slot - b.owner!.slot).map(offered)))
  return {
    all: every(holder.tree, kind.key, all), known: all,
    of: (player: string) => some(holder.tree, kind.key, Effect.sync(() =>
      Option.map(Option.fromUndefinedOr(living().find(it => it.owner!.id === player)), offered))),
    renew: (player: string): Run => Effect.flatMap(served.get, had => {
      const there = of(holder, player)
      // Somebody new gets the first one when their turn comes, and nobody gets two.
      if (!there || !had.includes(player)) return Effect.void
      end(({ id }) => id === player)
      return give(there)
    })
  }
})

/** Branches for players that a node picks itself. */
export const picked = (name: string, kind: Kind) =>
  gather(name, `Players/${kind.key}`, kind, undefined, (holder, living) => {
    holder.tend = players => Effect.sync(() => {
      for (const it of living()) if (!players.some(({ id }) => id === it.owner!.id)) holder.tree.free(it)
    })
    const all = inPlace(holder, Effect.sync(() => living().map(offered)))
    return {
      all: every(holder.tree, kind.key, all), known: all,
      spawn: (player: string, props: unknown = {}): Run => Effect.suspend(() => {
        const there = of(holder, player)
        return there ? Effect.asVoid(holder.join!(props, ownerOf(there))) : Effect.void
      }),
      free: (where: (branch: never) => boolean = () => true) => Effect.sync(() => {
        reach(holder, "Changing")
        for (const it of living()) if (where(offered(it))) holder.tree.free(it)
      })
    }
  })
