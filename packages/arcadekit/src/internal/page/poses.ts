/** Where the nodes of a game are, and where a page shows them. */
import { timeOf, turnAt } from "../node/time.js"
import type { Space, View } from "../node/tree.js"
import type { Moment, Shown } from "./match.js"
import { alike, type Origined } from "./origin.js"

export interface Stood<P> extends Origined {
  readonly pose: P
  /** Whether it, or what carries it, has a place. */
  readonly placed: boolean
  readonly above: Stood<P> | undefined
  /** Where it says it is, seen from what carries it. Nothing carries a body, which is `free`. */
  readonly own: P | undefined
  readonly free: boolean
  /** Its last turn, when its place changes only at those. A body moves in every tick, whoever steers it. */
  readonly turn: { readonly at: number; readonly every: number } | undefined
}
type Poses<P> = ReadonlyMap<number, Stood<P>>
const stood = new WeakMap<object, Map<Space<any>, Poses<any>>>()

/** Where every node of one commit of a game is. It is worked out once, while the tree is at that commit. */
export function posesOf<P>(view: View<unknown>, space: Space<P>): Poses<P> {
  const known = stood.get(view.image) ?? new Map<Space<any>, Poses<any>>()
  stood.set(view.image, known)
  const found = known.get(space)
  if (found) return found
  const poses = new Map<number, Stood<P>>()
  const tree = view.tree.lease(view)
  for (const node of tree.nodes()) {
    const { id, place, parent } = node, saved = node.last!
    const above = parent && poses.get(parent.id)!, carried = above?.pose ?? space.identity
    const own = place?.space === space ? place.own() as P : undefined, free = own !== undefined && place!.free
    const clock = own === undefined || free ? undefined : timeOf(node).clock()
    poses.set(id, {
      saved, origin: saved.born ? { saved, above: above?.origin } : above!.origin, placed: own !== undefined || above?.placed === true, above, own, free,
      pose: own === undefined ? carried : free ? own : space.compose(carried, own),
      turn: clock && clock.every > 1 ? { at: turnAt(clock, tree.tick), every: clock.every } : undefined
    })
  }
  known.set(space, poses)
  return poses
}

/** The way that a place takes in the picture, by the ticks of its match. */
interface Way<P> {
  /** The commit that it was last looked at in. */
  readonly game: View<unknown>
  readonly tick: number
  readonly stood: Stood<P>
  readonly from: P
  readonly start: number
  readonly end: number
  /** Without this its place changes in every tick again, and what is shown catches up with that. */
  readonly to: P | undefined
}
const along = <P>(space: Space<P>, { from, start, end, to }: Way<P>, time: number, moving: P): P =>
  space.lerp(from, to ?? moving, Math.min(1, Math.max(0, (time - start) / (end - start))))
/** Where it was shown at the end of the tick in which it was last looked at. */
const shownBy = <P>(space: Space<P>, way: Way<P>): P => along(space, way, way.tick, way.stood.own!)

const equal = (a: unknown, b: unknown): boolean => a === b || typeof a === "object" && typeof b === "object" && a !== null && b !== null
  && Object.entries(a).every(([name, value]) => equal(value, b[name as never]))

/** A way that nobody looked at for this many ticks says nothing any more. A page that draws less often than that shows steps anyway. */
const Lost = 12

/**
 * Where a page shows the nodes of one match. A place that only changes at the turns of its node glides from turn to turn,
 * as seen from what carries it. So all that asks for a node finds it at the same spot, and what it carries goes with it.
 * The match knows nothing of this. A correction only changes where a way leads.
 *
 * A way begins where the node was last seen, at that tick, and ends just before its next turn. So the speed is even however
 * many ticks go by between two pictures.
 */
export class Glides {
  private readonly ways = new Map<Space<any>, { game: View<unknown>; now: Map<number, Way<any>>; last: Map<number, Way<any>> }>()

