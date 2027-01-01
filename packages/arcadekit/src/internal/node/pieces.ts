/** Values that come in pieces, such as a land in tiles. A machine can have the newest of some pieces and wait for the rest. */
import type { Geometry } from "../geometry.js"
import type { Vec3 } from "../../math/Vec3.js"
import type { Area } from "./missing.js"
import type { Live, Tree } from "./tree.js"

/** Everything from one corner to the other. */
export interface Box {
  readonly min: Vec3
  readonly max: Vec3
}

/**
 * How a value comes apart. Each piece is geometry, which goes out by itself. Everybody may know all of such a
 * value, so nobody is asked who may.
 */
export interface Pieces<in out A = any> {
  /** The value that `make` gave. Every machine has its pieces. */
  readonly first: A
  /** The numbers of the pieces that differ, ascending. */
  readonly differing: (value: A, other: A) => readonly number[]
  readonly geometry: (value: A, piece: number) => Geometry
  /** The box around what is in a piece, wherever its node is. */
  readonly box: (value: A, piece: number) => Box
  /** Where nobody can say what is there without a piece, and without any of them. */
  readonly area: (value: A, piece: number) => Area
  readonly around: (value: A) => Area
  /** The value with these pieces of another one. */
  readonly mixed: (value: A, other: A, pieces: Iterable<number>) => A
}

interface InPieces {
  readonly node: Live
  readonly cell: number
  readonly pieces: Pieces
}
/** The cells of a node whose values come in pieces. */
export const piecesIn = (node: Live): readonly InPieces[] =>
  node.codecs.flatMap((codec, cell) => codec?.pieces ? [{ node, cell, pieces: codec.pieces }] : [])

/** Look for nodes of a tree, in the order in which they joined, once for as long as it has the same ones. */
export function among(test: (node: Live) => boolean): (tree: Tree) => readonly Live[] {
  const known = new WeakMap<readonly Live[], readonly Live[]>()
  return tree => {
    const all = tree.nodes(), before = known.get(all)
    if (before) return before
    const found = all.filter(test).sort((a, b) => a.seq - b.seq)
    // A node that is still being made can turn into such a one after this.
    if (tree.making === 0) known.set(all, found)
    return found
  }
}
const inPieces = among(node => node.codecs.some(codec => codec?.pieces))
/** The same cells of all nodes of a tree. */
export const piecesOf = (tree: Tree): readonly InPieces[] => inPieces(tree).flatMap(piecesIn)
