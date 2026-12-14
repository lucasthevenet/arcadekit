/** A portable reference. Resolve it in the intended world after restoring a checkpoint. */
export interface Ref {
  readonly index: number
  readonly generation: number
}

declare const brand: unique symbol
/** A live handle is checked by identity as well as by generation. */
export interface Entity extends Ref {
  readonly [brand]: true
}

export const ref = ({ index, generation }: Entity): Ref => Object.freeze({ index, generation })
