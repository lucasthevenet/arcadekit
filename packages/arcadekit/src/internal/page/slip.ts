/**
 * How a page hides that it was wrong about where something is. What it shows goes over to the right place in a moment, and
 * does not jump there.
 */
import type { Corrected } from "../../server/showing.js"
import type { Saved, Space } from "../node/tree.js"

/** How long it takes until a third of a mistake is left, in seconds. */
const fading = 0.08
/** After this many times that long nobody can see what is left. */
const gone = 6

interface Slip<P> {
  /** Where it is shown, as seen from where it is. */
  readonly off: P
  /** Seconds since it was corrected. */
  readonly age: number
}
type Slips<P> = ReadonlyMap<number, Slip<P>>

type Point = { readonly x: number; readonly y: number; readonly z?: number }
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0))

/** Something of four commits: of what was guessed the one before last and the last, and the same of what took its place. */
type Four<A> = readonly [A, A, A, A]
const each = <A, B>([a, b, c, d]: Four<A>, to: (one: A, i: number) => B): Four<B> => [to(a, 0), to(b, 1), to(c, 2), to(d, 3)]
const isFull = <A>(all: Four<A | undefined>): all is Four<A> => all.every(one => one !== undefined)

/** Where nodes are in some commits of one game. What is the same in all of them, with what carries it, is left out. */
function moved<P>(trees: Four<Saved>, place: (id: number) => { readonly cell: number; readonly free: boolean } | undefined, space: Space<P>) {
  const all = new Map<number, Four<P>>()
  const visit = (those: Four<Saved>, above: Four<P>, still: boolean) => {
    const [first] = those
    if (still && those.every(it => it === first)) return
    const at = place(first.id)
    const here = at ? each(those, ({ cells }, i) => at.free ? cells[at.cell] as P : space.compose(above[i]!, cells[at.cell] as P)) : above
    const rests = at?.free ? those.every(({ cells }) => cells[at.cell] === first.cells[at.cell])
      : still && (!at || those.every(({ cells }) => cells[at.cell] === first.cells[at.cell]))
    if (!rests) all.set(first.id, here)
    const others = each(those, ({ children }) => new Map(children.map(child => [child.id, child])))
    for (const { id } of first.children) {
      const same = each(others, by => by.get(id))
      if (isFull(same)) visit(same, here, rests)
    }
  }
  visit(trees, each(trees, () => space.identity), true)
  return all
}

export class Smoothing {
  private readonly known = new Map<Space<any>, { now: Slips<any>; before: Slips<any> }>()

  /** What there is to hide in this tick and in the one before. It is kept for a dimension once somebody has asked. */
  of<P>(space: Space<P>): { readonly now: Slips<P>; readonly before: Slips<P> } {
    const found = this.known.get(space) ?? { now: new Map(), before: new Map() }
    this.known.set(space, found)
    return found
  }

  beat(corrected: Corrected | undefined, seconds: number) {
    for (const [space, all] of this.known) {
      const now = new Map<number, Slip<unknown>>()
      if (corrected) for (const [id, slip] of this.wrong(corrected, space, all.now)) now.set(id, slip)
      for (const [id, slip] of all.now) if (!now.has(id)) now.set(id, slip)
      for (const [id, { off, age }] of now) {
        if (age >= gone * fading) now.delete(id)
        else now.set(id, { off: space.lerp(space.identity, off, Math.exp(-seconds / fading)), age: age + seconds })
      }
      this.known.set(space, { now, before: all.now })
    }
  }

  private *wrong<P>({ was, now, depth }: Corrected, space: Space<P>, before: Slips<P>): Generator<readonly [number, Slip<P>]> {
    const { tree } = now.last
    const place = (id: number) => {
      const own = tree.byId.get(id)?.place
      return own?.space === space && own.cell !== undefined ? { cell: own.cell, free: own.free } : undefined
    }
    const roots = each([was.last, was.next, now.last, now.next], view => view.image.root)
    for (const [id, [wasLast, wasNext, nowLast, nowNext]] of moved(roots, place, space)) {
      const far = (a: P, b: P) => apart(a as Point, b as Point), error = far(wasNext, nowNext)
      const slip = before.get(id)
      if (error === 0 && !slip) continue
      // What is further off than it can have gone meanwhile was put somewhere, and so it is there at once.
      const step = Math.max(far(wasLast, wasNext), far(nowLast, nowNext))
      if (error > 2 * (depth + 1) * step) yield [id, { off: space.identity, age: Infinity }]
      else yield [id, { off: space.relative(nowNext, slip ? space.compose(wasNext, slip.off) : wasNext), age: 0 }]
    }
  }
}