  /** Where a node is between the last tick and this one. `was` is its number in the last one. */
  pose<P>(space: Space<P>, { now, before }: Shown, alpha: number, id: number, was: number | undefined): P | undefined {
    const game = now.game!, last = before?.now.game, here = posesOf(game, space).get(id)
    if (!here) return undefined
    let ways = this.ways.get(space)
    if (ways?.game !== game) {
      const known = new Map(ways && [...ways.last, ...ways.now].filter(([, { tick }]) => Math.abs(now.tick - tick) <= Lost))
      this.ways.set(space, ways = { game, now: new Map(), last: known })
    }
    const past = last && posesOf(last, space), stood = was === undefined ? undefined : past?.get(was)
    // After a correction the same number can name another node.
    const then = stood?.saved.type === here.saved.type ? stood : undefined
    let glides = false
    for (let at: Stood<P> | undefined = here, old = then; at && !glides; old = old?.above, at = at.free ? undefined : at.above) {
      glides = at.turn !== undefined || ways.now.has(at.saved.id) || ways.last.has((old ?? at).saved.id)
    }
    if (!glides) return then ? space.lerp(then.pose, here.pose, alpha) : here.pose
    // A match that stands still is at the end of what it showed last.
    const part = game === last ? 1 : alpha, all = ways
    const shown = (at: Stood<P> | undefined, then: Stood<P> | undefined): P => {
      if (!at) return space.identity
      const { own, free, above } = at
      if (own === undefined) return shown(above, then?.above)
      if (free) return space.lerp(then?.own ?? own, own, part)
      return space.compose(shown(above, then?.above), this.local(space, all, at, then, now, part))
    }
    return shown(here, then)
  }

  /** Where a node of an earlier commit was drawn at its end, for one that is gone since then. */
  end<P>(space: Space<P>, game: View<unknown>, id: number): P {
    const ways = this.ways.get(space)
    const shown = (at: Stood<P> | undefined): P => {
      if (!at) return space.identity
      const { own, free, above, saved } = at, way = [ways?.now, ways?.last].map(all => all?.get(saved.id)).find(way => way && alike(way.stood, at))
      if (own === undefined) return shown(above)
      if (free) return own
      return space.compose(shown(above), way ? along(space, way, game.image.tick, own) : own)
    }
    return shown(posesOf(game, space).get(id))
  }

  /** Where one place is, seen from what carries it. */
  private local<P>(
    space: Space<P>, ways: { readonly now: Map<number, Way<P>>; readonly last: Map<number, Way<P>> }, stood: Stood<P>, then: Stood<P> | undefined,
    { tick, game }: Moment, part: number
  ): P {
    const { saved: { id }, own, turn } = stood, to = own!, before = then?.own ?? to, moving = space.lerp(before, to, part)
    let way = ways.now.get(id)
    if (!way) {
      const known = ways.last.get((then ?? stood).saved.id), old = known && alike(known.stood, stood) ? known : undefined
      // After a correction the match can be at the same tick again, or at an earlier one.
      const seen = { game: game!, tick, stood }, start = Math.min(tick - 1, old?.tick ?? tick), from = old ? shownBy(space, old) : before
      if (turn) {
        // It is there when it has its next turn. What a hit or a correction changes in between bends its way, for as long as
        // a turn takes. So it does not jump, however soon the next turn is.
        const end = turn.at > (old?.tick ?? tick - 1) ? turn.at + turn.every - 1 : start + turn.every
        way = old?.to !== undefined && equal(old.to, to) ? { ...old, ...seen } : { ...seen, from, start, end, to }
      } else if (old?.to === undefined) way = old && old.end > tick - 1 ? { ...old, ...seen } : undefined
      // It is behind by up to a turn, or by more after a correction, and makes that up in as long as a turn took.
      else way = { ...seen, from, start, end: start + old.end - old.start, to: undefined }
      if (way) ways.now.set(id, way)
      else ways.last.delete((then ?? stood).saved.id)
    }
    return way ? along(space, way, tick - 1 + part, moving) : moving
  }
}
