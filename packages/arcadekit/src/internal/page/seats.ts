/** Branches of a page that belong to a seat of this machine, and to the player whom that seat plays in a match. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import { gather, offered } from "../node/branches.js"
import { adopt, Here, type Kind, type Live, Making, pageOf, type Run } from "../node/tree.js"

/** The seat whose branch a node is in, if it is in one. */
export const seatOf = ({ services }: Live): number | undefined =>
  Context.getOrUndefined(services as Context.Context<Here>, Here)?.id

export const unknownSeat = (seat: number, count: number) =>
  new RangeError(`There is no seat ${seat} at this machine, which has ${count}. Browser.run takes \`seats\``)

/** One branch for each seat, or, with a match, for each seat that plays in it. */
export const sat = <Shape>(
  name: string, kind: Kind, props: ((seat: number) => unknown) | undefined,
  wire: ((branch: never, seat: number) => Run) | undefined, match: Live | undefined
): Run<{ readonly all: Effect.Effect<readonly Shape[]>; readonly of: (seat: number) => Effect.Effect<Option.Option<Shape>> }> => Effect.flatMap(
  gather(name, `Seats/${kind.key}`, kind, wire && (it => wire(offered(it), seatOf(it)!)), (holder, living, parent) => {
    const page = pageOf(parent)
    const give = (seat: number, player?: { readonly id: string; readonly slot: number }) =>
      Effect.asVoid(holder.join!(props?.(seat) ?? {}, { seat, player }))
    const branches = {
      all: Effect.sync(() => living().toSorted((a, b) => seatOf(a)! - seatOf(b)!).map(it => offered<Shape>(it))),
      of: (seat: number) => Effect.sync(() =>
        Option.map(Option.fromUndefinedOr(living().find(it => seatOf(it) === seat)), it => offered<Shape>(it)))
    }
    const given = (first: Run) => Effect.as(first, branches)
    if (!match) return given(holder.tree.later(() => Effect.forEach(page.seats, seat => give(seat), { discard: true })))
    /** Who was given a branch, and by which player. One that ended stays away for as long as that player plays. */
    let served = new Map<string, Live | undefined>()
    let last: ReturnType<typeof page.playing> | undefined
    const compare = Effect.suspend(() => {
      const now = page.playing(match)
      if (now === last) return Effect.void
      last = now
      const key = ({ seat, player }: (typeof now)[number]) => `${seat}/${player.slot}/${player.id}`
      const there = new Set(now.map(key)), had = served
      for (const [own, live] of had) if (!there.has(own) && live) holder.tree.free(live)
      served = new Map(now.map(one => [key(one), had.get(key(one))]))
      return Effect.forEach(now.filter(one => !had.has(key(one))), one =>
        Effect.map(holder.join!(props?.(one.seat) ?? {}, one), live => void served.set(key(one), live)), { discard: true })
    })
    holder.tend = () => compare
    // The parent offers what a branch may ask for once it is made.
    return given(holder.tree.later(() => compare))
  }), run => run)

/** Branches for seats that a node picks itself. */
export const chosen = (name: string, kind: Kind) =>
  gather(name, `Seats/${kind.key}`, kind, undefined, (holder, living, parent) => {
    const { seats } = pageOf(parent)
    return {
      all: Effect.sync(() => living().map(offered)),
      spawn: (seat: number, props: unknown = {}): Run => Effect.suspend(() => {
        if (!seats.includes(seat)) throw unknownSeat(seat, seats.length)
        return Effect.asVoid(holder.join!(props, { seat, player: undefined }))
      }),
      free: (where: (branch: never) => boolean = () => true) => Effect.sync(() => {
        for (const it of living()) if (where(offered(it))) holder.tree.free(it)
      })
    }
  })

/**
 * Add a child whose members follow the nodes of a game that are of one class: all of them, or with `mine` those in the
 * branch of a player who sits here.
 */
export const following = (type: string, kind: Kind, from: Live | undefined, mine: boolean): Run =>
  Effect.flatMap(Making, parent => {
    const page = pageOf(parent)
    const make = () => Effect.flatMap(Making, holder => {
      holder.join = (props, whose) => holder.tree.mount(kind, "#", props, holder, whose)
      return page.follow({ holder, type, from, mine })
    })
    const name = `${mine ? "Mine/" : ""}${type}/${kind.key}`.replaceAll("/", ".")
    return adopt<void>({ key: `Follow/${kind.key}`, make, of: kind }, name, {})
  })

/** A seat that a node names, as the player that the page knows it by. Alone at a machine it is everybody. */
export const named = (seat: number) => (node: Live): string | undefined => {
  const { seats } = pageOf(node)
  if (!seats.includes(seat)) throw unknownSeat(seat, seats.length)
  return seats.length === 1 ? undefined : String(seat)
}
