import type { Physics } from "arcadekit/physics"
import type { Native } from "./native.js"
import type { Link, Types } from "./space.js"

type Ground = Physics.Ground
/** A ground as Jolt has it. */
export interface Made { readonly id: number }

/** How many grounds are kept. A rollback goes back to one of them, and matches with other land take turns. */
const capacity = 256

export const samePiece = (a: Physics.Piece, b: Physics.Piece) =>
  a.entity.index === b.entity.index && a.x === b.x && a.z === b.z && a.wide === b.wide && a.deep === b.deep
/**
 * What stands for a piece of the ground among the bodies. Its id follows from its place, because Jolt keeps it in its bytes, and
 * the number of a node can be another one on another machine. No body has an id with the highest bit.
 */
export const linkOf = <T extends Types>({ entity, x, z, friction, restitution, groups }: Physics.Piece): Link<T> => ({
  entity, body: 0x8000_0000 + (z & 0x3fff) * 0x4000 + (x & 0x3fff), collider: 0,
  config: { kind: "fixed", friction, restitution, groups } as unknown as T["body"]
})

/** The grounds of all worlds in Jolt. One that follows from another shares every tile with it that is the same. */
export class Lands {
  /** What nobody goes back to any more is forgotten, so this holds no ground by itself. */
  private readonly known = new WeakMap<Ground, Made>()
  /** The one that was used last is at the end. */
  private readonly kept = new Set<Made>()
  constructor(private readonly native: Native) {}

  free() {
    for (const { id } of this.kept) this.native.unshape(id)
    this.kept.clear()
  }

  private keep(made: Made): Made {
    this.kept.delete(made)
    this.kept.add(made)
    return made
  }

  /** The same land in Jolt. `from` is a ground that it may share most of its tiles with. */
  of(ground: Ground, from?: Ground): Made {
    const found = this.known.get(ground)
    if (found && this.kept.has(found)) return this.keep(found)
    const { native, kept } = this, { cell, origin, pieces } = ground
    const kin = from?.cell === cell && from.origin.x === origin.x && from.origin.z === origin.z ? this.known.get(from) : undefined
    const shares = kin && kept.has(kin) ? kin : undefined
    const first = (axis: "x" | "z") => Math.floor(Math.min(...pieces.map(piece => piece[axis])) / 32)
    for (const piece of pieces) {
      const { x, z, wide, deep, friction, restitution, groups } = piece
      native.words.u(linkOf(piece).body, x, z, wide, deep).f(friction, restitution).u(groups)
    }
    native.send()
    const id = native.land(shares?.id ?? 0, cell, origin.x, origin.z, first("x"), first("z"), pieces.length)
    const changed = ground.changed(shares && from)
    // The lowest above the highest says that there is no tile.
    for (const [i, j] of changed) native.words.u(i, j).f(...ground.range(i, j) ?? [1, 0])
    native.send()
    native.landTiles(id, changed.length)
    const made = this.keep({ id })
    this.known.set(ground, made)
    if (kept.size > capacity) {
      const oldest = kept.values().next().value!
      kept.delete(oldest)
      // A world that stands on it holds on to it until it stands on another one.
      native.unshape(oldest.id)
    }
    return made
  }

  /** Make the tiles that something came near for the first time. Says whether there were any. */
  fill(ground: Ground, { id }: Made): boolean {
    const { native } = this, count = native.landWanted(id)
    if (count === 0) return false
    const wanted = new Int32Array(native.integers(count * 2))
    for (let at = 0; at < wanted.length; at += 2) {
      const i = wanted[at]!, j = wanted[at + 1]!
      native.words.all(ground.heights(i, j))
      native.send()
      if (!native.landField(id, i, j)) throw new TypeError(`Jolt cannot make the land at x ${ground.origin.x + i * 32 * ground.cell}, z ${ground.origin.z + j * 32 * ground.cell}`)
    }
    return true
  }
}
